import type { AppError } from '../core/shared/errors.js';
import type { DevSession } from '../core/shared/types.js';

// One envelope per command, even when a later phase fails after a successful write.
export const output = {
	json: false,
	records: [] as { title: string; value: unknown }[],
	lead: undefined as
		| {
				state: string;
				requiresUser: boolean;
				worker?: DevSession;
				instruction: string;
				action?: string;
		  }
		| undefined,
};
export function plain(text: string) {
	if (!output.json) process.stdout.write(text);
}
export function finish(error?: AppError) {
	if (output.json)
		process.stdout.write(
			JSON.stringify({
				ok: !error,
				records: output.records,
				lead: output.lead,
				error: error && {
					code: error.code,
					message: error.message,
					...(error.code === 'INVALID_RESULT' && { issues: error.message.split('\n') }),
				},
			}) + '\n'
		);
}
