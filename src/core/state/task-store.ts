import fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { hash } from '../portable/artifacts.js';
import { issueImportSchema } from '../portable/issue-import.js';
import { writeJsonAtomic } from '../shared/fs-utils.js';
import type {
	ExecutionPlan,
	JiraIssueContext,
	ProgressState,
	RepoContext,
	TaskRequirement,
	TaskStore,
} from '../shared/types.js';
import { readPublishedPlan, storedPlan, storedProgress } from './plan-write.js';
import { saveDraft } from './pr-draft.js';

export const requirementFile = 'requirement.json';
// Preserve Vibe's original document order for existing approvals and receipt snapshots.
const fields = issueImportSchema.shape;
const fieldOrder = [
	...Object.keys(fields),
	...Object.keys(fields.source.shape),
	...Object.keys(fields.issue.shape),
	...Object.keys(fields.materials.element.shape),
	'fileId',
	'nodeId',
	'mode',
];
const linkOrder = Object.keys(fields.issue.shape.links.element.shape);
function orderedFields(_key: string, value: unknown) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
	const order = Object.hasOwn(value, 'url') && Object.hasOwn(value, 'type') ? linkOrder : fieldOrder;
	const rank = (field: string) => (order.includes(field) ? order.indexOf(field) : order.length);
	return Object.fromEntries(
		Object.entries(value).sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
	);
}
export async function requirementVersion(dir: string) {
	const document: unknown = await fs.readJson(path.join(dir, requirementFile));
	return documentVersion(document);
}
function documentVersion(document: unknown) {
	return hash(JSON.stringify(document, orderedFields, 2));
}

// A plan describes work. Only a recorded commit can complete a step.
type StoredStep = Omit<ExecutionPlan['steps'][number], 'status'> & {
	status?: ExecutionPlan['steps'][number]['status'];
};
type StoredPlan = Omit<ExecutionPlan, 'steps'> & { steps: StoredStep[] };

function hydratePlan(plan: StoredPlan, progress: ProgressState | null): ExecutionPlan {
	const committed = new Set(progress?.commits.map((commit) => commit.step));
	return {
		...plan,
		steps: plan.steps.map((step) => ({
			...step,
			status: committed.has(step.id)
				? 'committed'
				: step.status === 'committed'
					? 'pending'
					: (step.status ?? 'pending'),
		})),
	};
}

export class FileTaskStore implements TaskStore {
	constructor(private readonly stateRoot: string) {}

	async listTaskKeys(): Promise<string[]> {
		const entries = await fs.readdir(path.join(this.stateDir, 'tasks'), { withFileTypes: true });
		return entries
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
	}

	get stateDir(): string {
		return this.stateRoot;
	}

	taskDir(jiraKey: string): string {
		return path.join(this.stateDir, 'tasks', jiraKey);
	}

	/** Give each start a clean directory. Resume and replan never rotate state. */
	async startRun<T>(jiraKey: string, initialize: () => Promise<T>): Promise<T> {
		const dir = this.taskDir(jiraKey);
		const archive = path.join(this.stateDir, 'runs', jiraKey, randomUUID());
		await fs.ensureDir(path.dirname(dir));
		const lock = path.join(this.stateDir, '.start-' + jiraKey);
		await fs.mkdir(lock);
		try {
			const replacing = await fs.pathExists(dir);
			if (replacing) {
				await fs.ensureDir(path.dirname(archive));
				await fs.rename(dir, archive);
			}
			try {
				return await initialize();
			} catch (error) {
				await fs.remove(dir);
				if (replacing) await fs.rename(archive, dir);
				throw error;
			}
		} finally {
			await fs.rmdir(lock);
		}
	}

	async ensureTaskDirs(jiraKey: string): Promise<void> {
		await fs.ensureDir(path.join(this.taskDir(jiraKey), 'logs'));
		await fs.ensureDir(path.join(this.taskDir(jiraKey), 'reports'));
	}

	async loadIssue(jiraKey: string): Promise<JiraIssueContext | null> {
		return (await this.loadRequirement(jiraKey))?.issue ?? null;
	}
	async loadRequirement(jiraKey: string): Promise<TaskRequirement | null> {
		return this.readJson<TaskRequirement>(jiraKey, requirementFile);
	}
	async saveRequirement(jiraKey: string, requirement: TaskRequirement) {
		if (requirement.issue.key !== jiraKey) throw Error('Requirement key mismatch');
		await this.writeJson(jiraKey, requirementFile, requirement);
	}
	async saveIssue(jiraKey: string, issue: JiraIssueContext) {
		const previous = await this.loadRequirement(jiraKey);
		await this.saveRequirement(jiraKey, { version: '1.0.0', materials: [], ...previous, issue });
	}
	async loadRepoContext(jiraKey: string): Promise<RepoContext | null> {
		return this.readJson<RepoContext>(jiraKey, 'repo-context.json');
	}

	async saveRepoContext(jiraKey: string, repoContext: RepoContext): Promise<void> {
		await this.writeJson(jiraKey, 'repo-context.json', repoContext);
	}

	private async planAndProgress(jiraKey: string) {
		const [raw, progress] = await Promise.all([
			this.readJson<StoredPlan>(jiraKey, 'plan.json'),
			this.readJson<ProgressState>(jiraKey, 'progress.json'),
		]);
		const published = await readPublishedPlan(this.taskDir(jiraKey), raw, progress);
		const plan = published ? published.plan : raw;
		return { progress, plan: plan && hydratePlan(plan, progress) };
	}

	async loadPlan(jiraKey: string): Promise<ExecutionPlan | null> {
		return (await this.planAndProgress(jiraKey)).plan;
	}
	async loadTask(jiraKey: string) {
		const [{ progress, plan }, requirement] = await Promise.all([
			this.planAndProgress(jiraKey),
			this.loadRequirement(jiraKey),
		]);
		if (!requirement || !progress) throw Error('Missing task record');
		return {
			progress: { ...progress, requirementsHash: documentVersion(requirement) },
			plan,
			issue: requirement.issue,
		};
	}

	async savePlan(jiraKey: string, plan: ExecutionPlan): Promise<void> {
		await this.writeJson(jiraKey, 'plan.json', storedPlan(plan));
	}

	async loadProgress(jiraKey: string): Promise<ProgressState | null> {
		const progress = await this.readJson<ProgressState>(jiraKey, 'progress.json');
		if (!progress) return null;
		const requirementsHash = await requirementVersion(this.taskDir(jiraKey)).catch((error) => {
			if (error.code === 'ENOENT' && !progress.portable && !progress.requirementsHash) return undefined;
			throw error;
		});
		return { ...progress, requirementsHash };
	}

	async saveProgress(jiraKey: string, progress: ProgressState): Promise<void> {
		await this.writeJson(jiraKey, 'progress.json', storedProgress(progress));
	}

	async writeReport(jiraKey: string, name: string, content: string): Promise<string> {
		await this.ensureTaskDirs(jiraKey);
		const filePath = path.join(this.taskDir(jiraKey), 'reports', name);
		if (name === 'pr.md') await saveDraft(filePath, content);
		else await fs.writeFile(filePath, content, 'utf8');
		return filePath;
	}

	async appendLog(jiraKey: string, name: string, line: string): Promise<string> {
		await this.ensureTaskDirs(jiraKey);
		const filePath = path.join(this.taskDir(jiraKey), 'logs', name);
		await fs.appendFile(filePath, `${line}\n`, 'utf8');
		return filePath;
	}

	async readLog(jiraKey: string, name: string): Promise<string | null> {
		const filePath = path.join(this.taskDir(jiraKey), 'logs', name);
		if (!(await fs.pathExists(filePath))) {
			return null;
		}
		return fs.readFile(filePath, 'utf8');
	}

	async writeTaskFile(jiraKey: string, name: string, content: string): Promise<string> {
		await this.ensureTaskDirs(jiraKey);
		const filePath = path.join(this.taskDir(jiraKey), name);
		await fs.writeFile(filePath, content, 'utf8');
		return filePath;
	}

	async clearStateDir(): Promise<boolean> {
		if (!(await fs.pathExists(this.stateDir))) {
			return false;
		}

		await fs.remove(this.stateDir);
		return true;
	}

	private async readJson<T>(jiraKey: string, fileName: string): Promise<T | null> {
		const filePath = path.join(this.taskDir(jiraKey), fileName);
		if (!(await fs.pathExists(filePath))) {
			return null;
		}

		return fs.readJson(filePath) as Promise<T>;
	}

	private async writeJson(jiraKey: string, fileName: string, value: unknown): Promise<void> {
		await this.ensureTaskDirs(jiraKey);
		await writeJsonAtomic(path.join(this.taskDir(jiraKey), fileName), value);
	}
}
