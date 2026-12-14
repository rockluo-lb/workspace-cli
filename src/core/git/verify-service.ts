import { exec } from 'node:child_process';
import os from 'node:os';
import { stripVTControlCharacters } from 'node:util';
import { isTestCommand } from '../execution/test-scope.js';
import type { CommandResult, VerifyService } from '../shared/types.js';

/** Per-command limit; a timed-out command is retried once before it counts as a failure. */
const COMMAND_TIMEOUT_MS = 15 * 60 * 1000;
/** Lower than the editor and the agent host so a full check does not freeze the machine. */
const CHECK_PRIORITY = 10;
const TIMEOUT_EXIT_CODE = 124;

interface Outcome {
	code: number;
	stdout: string;
	stderr: string;
	timedOut: boolean;
}

function runOnce(command: string, cwd: string, timeout: number): Promise<Outcome> {
	return new Promise((resolve) => {
		// The platform default shell keeps commands portable across macOS, Linux and Windows.
		const child = exec(
			command,
			{ cwd, timeout, maxBuffer: 64 * 1024 * 1024, killSignal: 'SIGTERM' },
			(error, stdout, stderr) => {
				if (!error) return resolve({ code: 0, stdout, stderr, timedOut: false });
				const failure = error as NodeJS.ErrnoException & {
					code?: number | string;
					killed?: boolean;
					signal?: string;
				};
				const timedOut = Boolean(failure.killed) && failure.signal === 'SIGTERM';
				resolve({
					code: timedOut ? TIMEOUT_EXIT_CODE : typeof failure.code === 'number' ? failure.code : 1,
					stdout,
					stderr: stderr || failure.message,
					timedOut,
				});
			}
		);
		try {
			// Set right after spawn: commands the shell starts later inherit the lower priority.
			if (child.pid) os.setPriority(child.pid, CHECK_PRIORITY);
		} catch {
			// Not permitted here or the process already exited; keep normal priority.
		}
	});
}

export class ShellVerifyService implements VerifyService {
	constructor(
		private readonly rootDir: string,
		private readonly timeoutMs = COMMAND_TIMEOUT_MS
	) {}

	async run(commands: string[]): Promise<CommandResult[]> {
		const results: CommandResult[] = [];

		for (const command of commands) {
			let outcome = await runOnce(command, this.rootDir, this.timeoutMs);
			// Timeouts under machine load are usually transient, so retry once before failing.
			if (outcome.timedOut) outcome = await runOnce(command, this.rootDir, this.timeoutMs);
			let stderr = outcome.stderr;
			if (outcome.timedOut) {
				stderr = `${stderr}\n\nTimed out twice after ${Math.round(this.timeoutMs / 60000)} min. Check machine load or narrow the command.`;
			} else if (outcome.code === 127) {
				stderr = `${stderr}\n\nHint: Command not found. Check that the script exists in your project's package.json and update vibe config (verify.taskCommands / verify.stepCommands) to match.`;
			}
			const noTests =
				outcome.code === 0 &&
				isTestCommand(command) &&
				/^\s*No (?:affected )?test(?:s| files) found\b/im.test(
					stripVTControlCharacters(outcome.stdout + '\n' + stderr)
				);
			if (noTests) stderr += '\nTest runner reported no tests. Check the selected files or base.';
			results.push({ command, code: noTests ? 1 : outcome.code, stdout: outcome.stdout, stderr });
		}

		return results;
	}
}
