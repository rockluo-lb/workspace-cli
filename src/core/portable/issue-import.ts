import fs from 'fs-extra';
import { z } from 'zod';
import { AppError } from '../shared/errors.js';

const text = z.string().trim().min(1);
export const materialSchema = z.strictObject({ reference: text, content: text });
export const issueImportSchema = z
	.strictObject({
		version: z.literal('1.0.0'),
		source: z.strictObject({ provider: text, url: z.url(), fetchedAt: z.iso.datetime() }),
		issue: z.strictObject({
			key: text,
			summary: text,
			description: z.string().optional(),
			acceptanceCriteria: z.array(text).min(1),
			labels: z.array(text),
			issueType: text.optional(),
			status: text.optional(),
			assignee: text.optional(),
			links: z.array(
				z.strictObject({
					type: z.enum(['jira', 'confluence', 'figma', 'prototype', 'api-doc', 'other']),
					url: z.url(),
					source: z.enum(['description', 'remoteLink', 'comment', 'manual']),
					title: text.optional(),
				})
			),
		}),
		/** Full retrieved text, including comments and external material needed by the task. */
		materials: z.array(materialSchema),
		zhCN: z
			.strictObject({
				summary: text,
				description: z.string(),
				acceptanceCriteria: z.array(text),
			})
			.optional(),
	})
	.superRefine((value, ctx) => {
		if (value.zhCN && value.zhCN.acceptanceCriteria.length !== value.issue.acceptanceCriteria.length)
			ctx.addIssue({
				code: 'custom',
				path: ['zhCN', 'acceptanceCriteria'],
				message: '中文验收条件须与原文逐项对应。',
			});
		if (value.issue.labels.includes('synthetic') || /synthetic|fixture|mock/i.test(value.source.provider)) {
			ctx.addIssue({
				code: 'custom',
				message: 'Portable tasks require real retrieved input, not synthetic fixtures',
			});
		}
		if (!new URL(value.source.url).pathname.endsWith(`/browse/${value.issue.key}`)) {
			ctx.addIssue({ code: 'custom', message: 'Source URL must identify the imported Jira issue' });
		}
	});

export async function readIssueImport(file: string, jiraKey: string) {
	const result = issueImportSchema.safeParse(
		await fs.readJson(file).catch(() => {
			throw new AppError('INVALID_ISSUE_INPUT', 'Issue snapshot must be readable JSON.');
		})
	);
	if (!result.success)
		throw new AppError(
			'INVALID_ISSUE_INPUT',
			result.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('\n')
		);
	const imported = result.data;
	if (imported.issue.key !== jiraKey)
		throw new AppError('INVALID_ISSUE_INPUT', 'Imported Jira key does not match the task');
	return imported;
}
