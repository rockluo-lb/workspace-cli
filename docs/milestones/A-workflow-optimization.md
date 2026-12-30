# A 系列 · 工作流与数据访问精简

[返回里程碑总览](../vibe-milestones.md) · A1～A4 已交付

复审基线为 `eb53bd8`，实施顺序由 `b499c5a` 调整。以下耗时、字节数、回放和测试数量来自各阶段交付时的记录，后续变更需重新测量。当前流程仍保留七个阶段。

## A1 · 工作流降噪（P0，原 S1、S2）

- [x] **A1.1 本地诊断与人工决定分离**　在 [评审器](../../src/core/planning/plan-reviewer.ts) 和 [编排](../../src/core/orchestrator/plan-workflow.ts) 区分辅助诊断和正式审批。可逆假设不累计为阻塞，独立评审流程中的评分不能单独触发提问或架构审批。保留 [正式决定](../../src/core/approval/decision.ts)、Spec 阻塞项及验收映射。检查 plan、review 和 resume 指向同一动作。
- [x] **A1.2 澄清与功能切片**　更新 [规划指引](../../definitions/skills/vibe/references/planning.md) 和需求分析 Skill。复用已回答的问题、项目规范和相邻实现。按可观察结果拆分，按需复用基建与业务 Dev。无新增报告或必经的基建调研。
- [x] **A1.3 独立评审降噪**　更新 [角色契约](../../definitions/teams/delivery/roles.contract.md)。对照需求与规范，只将有依据的阻塞缺陷写入 findings。串行修改同一文件、拆分偏好和可逆默认值不单独触发返工。保留稳定问题 ID、复审与非阻塞偏差记录。

**交付记录**　A1.1 `2405f0b`，A1.2 `6394199`，A1.3 `3cc0fd8`。ESLint（修改的 TS）、`pnpm typecheck`、`pnpm build` 和隔离全量测试均退出 0，49 个文件共 239 项通过。工作流总览同步后再次核对定义加载并通过 13 项 Skill 和下一步判断检查。隔离编排回放中，三条普通假设评分为 0，高分连续至第四轮仍指向独立评审，加入权限变更后要求人工决定。未执行真实宿主端到端验证。

**验收场景**　沿用排序、分页和空态时，连续本地检查仍进入独立评审。已确认决定不重复询问。缺失非关键设计只登记一次；权限变化仍需确认，遗漏验收映射仍拒绝计划。列表查询与编辑可分两步复用业务 Dev，计划未通过独立评审不得编码。

## A2 · 评审与知识统一（P1，原 S3、S4）

- [x] **A2.1** 统一 [记忆学习](../../src/core/memory/retrospective.ts) 与 [评审展示](../../src/application/transforms/dashboard/reviews.ts) 的问题生命周期。回放第一轮发现 A、第二轮解决 A 并发现 B、第三轮解决 B。显式解决和验收验证分开判断，跨运行和复用 ID 不串联。
- [x] **A2.2** 在 [学习入口](../../src/core/memory/workflow-learning.ts) 提炼有证据的成功验证方法，记录任务、尝试和验收 ID。复用 K 系列验证类知识、脱敏、审核及 verify 专属召回。回放跨项目隔离、未批准、路由变化和证据失效。
- [x] **A2.3** 按独立工单统计复发，区分流程摩擦、工具故障与业务问题。优先使用显式 reviewSource，核实历史关联留存后再评估移除展示推断。不得把推断当成验收证据。

**交付记录**　A2.1 `4650f4b`，A2.2 `cd77dfd`，A2.3 `885f3a9`。修改文件 ESLint、类型检查、构建和隔离全量测试退出 0，49 个文件共 239 项通过。隔离回放覆盖分批解决、编号复用、跨运行、缺少证据、方法去重与重审、角色及项目隔离、按独立工单统计复发和验证。已只读核对 PJ-4205 的五条修复关联，缺少显式来源时仍保留标注推断的展示，显式来源优先。未执行真实宿主端到端或浏览器测试。

## A3 · 上下文精简（P1，原 S5）

- [x] **A3.1** 入口只导航，Skill 说明流程，角色契约说明分工，resume 提供当前动作。分阶段加载特殊处理，保留运行固定定义。
- [x] **A3.2** 对照 [会话增量](../../src/core/portable/sessions.ts) 和 [恢复上下文](../../src/core/portable/continuity.ts)，分别统计首次、续跑、换宿主和返工时简报、消息及实际读取引用的字节。不得丢失待答问题、有效决定、验收范围或证据入口。

**交付记录**　A3.1 `663b772`，A3.2 `ebb76f5`。主 Skill 从 8,722 降至 4,908 字节，特殊处理按阶段读取。只压缩派发给角色的 JSON，保留完整简报、版本计算、结果模板与七步流程。增量附当前完整简报入口，选读转必读时即使内容未变也补发引用。

**只读回放**　以 PJ-4205 首次编码、最后一次编码（分别模拟保留会话和更换宿主）、返工后最后一次验证为样本。下表为 UTF-8 字节，箭头表示调整前后。

| 场景       |  精简简报或增量 |      恢复记录 | 结果模板 | 派发消息 | 实读必读引用 |
| ---------- | --------------: | ------------: | -------: | -------: | -----------: |
| 首次编码   |   8,274 → 7,428 |             0 |      304 |      391 |       34,809 |
| 原会话续跑 |   6,530 → 6,127 |             0 |      304 |      391 |            0 |
| 更换宿主   | 12,108 → 11,101 | 2,830 → 2,521 |      304 |      546 |       34,809 |
| 返工后验证 | 18,822 → 16,853 |             0 |    1,921 |      391 |       41,453 |

消息按契约字段与路径序列化。回放按内容哈希去重读取必读快照，仅续跑复用上一轮已读内容。未计选读材料、实际代码差异、工具输出或宿主附加提示，不能据此推算真实会话 token 消耗。

已核对 65 份简报的待答问题、决定、验收范围和必读路径，并模拟同哈希规范转必读。CLI Skill 输出与源文件一致。修改文件 ESLint、类型检查、构建和隔离全量测试通过（49 个文件，239 项）。未执行真实宿主端到端或浏览器测试。

## A4 · 数据访问精简（P1，原 M3～M5 部分）

- [x] **A4.1** 统一 [TaskStore](../../src/core/state/task-store.ts) 数据入口与当前契约。清理旧文件名和摘要回退，核对审批与回执消费者。格式不符时由宿主按 [恢复指引](../../definitions/skills/vibe/references/recovery.md) 备份、修复并复核单个任务。不得自动重建任务或篡改证据。
- [x] **A4.2** 复用写锁、原子文件写入和提交意图。回放初始化中断、提交后记账前中断、并发覆盖和证据路径越界。重试只产生一次提交和一条记录，冲突保留现场。
- [x] **A4.3** 优化 [概览查询](../../src/application/queries/dashboard.ts)，按需读取详情。记录文件读取量和耗时，对照 CLI、概览、详情的状态与统计，确认跨分支只读和写入校验仍分离。

**交付记录**　A4.1 `dcc892a`，A4.2 `4e317b2`，A4.3 `83f97c1`。任务只读取 `requirement.json`，审批与回执使用同一规范化内容摘要。保留原有七步流程、写锁与提交意图。写入使用独立临时文件和同目录原子替换。

- 隔离回放覆盖初始化失败回滚、同任务锁冲突、检查记录链接越界和提交成功后记账中断。重试后仅一个新提交和一条提交记录。未模拟断电。
- 20 个模拟任务，单项目概览预热一次后测量 7 次。需求、进度与计划 JSON 读取合计 180 → 60 次，查询耗时中位数 46.7 → 19.7 ms。样本无派发历史，次数不含目录扫描和附加证据，不能外推到大型任务。
- 5 种任务状态下 CLI 摘要、概览和详情的阶段、步骤总数、验收统计及待办数一致。在临时 Git 仓库切回主分支后，概览和详情仍显示可交付，1 项验收通过。写入查询未复用异分支回执，交付命令返回 `BASE_BRANCH_CHANGED`。
- 修改文件 ESLint、类型检查、构建和隔离全量测试通过（49 个文件，239 项）。未修改真实任务，未做宿主端到端和浏览器测试。

**暂缓**　任务全面 SQLite 化、独立证据索引、跨任务全文检索、数据库轮询、存储切换。出现可复现的性能或可靠性问题后再单独评估。长期记忆继续使用 SQLite 与 FTS5。[S6 架构诊断](S-engineering-skills.md#s6--主动架构诊断) 已单独完成首次复核。

## 回归检查入口

按影响范围选用，使用独立临时状态目录。

```sh
# A4 存储
VIBE_STATE_ROOT=$(mktemp -d) pnpm test tests/unit/{task-store,state-paths,decision,checked-commit}.test.ts
# A2、A4 证据
VIBE_STATE_ROOT=$(mktemp -d) pnpm test tests/unit/result-evidence.test.ts tests/unit/dashboard/queries tests/integration/workflow.test.ts
# A4 查询
VIBE_STATE_ROOT=$(mktemp -d) pnpm test tests/unit/dashboard tests/unit/memory-palace.test.ts tests/integration/{group,productivity}.test.ts
# 跨层改动
pnpm typecheck && pnpm build
VIBE_STATE_ROOT=$(mktemp -d) pnpm test
# A1
VIBE_STATE_ROOT=$(mktemp -d) pnpm test tests/unit/{task-spec,planner,plan-reviewer,plan-trace,workflow-sessions}.test.ts
# A2
VIBE_STATE_ROOT=$(mktemp -d) pnpm test tests/unit/{lessons,retrospective,memory-palace,project-rules}.test.ts
# A3 及所有工作流指引变更
VIBE_STATE_ROOT=$(mktemp -d) pnpm test tests/unit/{skill-text,next-action,workflow-sessions}.test.ts
VIBE_STATE_ROOT=$(mktemp -d) pnpm exec tsx src/cli/index.ts skill
```
