# S 系列 · 研发能力与实施去向

[返回里程碑总览](../vibe-milestones.md) · S1～S5 已整合，S6 首次诊断完成，治理待办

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

- [ ] **S6.1 修复分流与恢复（P1，先测后拆）**。[addFixStep](../../src/core/orchestrator/scope-changes.ts#L130)（COMP-1835f599ca67）同时处理来源关联、范围、验收推导、分流及落盘。[CLI](../../src/cli/commands/fix.ts#L84) 与[面板反馈](../../src/application/commands/decision.ts#L122) 都经 startFix 进入，extend 另传 replan。历史 `3aefcbf`、`0fd8f68`、`68d9d5b` 分别引入分流、证据关联与恢复，继续叠加条件容易让两个入口结果分歧。
    1. 先在现有工作流集成测试补对照组。覆盖范围内样式修复、同验收项失败、无关项失败、明确指定失败项、跨范围扩展、重复 TODO 或 finding、未完成修复以及反馈重试。断言 fixId 或 stepId、审批复用、下一步和拒绝后无额外写入。
    2. 单独模拟 savePlan 成功后、归档或 saveProgress 前失败。重读 TaskStore 并重试，检查是否重复建步或丢失反馈关联。这里只识别到分次写入窗口，未证实损坏。若复现，独立修复并回归，沿用现有恢复路径。A4 的提交记账测试不能代替本场景。
    3. 行为锁定后只提取验收归属和修复路线判断。Git、审批、写入和日志仍归原编排。保留 startFix、addFixStep 和 CLI 契约。两个入口同条件同结果，无重复提交，不增加人工确认。测试、缺陷修复、结构整理分别提交，可独立回退。
- [ ] **S6.2 派发简报（P2，下一次调整角色输入时）**。[assembleBrief](../../src/core/portable/brief.ts#L40) 由 [PortableWorkflow](../../src/core/portable/workflow.ts#L410) 调用。沿用 A3 已有增量机制，分开选择角色材料与写入不可变快照。对比新建、复用、接替、规范变必读、记忆不可用时的必读集合、步骤、验收 ID 与来源哈希。任一必读材料丢失即回退，不增加子 Agent。
- [ ] **S6.3 流程图与派发（P2，随展示需求）**。[WorkflowPanel](../../dashboard/src/task/workflow/WorkflowPanel.tsx#L99) 63，[attemptsFor](../../src/application/queries/attempts.ts#L41) 49。沿用 workflowProgress 和 agentState，先核对查询与阶段投影，再视需要分离渲染。保留手动折叠、新派发自动展开、暂无更新不等于停止。复用 Dashboard 查询测试，前端做类型检查、构建及人工交互核对。无行为问题时保留现状。
- **观察项**。[startTask](../../src/core/orchestrator/task-start.ts#L28) 57、[inspectHook](../../src/cli/commands/hooks.ts#L91) 54、[resumeFromState](../../src/core/orchestrator/task-recovery.ts#L20) 47。现有初始化回滚、Lead 身份和恢复分支有各自职责。仅在入口行为不一致或重复故障时另立最小回归，不为压低数值增设准备阶段。

每一项独立复查变更与测试，再按同一口径重跑诊断。涉及任务写入的演练使用临时仓库和独立 VIBE_STATE_ROOT，禁止在真实项目回放。以上治理均未实施。

## 原始参考

- [Cursor pstack](https://github.com/cursor/plugins/tree/main/pstack) 提供目标复述、验证方法、纠错与规范精简的参考。
- [Matt Pocock Skills](https://github.com/mattpocock/skills) 提供需求澄清、功能切片、交接、复盘和架构诊断的参考。
