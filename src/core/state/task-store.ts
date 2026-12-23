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

export const requirementFile = 'requirement.json';
export async function requirementPath(dir: string) {
	const current = path.join(dir, requirementFile);
	if (await fs.pathExists(current)) return current;
	const imported = path.join(dir, 'issue-import.json');
	return (await fs.pathExists(imported)) ? imported : path.join(dir, 'issue.json');
}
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
async function requirementHashes(dir: string) {
	const document: unknown = await fs.readJson(await requirementPath(dir));
	const json = JSON.stringify(document, orderedFields, 2);
	return { requirementsHash: hash(json), legacyRequirementsHash: hash(json + '\n') };
}
export async function requirementVersion(dir: string, prior?: string) {
	const { requirementsHash, legacyRequirementsHash } = await requirementHashes(dir);
	return prior === legacyRequirementsHash ? prior : requirementsHash;
}

// A plan describes work. Only a recorded commit can complete a step.
type StoredStep = Omit<ExecutionPlan['steps'][number], 'status'> & {
	status?: ExecutionPlan['steps'][number]['status'];
};
type StoredPlan = Omit<ExecutionPlan, 'steps'> & { steps: StoredStep[] };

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
		const file = path.basename(await requirementPath(this.taskDir(jiraKey)));
		if (file === 'issue.json') {
			const issue = await this.readJson<JiraIssueContext>(jiraKey, file);
			return issue ? { version: '1.0.0', issue, materials: [] } : null;
		}
		return this.readJson<TaskRequirement>(jiraKey, file);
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

	async loadPlan(jiraKey: string): Promise<ExecutionPlan | null> {
		const plan = await this.readJson<StoredPlan>(jiraKey, 'plan.json');
		if (!plan) return null;
		const progress = await this.readJson<ProgressState>(jiraKey, 'progress.json');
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

	async savePlan(jiraKey: string, plan: ExecutionPlan): Promise<void> {
		const steps = plan.steps.map(({ status, ...step }) =>
			status === 'committed' || status === 'pending' ? step : { ...step, status }
		);
		await this.writeJson(jiraKey, 'plan.json', { ...plan, steps });
	}

	async loadProgress(jiraKey: string): Promise<ProgressState | null> {
		const progress = await this.readJson<ProgressState>(jiraKey, 'progress.json');
		if (!progress) return null;
		const versions = await requirementHashes(this.taskDir(jiraKey)).catch((error) => {
			if (error.code === 'ENOENT' && !progress.portable && !progress.requirementsHash) return undefined;
			throw error;
		});
		return {
			...progress,
			requirementsHash: versions?.requirementsHash,
			legacyRequirementsHash: versions?.legacyRequirementsHash,
		};
	}

	async saveProgress(jiraKey: string, progress: ProgressState): Promise<void> {
		const { requirementsHash: _derived, legacyRequirementsHash: _legacy, ...state } = progress;
		await this.writeJson(jiraKey, 'progress.json', state);
	}

	async writeReport(jiraKey: string, name: string, content: string): Promise<string> {
		await this.ensureTaskDirs(jiraKey);
		const filePath = path.join(this.taskDir(jiraKey), 'reports', name);
		await fs.writeFile(filePath, content, 'utf8');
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
