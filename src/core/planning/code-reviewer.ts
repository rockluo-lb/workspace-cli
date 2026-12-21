import { TEST_FILE_PATTERN, isCodeFile } from '../shared/file-kinds.js';
import type { CodeReview, CodeReviewFinding, CodeReviewInput, CodeReviewer, DiffStat } from '../shared/types.js';

const ABSTRACTION_SMELL_PATTERN =
	/(abstract|factory|manager|wrapper|provider-base|base-[a-z]+|strategy|adapter|helper|utils?)\.(ts|tsx|js|jsx)$/i;
const SOURCE_FILE_PATTERN = /\.(ts|tsx|js|jsx)$/i;
const DEPENDENCY_MANIFEST_PATTERN = /(^|\/)package\.json$/i;
const MISSING_TEST_INSERTION_FLOOR = 80;

function normalize(file: string): string {
	return file.replace(/\\/g, '/');
}

function totalInsertions(diffStats: DiffStat[]): number {
	return diffStats.reduce((sum, stat) => sum + stat.insertions, 0);
}

function isPureAddition(stat: DiffStat): boolean {
	return stat.insertions > 0 && stat.deletions === 0;
}

function countsTowardSize(stat: DiffStat): boolean {
	return isCodeFile(stat.file);
}

export class HeuristicCodeReviewer implements CodeReviewer {
	review(input: CodeReviewInput): CodeReview {
		const { step, changedFiles, diffStats, repoContext, scopeResult, config, iteration } = input;
		const findings: CodeReviewFinding[] = [];
		const signals: string[] = [];
		let score = 0;

		const addFinding = (finding: CodeReviewFinding): void => {
			findings.push(finding);
			score += finding.weight;
		};

		const files = changedFiles.map(normalize);
		const sizedStats = diffStats.filter(countsTowardSize);
		const insertions = totalInsertions(sizedStats);
		const pureAdditions = sizedStats.filter(isPureAddition);

		for (const error of scopeResult.errors) {
			addFinding({
				category: 'scope',
				message: `Change outside step scope: ${error}`,
				weight: 0.3,
			});
		}
		for (const warning of scopeResult.warnings) {
			addFinding({
				category: 'scope',
				message: `Scope warning: ${warning}`,
				weight: 0.05,
			});
		}

		if (insertions > config.codeReview.maxInsertions) {
			addFinding({
				category: 'complexity',
				message: `This step adds ${insertions} lines (limit ${config.codeReview.maxInsertions}). Consider splitting it or removing unnecessary work.`,
				weight: 0.2,
			});
		}

		const maxFileLines = config.codeReview.maxFileLines;
		for (const stat of sizedStats) {
			if (stat.lines === undefined || stat.lines <= maxFileLines) {
				continue;
			}
			const linesBefore = stat.lines - stat.insertions + stat.deletions;
			if (linesBefore > maxFileLines) {
				continue;
			}
			addFinding({
				category: 'complexity',
				message: `This file has ${stat.lines} lines (limit ${maxFileLines}). Split at clear component, hook, utility, type or constant boundaries. If none exist, explain why the file should remain intact.`,
				file: normalize(stat.file),
				weight: 0.1,
			});
		}

		for (const file of files) {
			if (ABSTRACTION_SMELL_PATTERN.test(file) && pureAdditions.some((stat) => normalize(stat.file) === file)) {
				addFinding({
					category: 'over-engineering',
					message: `Check whether this new abstraction is necessary or can be inlined.`,
					file,
					weight: 0.15,
				});
			}
		}

		const manifestChanged = files.filter((file) => DEPENDENCY_MANIFEST_PATTERN.test(file));
		for (const file of manifestChanged) {
			addFinding({
				category: 'dependency',
				message: `Check whether the dependency change is necessary and whether existing dependencies can be reused (${repoContext.conventions?.dependencies.slice(0, 8).join(', ') || 'unknown'}).`,
				file,
				weight: 0.15,
			});
		}

		const conventions = repoContext.conventions;
		if (conventions) {
			const stepVerify = step.verifyCommands.join(' ');
			const lintScripts = conventions.scripts.filter((script) => /lint|typecheck|format/.test(script));
			if (conventions.lintTools.length > 0 && lintScripts.length > 0) {
				const covered =
					lintScripts.some((script) => stepVerify.includes(script)) ||
					conventions.lintTools.some((tool) => stepVerify.includes(tool));
				if (!covered) {
					addFinding({
						category: 'convention',
						message: `The project uses ${conventions.lintTools.join('/')}. Include the missing checks (${lintScripts.join(' / ')}) according to project conventions.`,
						weight: 0.1,
					});
				}
			}

			if (conventions.cursorRules.length > 0) {
				signals.push(`cursorRules=${conventions.cursorRules.join(', ')}`);
			}
			if (conventions.hasAgentsMd) {
				signals.push('AGENTS.md present');
			}
			if (conventions.tsStrict) {
				signals.push('tsconfig strict=true');
			}
		}

		const touchedSource = files.some((file) => SOURCE_FILE_PATTERN.test(file) && !TEST_FILE_PATTERN.test(file));
		const touchedTest = files.some((file) => TEST_FILE_PATTERN.test(file));
		if (
			touchedSource &&
			!touchedTest &&
			insertions >= MISSING_TEST_INSERTION_FLOOR &&
			repoContext.testTools.length > 0
		) {
			addFinding({
				category: 'convention',
				message: `This change adds ${insertions} lines without test changes. The project uses ${repoContext.testTools.join('/')}. Cover the changes or explain why tests are unnecessary.`,
				weight: 0.12,
			});
		}

		const riskScore = Number(Math.min(score, 1).toFixed(2));
		const threshold = config.codeReview.riskThreshold;
		const reachedMaxIterations = iteration >= config.codeReview.maxIterations;
		const passed = riskScore <= threshold;

		if (reachedMaxIterations && riskScore > threshold) {
			signals.push(
				`reached max code review iterations (${config.codeReview.maxIterations}); unresolved risk remains above threshold`
			);
		}

		signals.push(
			`score=${riskScore} threshold=${threshold} findings=${findings.length} files=${files.length} sizedFiles=${sizedStats.length} insertions=${insertions}`
		);

		return {
			jiraKey: input.jiraKey,
			stepId: step.id,
			riskScore,
			threshold,
			passed,
			retryExhausted: reachedMaxIterations && !passed,
			findings: findings.sort((a, b) => b.weight - a.weight),
			signals,
			iteration,
		};
	}
}
