# S 系列 · 研发能力与实施去向

[返回里程碑总览](../vibe-milestones.md) · S1～S5 已整合，S6.1～S6.3 已实施，人工复核见文末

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

## 原始参考

- [Cursor pstack](https://github.com/cursor/plugins/tree/main/pstack) 提供目标复述、验证方法、纠错与规范精简的参考。
- [Matt Pocock Skills](https://github.com/mattpocock/skills) 提供需求澄清、功能切片、交接、复盘和架构诊断的参考。
