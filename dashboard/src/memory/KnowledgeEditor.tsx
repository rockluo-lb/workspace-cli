import { Button, Input, Modal } from 'antd';
import { useState } from 'react';
import { knowledgeEdit, type KnowledgeEdit } from '../../../src/contracts/knowledge';
import type { LearningItem } from '../../../src/contracts/learning';
import { MemoryButton } from './MemoryButton';
import s from './Palace.module.css';

const labels = {
	title: '标题',
	scenario: '适用场景',
	rule: '执行规则',
	boundary: '适用边界',
	verification: '验证方法',
	comparison: '原因与项目依据',
};
export function KnowledgeEditor({ item, workspace }: { item: LearningItem; workspace: string }) {
	const [draft, setDraft] = useState<{ revision: string; fields: KnowledgeEdit }>();
	const meta = item.knowledge!;
	const valid = draft && draft.revision === item.revision && knowledgeEdit.safeParse(draft.fields).success;
	return (
		<>
			<Button
				onClick={() =>
					setDraft({
						revision: item.revision,
						fields: {
							title: meta.title,
							scenario: meta.scenario,
							rule: item.text,
							boundary: meta.boundary ?? '',
							verification: meta.verification ?? '',
							comparison: meta.comparison,
						},
					})
				}
			>
				编辑后批准
			</Button>
			{draft && (
				<Modal
					open
					title="编辑项目经验"
					onCancel={() => setDraft(undefined)}
					footer={
						<>
							<Button onClick={() => setDraft(undefined)}>取消</Button>
							<MemoryButton
								type="primary"
								disabled={!valid}
								onSaved={() => setDraft(undefined)}
								decision={{
									type: 'editKnowledge',
									workspace,
									revision: draft.revision,
									fields: draft.fields,
								}}
							>
								批准本地复用
							</MemoryButton>
						</>
					}
				>
					<p>仅保存到本项目记忆库。后续如需写入项目文档，由宿主重新核对全文。</p>
					{(Object.keys(labels) as (keyof KnowledgeEdit)[]).map((key) => (
						<label className={s.field} key={key}>
							{labels[key]}
							<Input.TextArea
								autoSize={{ minRows: key === 'rule' ? 2 : 1, maxRows: 5 }}
								value={draft.fields[key]}
								onChange={(e) =>
									setDraft({ ...draft, fields: { ...draft.fields, [key]: e.target.value } })
								}
								status={
									knowledgeEdit.shape[key].safeParse(draft.fields[key]).success ? undefined : 'error'
								}
							/>
						</label>
					))}
					{draft.revision !== item.revision ? (
						<p role="alert">候选已变化，请核对最新内容后重新编辑。</p>
					) : (
						!valid && (
							<p role="alert">
								各项必填且限单行，不含尖括号。标题限 48 字，场景和边界各 120 字，规则 600 字，其余各 200
								字。
							</p>
						)
					)}
				</Modal>
			)}
		</>
	);
}
