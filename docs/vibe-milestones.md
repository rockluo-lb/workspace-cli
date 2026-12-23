# Vibe 项目架构里程碑 · 实施与验收

复审基线 `eb53bd8`。A1～A4 是仓库研发待办，替代原 M3～M6、S1～S5 的执行顺序。每个编号小项独立提交，验收通过后登记结果。

**唯一主流程**　需求分析 → 方案规划 → 计划评审 → 编码开发 → 分支评审 → 最终验证 → 交付。

记忆、TODO、恢复和复盘按需使用。保留独立评审、范围校验、人工授权及有效验收证据。轻量修复复用范围内有效证据，确认既定验收项失败才走对应标准返工。面板只供工程师查看和操作。

## A1 · 工作流降噪（P0，原 S1、S2）

- [x] **A1.1 本地诊断与人工决定分离**　在 [评审器](../src/core/planning/plan-reviewer.ts) 和 [编排](../src/core/orchestrator/plan-workflow.ts) 区分辅助诊断和正式审批。可逆假设不累计为阻塞，独立评审流程中的评分不能单独触发提问或架构审批。保留 [正式决定](../src/core/approval/decision.ts)、Spec 阻塞项及验收映射。检查 plan、review 和 resume 指向同一动作。
- [x] **A1.2 澄清与功能切片**　更新 [规划指引](../definitions/skills/vibe/references/planning.md) 和需求分析 Skill。复用已回答的问题、项目规范和相邻实现。按可观察结果拆分，按需复用基建与业务 Dev。无新增报告或必经的基建调研。
- [x] **A1.3 独立评审降噪**　更新 [角色契约](../definitions/teams/delivery/roles.contract.md)。对照需求与规范，只将有依据的阻塞缺陷写入 findings。串行修改同一文件、拆分偏好和可逆默认值不单独触发返工。保留稳定问题 ID、复审与非阻塞偏差记录。

**交付记录**　A1.1 `2405f0b`，A1.2 `6394199`，A1.3 `3cc0fd8`。ESLint（修改的 TS）、`pnpm typecheck`、`pnpm build` 和隔离全量测试均退出 0，49 个文件共 239 项通过。工作流总览同步后再次核对定义加载并通过 13 项 Skill 和下一步判断检查。隔离编排回放中，三条普通假设评分为 0，高分连续至第四轮仍指向独立评审，加入权限变更后要求人工决定。未执行真实宿主端到端验证。

**验收场景**　沿用排序、分页和空态时，连续本地检查仍进入独立评审。已确认决定不重复询问。缺失非关键设计只登记一次；权限变化仍需确认，遗漏验收映射仍拒绝计划。列表查询与编辑可分两步复用业务 Dev，计划未通过独立评审不得编码。

## A2 · 评审与知识统一（P1，原 S3、S4）

- [x] **A2.1** 统一 [记忆学习](../src/core/memory/retrospective.ts) 与 [评审展示](../src/application/transforms/dashboard/reviews.ts) 的问题生命周期。回放第一轮发现 A、第二轮解决 A 并发现 B、第三轮解决 B。显式解决和验收验证分开判断，跨运行和复用 ID 不串联。
- [x] **A2.2** 在 [学习入口](../src/core/memory/workflow-learning.ts) 提炼有证据的成功验证方法，记录任务、尝试和验收 ID。复用 K 系列验证类知识、脱敏、审核及 verify 专属召回。回放跨项目隔离、未批准、路由变化和证据失效。
- [x] **A2.3** 按独立工单统计复发，区分流程摩擦、工具故障与业务问题。优先使用显式 reviewSource，核实历史关联留存后再评估移除展示推断。不得把推断当成验收证据。

**交付记录**　A2.1 `4650f4b`，A2.2 `cd77dfd`，A2.3 `885f3a9`。修改文件 ESLint、类型检查、构建和隔离全量测试退出 0，49 个文件共 239 项通过。隔离回放覆盖分批解决、编号复用、跨运行、缺少证据、方法去重与重审、角色及项目隔离、按独立工单统计复发和验证。已只读核对 PJ-4205 的五条修复关联，缺少显式来源时仍保留标注推断的展示，显式来源优先。未执行真实宿主端到端或浏览器测试。下一项为 A3.1。

## A3 · 上下文精简（P1，原 S5）

- [ ] **A3.1** 入口只导航，Skill 说明流程，角色契约说明分工，resume 提供当前动作。分阶段加载特殊处理，保留运行固定定义。
- [ ] **A3.2** 对照 [会话增量](../src/core/portable/sessions.ts) 和 [恢复上下文](../src/core/portable/continuity.ts)，分别统计首次、续跑、换宿主和返工时简报、消息及实际读取引用的字节。不得丢失待答问题、有效决定、验收范围或证据入口。

## A4 · 数据访问精简（P1，原 M3～M5 部分）

- [ ] **A4.1** 统一 [TaskStore](../src/core/state/task-store.ts) 数据入口与当前契约。清理旧文件名和摘要回退，核对审批与回执消费者。格式不符时由宿主按 [恢复指引](../definitions/skills/vibe/references/recovery.md) 备份、修复并复核单个任务。不得自动重建任务或篡改证据。
- [ ] **A4.2** 复用写锁、原子文件写入和提交意图。回放初始化中断、提交后记账前中断、并发覆盖和证据路径越界。重试只产生一次提交和一条记录，冲突保留现场。
- [ ] **A4.3** 优化 [概览查询](../src/application/queries/dashboard.ts)，按需读取详情。记录文件读取量和耗时，对照 CLI、概览、详情的状态与统计，确认跨分支只读和写入校验仍分离。

**暂缓**　任务全面 SQLite 化、独立证据索引、跨任务全文检索、数据库轮询、存储切换及 S6 主动架构诊断。出现可复现的性能或可靠性问题后再单独评估。长期记忆继续使用 SQLite 与 FTS5。

## 已完成 · 数据架构

**旧任务处理原则**　Vibe 只维护当前任务契约。宿主 Agent 在恢复具体任务遇到格式不符时按最新规范修复，正常任务不新增预检。禁止在 CLI、查询、面板或存储层新增旧字段回退、旧路径映射、双版本摘要匹配或批量迁移工具。当前格式的历史运行、复审关系和留存证据仍按正常业务规则读取。此约束针对任务数据，不改变长期记忆库的管理方式。

<a id="m1"></a>

### M1 · 统一数据契约和状态来源

- [x] 从 `progress.commits` 推导已提交步骤，TaskStore 读取时还原完整计划。
- [x] 分离任务交付事实、工作区状态和执行权限。CLI 与面板共享跨分支只读判断。
- [x] 更新测试数据，分别验证存储格式与读取后的业务结果。补充提交 `e4fe8d3`。

**已验收**　PJ-4205 在其他分支下仍可查看有效交付记录。任务分支提交不匹配时不复用旧结果，实际执行继续校验工作区。

<a id="m2"></a>

### M2 · 记忆宫殿与检索

- [x] 私人与项目库升级至 SQLite v2，迁移项目规范、技能镜像，保留绑定前的规范预览。
- [x] 补建任务、文件和依赖关联。按实体和 FTS5 筛选候选，再读取证据与学习事件。
- [x] 改进重复经验合并和待审排序，隔离私人数据，排除待审、拒绝和暂停的经验。

**已验收**　迁移时核对了 59 份规范与技能来源、51 条任务关联和 4 条文件关联。已验证无 FTS5 降级、恢复索引、重复打开与原审核状态保留。

## K 系列 · 项目知识沉淀

K 系列复用 M2 项目库，在当前任务存储上运行。它覆盖 S3、S4 的部分能力，独立验证方法的自动提取和治理回放仍按原清单验收。日常使用见 [README](../README.md#learning-and-recovery-m4)。

- [x] **K1** 区分自动关联的来源文件和显式跟踪的依赖，保留人工反例与暂停。提交 `16bf90c`。
- [x] **K2** 宿主按项目规范和类似业务提炼候选，保留原始来源，校验去重后待审。提交 `05512ac`。
- [x] **K3** 项目默认展示知识卡片，分开待决策、已采纳、已忽略与原始记录，私人视图保持原状。提交 `897cc53`。
- [x] **K4** 宿主在自主学习时通读目标文件，区分精确覆盖、定点追加和全文重写。前两种可在面板核对差异并确认，复杂整合交给宿主。
- [x] **K5** 发布后按项目文件核验正文，刷新索引。章节缺失或摘要不符时不注入。提交 `ad13eea`。
- [x] **K6** 历史提炼支持按任务筛选未关联来源。备份后对照原始记录、审核状态、事件和证据，确认候选独立待审。隔离回放覆盖重复输入、文件冲突、路径越界、发布后检索和失效恢复。全量回归 49 个文件、239 项通过。未做浏览器视觉验收。

## 已完成 · R 系列开发与评审

- [x] R1～R4 评审问题追踪、结果筛选、证据与 TODO 抽屉、开发步骤聚合。`818e3bb`、`416973d`、`f6eb07b`、`fb5d174`。
- [x] 单次修复关联推断与当前问题编号提示。`c2fe5f4`、`cde033f`。

### 现有检查入口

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

**交付记录格式**　每个已完成项在对应复选框后补充 `提交号 | 检查及退出码 | 场景与实际结果 | 未验证范围或回滚说明`。失败或未覆盖的关键场景保留待办。仅记录脱敏结果，不把本地运行文件加入仓库。

## 参考与维护

- [项目维护 Skill](../.agents/skills/vibe-maintainer/SKILL.md) 提供源码排查路径和按影响范围选择验证的方法。
- [Cursor pstack](https://github.com/cursor/plugins/tree/main/pstack) 提供目标复述、验证方法生成、纠错和规范精简的参考。
- [Matt Pocock Skills](https://github.com/mattpocock/skills) 提供分轮澄清、规格、功能切片、行为测试、交接、复盘和架构诊断的参考。

按里程碑独立提交。完成时记录提交号、实际验证结果和未验证范围。本文档只跟踪研发工作，不存放用户任务原文、运行数据或私有证据。
