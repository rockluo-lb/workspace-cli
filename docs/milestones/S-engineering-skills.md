# S 系列 · 研发能力与实施去向

[返回里程碑总览](../vibe-milestones.md) · S1～S5 已整合，S6.1～S6.4 已实施，S6.5～S6.9 待执行

原提案见 `eb53bd8` 的 `docs/vibe-milestones.md`。自 `b499c5a` 起，S1～S5 的目标由 [A 系列](A-workflow-optimization.md) 和 [K 系列](K-project-knowledge.md) 承接，验收以实际落地的设计为准。旧清单中的候选实现不再单独排期。

| 编号 | 原目标               | 实施归属       | 核对重点                                              |
| ---- | -------------------- | -------------- | ----------------------------------------------------- |
| S1   | 需求澄清与隐含假设   | A1.1～A1.3     | 复用已知事实，可逆假设不阻塞，重大问题保留确认        |
| S2   | 功能切片与计划评审   | A1.2、A1.3     | 按可观察结果拆步，基建与业务 Dev 按职责复用，独立评审 |
| S3   | 验证方法沉淀与复用   | A2.2、K2～K5   | 有证据的方法进入项目审核，仅在适用的验证阶段召回      |
| S4   | 复盘与重复错误治理   | A2.1、A2.3、K6 | 按独立工单归并，区分问题解决、验收通过和流程摩擦      |
| S5   | 规范精简与上下文治理 | A3.1、A3.2     | 按阶段取用指引，保留必读资料、当前问题与证据入口      |

## S6 · 主动架构诊断

- [x] **S6.0 专项诊断**。在 `feat/n-knowledge@1ec7f9e` 用 Archify 关联[架构图](../../.archify/architecture-workspace-cli-20261230-140630/workspace-cli-architecture.html)复核，另在本地 `main@435031a` 隔离副本按相同 TS 规则扫描。两次 prepare 退出码均为 0。只读评审，未改工作流。日常变更仍按 [Q 系列](Q-code-review.md) 评审。

### 诊断依据

| 检查                                      |              main |            N 分支 | 判断                                                              |
| ----------------------------------------- | ----------------: | ----------------: | ----------------------------------------------------------------- |
| 分析文件                                  |               272 |               273 | 均排除 61 个测试或生成文件，解析失败 0                            |
| 错误 / 警告 / 信息                        |       0 / 45 / 70 |       0 / 45 / 71 | N 分支 44 条函数警告、1 条集中度警告                              |
| 未知目标的依赖记录                        |                35 |                36 | 未解析边和运行时调用仍需手工核对                                  |
| 修复分流 / 流程图 / 派发简报圈复杂度      |      83 / 63 / 59 |      83 / 63 / 59 | 主线已有，不能归因于 N 系列                                       |
| 知识审核 / 原始记录 / 召回 / 提炼圈复杂度 | 27 / 30 / 36 / 28 | 47 / 39 / 46 / 37 | 先处理 [N9 召回偏差](N-knowledge.md#后续复核)，局部拆分随改动进行 |

N 分支快照 `1b6a4021f12dfdfbdd274a741b4e0e2f44fafa857209fb72a3a46bb77a3bb037`。15 个静态模块、26 条模块依赖。未报告文件或模块循环。图外发现 22 条，10 个模块未映射、4 个模块对应多个图组件，未配置分层规则。架构图描述逻辑角色，不能把图外发现直接判为违规。主线仅比较源码指标，不对比图覆盖率。

`src/core` 占 15,853 / 27,939 行（57%）。`src/contracts` 在本次模块图中无出边，未复现旧版 contracts → core 回环。保留共享契约和按职责直接导入，暂不统一增加 index.ts、拆包、迁库或新增常驻检查。后续复测使用相同口径，保存分支及快照编号，关注行为差异，不用警告清零作为验收门槛。

```sh
OUT=$(mktemp -d)
node "$HOME/.dsh/skills/archify/bin/archify.mjs" code-analysis prepare "$PWD" --language ts --locale zh-CN --ir .archify/architecture-workspace-cli-20261230-140630/candidate.json --out "$OUT/report"
```

### 后续治理顺序

- [x] **S6.1 修复分流与恢复**　`94ab1fa`、`2192c62`、`0b7fc2f`。[工作流集成测试](../../tests/integration/workflow.test.ts) 覆盖范围内样式修复、相关与无关失败项、明确失败项、重复 TODO 和评审问题、未完成修复及反馈重试。15 项通过，退出码 0。
    - 已复现归档失败留下新计划。[编排](../../src/core/orchestrator/scope-changes.ts#L121) 先归档，进度原子写入失败则恢复之前的计划。两处分别注入异常，重读后重试仅建一步，重复反馈被拒绝。未模拟进程被强杀、断电或回滚写入同时失败。
    - 验收归属和分流留在同一模块，[CLI](../../src/cli/commands/fix.ts#L84) 和[面板反馈](../../src/application/commands/decision.ts#L122) 仍走 startFix，未增加审批。异常验证针对共用编排入口。
- [x] **S6.2 派发简报**　`5848855`。[roleMaterials](../../src/core/portable/brief.ts#L40) 集中选取步骤、文件、验收、需求修订、共享影响和关联交接。来源写入顺序、哈希、必读规则和会话复用机制保持原样。工作流、会话及记忆回归 36 项通过，退出码 0。未用真实宿主逐份比对所有简报。
- [x] **S6.3 流程图与派发**　`38113ff`。已复现活动标记先于派发详情写入时，角色存在但无对应子任务。[查询](../../src/application/queries/attempts.ts) 和[流程图](../../dashboard/src/task/workflow/workflowProgress.ts) 使用同一有效派发判断，中间状态走已有查询重试。保留手动折叠和新派发自动展开，静默不判停止。查询 23 项、类型检查与构建退出码 0。
- [ ] 人工复核刷新后手动折叠、新派发自动展开和全屏交互。保留原有布局和点击行为。
- **观察项**。[startTask](../../src/core/orchestrator/task-start.ts#L28) 57、[inspectHook](../../src/cli/commands/hooks.ts#L91) 54、[resumeFromState](../../src/core/orchestrator/task-recovery.ts#L20) 47。现有初始化回滚、Lead 身份和恢复分支有各自职责。仅在入口行为不一致或重复故障时另立最小回归，不为压低数值增设准备阶段。

### 复测记录

`refactor/architecture-review@38113ff`，快照 `69816188c25a47ea009b3e6b493c10999727ebd584651e0a4570214d429ad650`。按上方命令复扫 274 个文件，0 错误、45 警告、72 信息，无解析失败或依赖循环。警告总数未下降。圈复杂度变化如下。

| 函数                 | N 分支 | 优化后 |
| -------------------- | -----: | -----: |
| addFixStep           |     83 |     66 |
| assembleBrief        |     59 |     49 |
| attemptsFor          |     49 |     42 |
| WorkflowPanel        |     63 |     63 |
| KnowledgePanel       |     47 |     23 |
| distill              |     37 |     34 |
| recall 内 addLessons |     46 |     44 |

新拆出的 KnowledgeCard 为 27。变更文件 ESLint、pnpm typecheck、pnpm build、隔离目录 pnpm test --maxWorkers=4 全部退出码 0，54 个文件共 263 项通过。各提交可独立核对，回退时按依赖逆序处理，无数据迁移。

### S6 后续职责拆分

- [x] **修复编排**　`2e7b104`、`9d751a8`。[步骤准备](../../src/core/orchestrator/repair-step.ts) 集中处理排队条件、评审问题和 TODO 去重、验收归属、反馈及 Dev 归属。[addFixStep](../../src/core/orchestrator/scope-changes.ts#L121) 负责工作区检查、分流、重审和保存。计划与进度已落盘时，追加日志失败只发出警告。隔离演练验证了日志失败后只新增一步，普通修复进入编码，扩展进入评审。
- [x] **流程图**　`e58d228`。[WorkflowPanel](../../dashboard/src/task/workflow/WorkflowPanel.tsx) 保留折叠、全屏、展开选择和导航。[WorkflowTrack](../../dashboard/src/task/workflow/WorkflowTrack.tsx) 按阶段归组派发、展示节点及返工记录。[WorkflowSummary](../../dashboard/src/task/workflow/WorkflowSummary.tsx) 展示摘要，与节点共用阶段和阻塞原因。人工交互复核仍待完成。

本轮开始前 addFixStep 圈复杂度为 64，拆分后为 21，prepareRepairStep 为 19。WorkflowPanel 从 63 降至 13，WorkflowTrack 为 19，WorkflowSummary 为 21。Archify 按同一口径扫描 277 个文件，0 错误、43 警告、76 信息。全量回归 54 个文件、263 项通过。变更文件 ESLint、类型检查、CLI 和 Dashboard 构建退出码均为 0。

### S6.4～S6.9 优化计划

以 `0b99209` 的[架构图](../../.archify/architecture-workspace-cli-20261230-152503/workspace-cli-architecture.html)和 Archify 3.5 TypeScript 诊断为基线。277 个文件，0 错误、40 警告、76 信息。优先核对 3 条恢复风险，再按职责处理 16 条复杂度警告。其余 21 条随业务变化复核或保留。不以警告清零为目标。

- [x] **S6.4 工作流状态一致性（P1）**。`bb6f9d9` 修复首次规划和重规划的中断恢复，统一 Git 提交检查，区分派发登记中和已就绪。复现及复测见下方记录。
- [ ] **S6.5 任务恢复与人工决策（P2）**。梳理 `pendingDecision`、`resumeFromState`、`taskGuidance`、`registerDecisionCommand` 和 `waitDecision`。集中审批有效性和动作优先级，保留查询展示与当前执行资格的区别。对照 CLI 和面板检查组合审批、等待期间换版、活跃会话、切换分支和过期证据。
- [ ] **S6.6 派发简报（P2）**。分离 `buildBrief` 的派发资格与材料准备、`assembleBrief` 的规则及上下文组装。复用 `roleMaterials` 和 `selectMemory`。固定输入逐角色比对来源顺序、必读项、快照、哈希输入及完整和精简简报。
- [ ] **S6.7 验收复用与增量评审（P2）**。在 `repairEvidence`、`reviewBase`、`acceptFile`、`verifyTask` 间复用快照、提交和范围核验，分别维护评审及验收资格。覆盖失败发现关联、局部修复、共享影响、截图缺失和过期命令。提交结果时复核，证据不足回到完整评审或重新验收。
- [ ] **S6.8 记忆召回与学习状态（P2）**。分离 `recall`、`addLessons`、`learning.ts` 的 `project` 中的资格、相关性、排序和暂停恢复判断。固定数据比对候选顺序、排除原因、预算与角色限制，验证私人和项目隔离、任务排除、无 FTS5 与记忆不可用场景。保持存储结构和权重。
- [ ] **S6.9 派发查询与返工状态（P2）**。拆分 `attemptsFor` 的单次记录核验与聚合，梳理 `repairStatus` 提交前后及终止、阻塞的优先级。核对跨运行记录、派发中间状态、返工复审和验收，刷新时保留面板选择和折叠状态。

每项独立提交。复用已有测试，检查变更文件、类型和相关构建，涉及界面时复核交互。复测保留相同分析范围、规则和架构图，区分静态信号与已复现问题。

### S6.4 复现与复测

在 `refactor/architecture-review` 上先用 `0d86a8f` 的代码复现，再用 `bb6f9d9` 复测。每个场景独立创建临时 Git 仓库和 `VIBE_STATE_ROOT`，导入合成工单，通过实际 TaskStore、编排器和 CLI 读回。故障注入只在外置演练进程中进行，没有改动真实任务。

| 场景                                                     | 修复前                                                              | 修复后                                                                                                                                                                      |
| -------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 首次提交带 `infraSession` 和复用清单的计划，进度保存抛错 | 新计划残留，重试报 `PLAN_INVALID`                                   | 原输入重试成功，基建会话只登记一次。分别在进度落盘前后退出进程，再用 CLI 重试，最终均只有一份对应计划归档                                                                   |
| 改写已有计划时进度保存失败，或写日志失败                 | 前者残留新计划，后者把已保存的操作报告为失败                        | 进度或归档失败后旧计划仍有效。日志失败时返回已保存的计划和警告                                                                                                              |
| 保持父提交和提交信息不变，提交中加入范围外文件           | `recover` 返回 `COMMIT_PENDING`，提交校验返回 `COMMIT_TREE_CHANGED` | 两者均返回 `COMMIT_TREE_CHANGED`。暂存匹配、已完成、范围内改写分别返回 `staged`、`committed`、`recheck`，执行时再次校验                                                     |
| 首次评审登记后令 `dispatch.json` 写入失败或强制退出      | 普通失败残留 Reviewer，新会话被拒。中断后错误提示 `WAIT_WORKER`     | 普通失败只释放当前登记产生的绑定，可换会话重试。派发详情写入前后强制退出均提示 `RECOVER`，未确认停止时拒绝清理。确认后，详情未写入时可重新分配，详情已写入时保留原 Reviewer |

[计划写入与恢复](../../src/core/state/plan-write.ts) 在两个文件都变化时暂存原计划和版本摘要。TaskStore 读取有效版本，下一次持锁写操作按磁盘版本恢复或清理，遇到意外变更保留现场。不可变归档不回滚。范围限于当前任务生成计划，不涵盖跨仓库分组写入。[提交恢复](../../src/core/portable/checked-commit.ts) 的只读检查与实际执行共用 Git 判断。[派发登记](../../src/core/portable/workflow.ts#L523) 沿用现有活动文件独占槽位，登记完成前禁止接收结果。

变更文件 ESLint、`pnpm typecheck`、`pnpm build`、隔离状态下 `pnpm test --maxWorkers=4` 均退出 0。最终全量回归 54 个文件、263 项通过。未连接真实 Jira 或原生 Worker，未模拟整机断电。

Archify 3.5 复用上方基线图与 TS 规则，`prepare` 退出 0，耗时 5.19 秒。278 个文件，0 解析错误，0 错误、37 警告、79 信息。警告减少的三项如下，无新增警告。仍有 39 条未知目标依赖，未配置分层规则。快照 `c20ecbe7c09bf295814558ca028010f19fbe3076825d3e0ff73f43a067639813`。

| 函数                        | 原圈复杂度 | 当前圈复杂度 | 拆分出的主要职责                          |
| --------------------------- | ---------: | -----------: | ----------------------------------------- |
| `generatePlan`              |         45 |           19 | 替换资格 9、需求与验收映射 13、进度推导 9 |
| `registerResumeCommand`     |         28 |           14 | 恢复命令 16、共享提交检查 12              |
| `PortableWorkflow.dispatch` |         32 |           11 | Dev 派发准备 8、独占登记 17               |

## 原始参考

- [Cursor pstack](https://github.com/cursor/plugins/tree/main/pstack) 提供目标复述、验证方法、纠错与规范精简的参考。
- [Matt Pocock Skills](https://github.com/mattpocock/skills) 提供需求澄清、功能切片、交接、复盘和架构诊断的参考。
