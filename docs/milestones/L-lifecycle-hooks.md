# L 系列 · 宿主生命周期 Hooks

[返回里程碑总览](../vibe-milestones.md) · L1～L4、L6 已实现，部分场景待验证 · L3 默认观察 · L5 不注册 · 不改变七步流程

目标是让正在使用 Vibe 的 Lead 在压缩上下文后找回任务，在准备结束本轮时识别遗漏。没有安装 Hooks 的项目继续使用现有 CLI 和 Skill。首版无需 MCP、Dashboard、后台服务或新数据库。

| 阶段 | 交付物                                | 默认行为                      |
| ---- | ------------------------------------- | ----------------------------- |
| L1   | Codex、Claude Code 事件与任务关联实验 | 仅在隔离演练中观察            |
| L2   | SessionStart 恢复摘要                 | 明确关联时注入                |
| L3   | Stop 结束检查                         | 默认诊断，Codex 可选空答纠偏  |
| L4   | PostToolUse 使用记录                  | Codex 可选，Claude 沿用原同步 |
| L5   | SubagentStop 交接提示                 | 已评估，跳过注册              |
| L6   | 真实演练、安装说明与 Skill 精简       | 未安装路径保持可用            |

每阶段独立验证、独立提交。L1 按宿主分别记录结论，一个宿主通过即可继续该宿主的 L2。L4、L5 可跳过，不能阻塞 L6。

## 尚未验证的场景

下方 L1～L3 的三个未勾选项保留为验证清单。已交付范围见[分阶段交付记录](#分阶段交付记录)。

- L1 仍需真实 fork、跨宿主接续和子任务身份隔离验证，事件回放只覆盖已知输入。
- L2 仍需真实长对话自动压缩和模型采用恢复提示的证据。
- L3 仍需在权限拒绝、中途打断及不同答复顺序下验证退出和去重。可选空答纠偏限同一轮次。

## 现有能力与边界

- [CLI 的 preAction 和 postAction](../../src/cli/main.ts) 只在命令运行时触发。宿主 Hook 从外部唤起短命令，不能经过任务写入、TODO 输出或工具同步逻辑。
- [任务创建](../../src/cli/commands/start.ts) 从显式参数或宿主环境取得 Lead ID。[任务恢复](../../src/core/orchestrator/task-recovery.ts) 已判断待办步骤、阻塞和下一步。[CLI 指引](../../src/cli/runtime.ts) 将结果映射为 Lead 动作。复用这些判断，禁止从提示词、历史对话或分支名猜测当前授权。
- [现有 Skill](../../definitions/skills/vibe/SKILL.md) 负责提问、等待和后续命令。Hooks 只提供上下文或请求宿主再判断一次。人工答复仍经[现有决策链路](R-host-decisions.md)落账，Hook 输出绝不代表批准。
- 宿主已结束、应用退出、Dashboard 后提交决定等场景仍按 [W 系列](W-host-wakeup.md)验证。Hooks 不接管会话，不模拟用户输入，不替代等待工具。可选 MCP 可共享查询，无需在 Hooks 内调用 MCP。

## 调用与代码落点

```text
宿主事件 → vibe hooks run <codex|claude> → 解析 stdin → 当前项目唯一 Lead
                                                   ↓
宿主原生响应 ← 白名单字段投影 ← 复用 resumeTask 与 Lead 判断
```

以上命令已实现。宿主通过固定命令启动可执行文件，事件由 stdin 提供 JSON。禁止把事件插入 shell 命令。stdout 只输出符合该宿主事件协议的结果，静默路径为空输出、退出码 0。错误只在显式诊断时输出脱敏原因码到 stderr。超时由宿主配置和进程内预算共同限制。

| 落点                              | 职责                                                                                                                                         |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/cli/commands/hooks.ts`       | 注册入口、输入上限、退出处理。检查 CLI 全局钩子豁免和无副作用启动路径                                                                        |
| `src/cli/hooks/{codex,claude}.ts` | 各自解析并校验事件、匹配能力、生成响应。只在适配确有差异时拆文件                                                                             |
| `src/application/queries/`        | 使用 [TaskStore](../../src/core/state/task-store.ts) 定位唯一关联，复用恢复查询及回执读取。需要时从 guideResume 提取纯映射，CLI 保留输出职责 |
| `src/core/state/host-usage.ts`    | L4 才涉及。复用现有记录与去重机制                                                                                                            |

L1～L3 不写任务、记忆或聊天记录。Codex 使用用户私有临时目录记录摘要指纹和可选的一次性轮次指纹。禁用网络、模型调用、全局项目遍历和原始会话文件读取。只接受已知事件，按字段白名单读取。摘要以中文展示，给模型的固定指引用英文。外部文字不进入 Stop 的续轮指令。

## L1 · 先验证能否可靠关联

- [x] 复用 [Playground](../../playground/README.md) 的单一 Mock 项目与隔离状态目录。仅用临时宿主配置测试，记录客户端版本、配置位置、事件字段可用性、输出是否可见、耗时及退出行为。先用无副作用探针，不改用户全局配置。
- [ ] 分别核对事件的 session_id 与当前任务 portable.leadSessionId 是否一致。覆盖显式 --lead-session、环境变量、重启、压缩、fork、子 Agent 和跨宿主恢复。ID 只能用于匹配，不能证明权限。
- [x] 由宿主可信启动目录和配置的状态根解析工作区。核对事件 cwd、规范化后的项目根和任务 targetRoot。无法验证时跳过。只在该工作区内调用 listTaskKeys 和 loadProgress，匹配唯一当前 Lead；读取后复核任务 key、runId、Lead 和项目未变。
- [x] 无记录、多个候选、身份不符、任务已终止、路径不一致、状态损坏、扫描超预算或明确为 worker 时静默。禁止选择最近任务、仅按分支选择、自动 adopt 或从全局 Dashboard 索引找任务。新会话无关联时仍由宿主显式恢复，不能偷偷改写 leadSessionId。
- [x] 记录三组数据。普通空项目、单任务、同项目多任务各测冷启动和重复运行。首轮目标为无关联 p95 ≤ 300 ms，关联查询 p95 ≤ 1 s，硬上限 2 s，超时放行。记录样本量和宿主实际超时，未达标先缩减读取范围，不加持久化缓存。

**通过条件**　同一 Lead、同一项目、同一轮任务准确命中。其他项目和 worker 零注入。无法可靠关联的宿主只提供手动 CLI 路径。没有任务的首次请求不自动初始化 Vibe。

## L2 · SessionStart 恢复摘要

- [ ] 优先验证恢复与压缩场景，按实测匹配 source。支持 SessionStart compact 的宿主只注册这一条压缩路径，避免与 PostCompact 重复注入。普通启动也必须满足 L1。
- [x] 通过只读应用入口构造与 [resume 命令](../../src/cli/commands/resume.ts) 一致的恢复判断。跳过完整记忆召回、用量列表和历史文件。出现读写竞争直接放行，由现有 Skill 恢复。
- [x] 摘要最多 600 个字符。仅含任务号、阶段、当前步骤、结构化阻塞类别、是否需提问及恢复入口。通过已校验的任务号生成恢复提示，禁止直接拼接 nextAction、工单正文、路径、用户答复或命令输出。无待处理事项的终态静默。
- [x] 以宿主支持的 additionalContext 返回。未支持时保持原 CLI 路径。不要在 Hook 中执行工作流动作。宿主在写入、派发、提问前重新读取当前状态。

示例为模拟事件输出，字段以 L1 实测为准。

```json
{
	"hookSpecificOutput": {
		"hookEventName": "SessionStart",
		"additionalContext": "PLAY-105 · 计划评审 · 待人工决定。Run vibe resume PLAY-105 --json before acting. Do not repeat a recorded decision."
	}
}
```

**通过条件**　压缩后能继续原步骤，不重复派发、审批或提交。一次压缩仅出现一条摘要。对比执行前后任务文件和 Git 状态，Hook 不写业务仓库或任务数据。无需启动 Dashboard。

## L3 · Stop 结束检查

默认不启用 block。Codex 可选开启下文的空答纠偏。先在 Playground 用事件回放记录「会放行／会提醒」及原因码。默认始终放行。只有宿主能可靠提供下表所需信号，且用户主动启用纠偏时，才可返回一次 block。观察阶段不向真实会话写入提示。

| 顺序 | 事件与任务证据                                                                       | 行为                           |
| ---- | ------------------------------------------------------------------------------------ | ------------------------------ |
| 1    | 用户要求暂停、只分析、宿主中断、worker、重复续轮、缺少防循环标志、关联不明或读取失败 | 放行                           |
| 2    | 已交付、已终止、外部依赖或权限阻塞、人工答复等待中、有效派发仍在运行                 | 放行                           |
| 3    | 需人工决定，但无法确定是否已向用户提问                                               | 放行，在下一次恢复时显示待确认 |
| 4    | 有可信的本轮执行授权，能证明存在遗漏的可执行动作或尚未提出的问题，且无上述排除项     | 最多提醒一次，要求先重读状态   |
| 5    | 其他情况                                                                             | 放行                           |

- [x] 仅凭 lead.requiresUser、缺少审批回执或最后一条消息没有问号，都不能证明未提问。禁止扫描聊天全文、推测用户意图或要求人类执行命令。没有可靠信号时保持观察模式，不引入提问登记步骤。
- [x] 仅在实测支持的宿主上使用 stop_hook_active。为 true 时始终放行。缺失、续轮后未正确置位或与其他 Hooks 叠加不能保证上限时关闭纠偏。禁止用历史消息或固定重试次数循环唤起 Agent。
- [x] 纠偏只用固定英文 reason，例如 `Recheck the current Vibe task. Respect any user pause. Do not treat this reminder as approval.` 不能拼接回复、上次命令或外部内容。Codex 会将 block 的 reason 作为续轮提示，可能消耗模型额度，不能把它当成本轮用户授权。
- [ ] 覆盖用户说“先停一下”、只做分析、已经提问但无答复、已有审批、任务版本变化、等待 worker、权限拒绝、正常完成及重复 Stop。验证人工答复和 Dashboard 决定均不被重复消费。

**通过条件**　所有放行样例零误拦截。刻意遗漏的有效样例最多一次提醒，复查时决定已变化则按新状态处理。若无法可靠区分主动停止和意外结束，交付实验限制并关闭 block，不宣称已解决自动续跑。

## L4～L6 · 按实测缺口推进

- [x] **L4 · 工具记录。** 对比 [host-usage](../../src/core/state/host-usage.ts) 和 Claude 现有同步。只对能关联相同事件 ID 的来源去重，无法去重时为该宿主选单一来源。仅记录现有契约允许的工具种类与名称，禁止保存参数、返回正文和对话。跳过自身命令，短时争锁失败即放弃采集，不影响业务。验收一次调用只计一次、无关联零记录。
- [x] **L5 · 子 Agent 交接。** 仅在宿主能向 Lead 返回事件且任务、run、派发和 worker 精确匹配时提示复查。SubagentStop 可能只影响子 Agent，未证实能通知 Lead 时跳过。不得阻塞 worker 退出、自动接受结果、取消派发或创建替代者。
- [x] **L6 · 演练与发布。** 复用同一个 Mock 仓库，分别验证无 Hooks、有 Hooks、禁用后恢复 CLI、不同宿主与 Dashboard 离线。只在证明等效后精简重复 Skill 内容。保留无 Hooks 的恢复步骤。按宿主给出可复制的局部配置和移除方式；首版不开发通用安装器，不覆盖用户已有配置，不往业务仓库提交文件。

## 验证与撤回

每次演练独立记录宿主版本、场景、实际触发次数、时延、结果、未覆盖范围。只提交脱敏结论。以下检查按改动范围选择，不能代替真实宿主实验。

```sh
pnpm typecheck
pnpm build:cli
VIBE_STATE_ROOT=$(mktemp -d) pnpm test tests/unit/{next-action,decision,workflow-sessions}.test.ts tests/integration/workflow.test.ts
```

撤回时先停用 Stop 纠偏，再移除对应宿主的 Vibe 事件配置。保留其他 Hooks 和任务数据，重新进入原会话验证 CLI 可独立运行。无需数据库迁移、删除证据或重建任务。

## 协议依据

- [Codex Hooks](https://developers.openai.com/codex/hooks/) 覆盖压缩后 SessionStart、Stop 续轮语义及防循环信号。
- [Claude Code Hooks](https://code.claude.com/docs/en/hooks) 覆盖事件输入、上下文注入、Stop 与 SubagentStop 行为。
- [Beads IDE 集成](https://github.com/gastownhall/beads/blob/main/docs/getting-started/ide-setup.md) 可参考启动时注入和避免插件重复注册的处理。

## 分阶段交付记录

### L1 · 本地探针与关联 · `9da1a22`

基线 `944e91c`。隔离 Playground 内使用 Codex CLI 0.180.0-alpha.5.1 和 Claude Code 2.1.355 的真实客户端，模型响应由本机回环端点固定返回 OK，未调用付费模型。两个客户端启动及继续原会话均触发 SessionStart 与 Stop，source 分别为 startup、resume，session_id 与各自客户端返回值一致，首次 stop_hook_active 为 false。用显式 Lead ID 分别创建 PLAY-103 和 PLAY-104。

每组新起 20 个 CLI 进程，空项目、单任务、双任务首轮分别为 133、181、180 ms，p95 为 164、218、219 ms。空项目未创建状态，重复 Lead、错目录、未知会话、worker 标识、未知事件及超限输入均未注入，任务文件内容未变。CLI 构建、定向 ESLint、普通版本命令和隔离回放退出码均为 0。未实测 fork、跨宿主接续、真实压缩及模型自主决策，不对这些场景承诺自动关联。

### L2 · 原会话恢复 · `5fda6fa`

在 L1 的两个真实客户端中临时注册编译后的命令并恢复原会话。本机模拟模型端点分别收到一次 PLAY-103 和一次 PLAY-104 的恢复指引，均未收到对方的任务。独立回放 startup、resume、compact 各返回一份摘要，fork、clear 不返回摘要，任务文件校验值不变。未用真实长对话触发客户端自动压缩，未验证模型对提示的执行效果。

`pnpm build:cli`、`pnpm typecheck`、定向 ESLint 及上列隔离回归退出码 0，4 个文件、39 项通过。复用 resumeTask 和 CLI 的 Lead 动作映射，摘要不携带原始命令、路径、用户答复、任务描述或历史问题。

### L3 · 结束检查与启用边界 · `ad6c46f`

Codex 和 Claude Code 的 Stop 事件可确认是否已经续轮，不能可靠证明本轮用户允许继续，也不能证明尚未提问。初版两个宿主都只进行诊断，不返回 block、不启动额外轮次。即使任务仍有下一步，也允许用户结束会话。实际接入两个客户端均正常结束，未重复请求模型。Codex 第二次恢复的请求中包含上一次摘要，每次恢复事件仍只新增一条。历史摘要不能代表当前状态。

在同一临时演练仓库回放 PLAY-105 待审批、PLAY-102 模拟评审派发（未运行真实 worker）、原 Lead 尚有下一步、二次 Stop、缺少防循环字段、未知会话，均无标准输出，任务文件校验值未变。未模拟用户批准，未让宿主自动续跑。构建、类型检查、定向 ESLint 和隔离回归均退出 0，包含 skill-text 的 5 个文件共 40 项通过。

最终构建再次按每组 20 个新进程回放，空项目、单任务、双任务的 p95 分别为 123、502、667 ms，包含读取恢复指引的耗时，均在首轮目标内。

### L4 · Codex 工具记录 · `b7e9557`

Codex 原先只有手动上报。现在可为原 Lead 单独开启 PostToolUse，复用现有 host-usage.json、任务写锁、名称校验和事件哈希去重。仅在唯一匹配且锁内复核当前运行通过时写入，不执行工作流命令。Claude Code 继续使用主会话增量同步，传入 claude 的 PostToolUse 不写入。

在 L1 的隔离客户端用回环模拟模型请求真实执行 pwd，按同一个 tool_use_id 重放，PLAY-103 的 Bash 计数仍为 1。隔离副本回放 Skill、MCP、worker、错会话、无效名称、自身命令及争锁，未保存参数、结果或原始事件 ID。CLI 构建、定向 ESLint、local-records 的 5 项回归及原恢复、停止回放通过。Skill、MCP 使用模拟事件，未连外部服务。超出 64 KiB、缺失调用标识或锁忙的事件会跳过，计数不作为审计凭据。

### L5 · 保留现有交接，跳过 SubagentStop 注册 · `bf08fba`

[Claude Code SubagentStop](https://code.claude.com/docs/en/hooks#subagentstop) 将续轮上下文交给子 Agent。前台 Agent 工具的 PostToolUse 可以影响父会话，但并不保证对应 Vibe 的当前派发或后台结果。[Codex SubagentStop](https://developers.openai.com/codex/hooks/#subagentstop) 的 block 也是让子任务继续。两者均未证明能将准确绑定的完成事件送回 Lead，不引入额外监听或结果推断。

隔离 PLAY-102 现有模拟评审派发中，两种宿主分别回放匹配、错误和缺失 worker ID 的 SubagentStop，共 6 次，均退出 0、无输出，任务文件不变。原 Lead 的 SessionStart 提示等待子任务，Stop 诊断为 waiting-worker，CLI 恢复仍为 WAIT_WORKER。此处验证的是不干扰交接，未运行真实子 Agent，也未实现主动推送。仍由原 Lead 接收和核对结果，只有未来能核实父会话、run、派发及 worker 身份时才重启此项。

### L6 · 仅 Lead 处理与离线演练 · `6192421`

同一 Playground、Dashboard 离线、真实 Codex 和 Claude Code 客户端、本机模拟模型。未配置、启用、移除三轮中，每个客户端的诊断回调次数分别为 0、2、0，启用时各收到 SessionStart 和 Stop。每轮同一项目的两个任务都可通过 CLI 独立恢复。配置仅用于临时宿主目录。CLI 构建、类型检查、定向 ESLint 和隔离回归均退出 0，6 个文件共 45 项通过。

两个宿主各回放三类事件与三种子任务标识，共 18 组。即使复用 Lead 的会话 ID，均无输出、未改变任务文件。子任务为事件回放，未启动真实 worker。宿主仍可能启动回调进程。若宿主将主会话标记为自定义 agent_type，Vibe 也保守跳过，仍可用 CLI。宿主若完全省略子任务标识且复用同一个会话 ID，则不能保证区分，应停用相应回调。

## 项目接入与移除

仅在受信任项目中选择所用宿主。将示例路径替换为本机可信的 Vibe 绝对路径，含空格时在命令内为路径加引号。宿主与 CLI 使用相同项目根和状态目录。按事件合并，保留已有配置，避免重复注册。配置只留本机，勿提交到业务仓库。遵循客户端的信任确认提示。

**[Codex](https://developers.openai.com/codex/hooks/) · `.codex/hooks.json`**

```json
{
	"hooks": {
		"SessionStart": [
			{ "hooks": [{ "type": "command", "command": "/absolute/path/to/vibe hooks run codex", "timeout": 2 }] }
		],
		"PostToolUse": [
			{ "hooks": [{ "type": "command", "command": "/absolute/path/to/vibe hooks run codex", "timeout": 2 }] }
		]
	}
}
```

**[Claude Code](https://code.claude.com/docs/en/hooks) · `.claude/settings.local.json`**

```json
{
	"hooks": {
		"SessionStart": [
			{ "hooks": [{ "type": "command", "command": "/absolute/path/to/vibe hooks run claude", "timeout": 2 }] }
		]
	}
}
```

默认示例不注册 Stop 或子任务事件。只需上下文恢复时也可省略 Codex 的 PostToolUse。需要诊断时可另加 Stop 事件，沿用同一宿主命令并追加 `--diagnose`，只向 stderr 返回原因码。pending-user 表示待人工决定，waiting-worker 表示等待子任务，next-action 表示仍有动作，均不代表授权。

移除时只删以上 Vibe 回调，保留其他配置。重启该项目会话后，原有 `vibe resume KEY --json` 仍可读取任务，无须迁移数据或重新初始化。

### PLAY-108 · Codex 恢复去重 · `62645dc`

同工作区、Lead 会话和运行仅在恢复摘要变化时重新注入。启动和 compact 总是注入。只在系统临时目录的用户私有子目录保留散列，不读取宿主对话。清除临时目录或写入失败时允许再次注入。Claude Code 保持每次恢复注入，避免丢失上下文。

真实 Codex 客户端连接本机模拟模型，优化前历史摘要已累积三份。首次建立指纹后两次请求均为四份，第二次恢复未继续增加。历史内容原样保留。另回放启动、恢复、压缩、fork、Claude 和 worker 事件通过。

### PLAY-108 · 可选的 Codex 空答纠偏 · `3ea6225`

仅在需要时将下列两项合并进 Codex 的 hooks 对象，替换命令路径。移除两项即可停用。无需为普通任务启用。

```json
{
	"UserPromptSubmit": [
		{
			"hooks": [
				{ "type": "command", "command": "/absolute/path/to/vibe hooks run codex --retry-empty", "timeout": 2 }
			]
		}
	],
	"Stop": [
		{
			"hooks": [
				{ "type": "command", "command": "/absolute/path/to/vibe hooks run codex --retry-empty", "timeout": 2 }
			]
		}
	]
}
```

只有原 Lead 收到完整的 `继续执行 PLAY-108`（实际使用时替换任务号），且该轮结束没有正文时才可能触发。两次事件都要有可执行动作，同一轮次、同一运行、同一会话。只保存轮次散列，在回应 Stop 前消费。待决定、等待 worker、明确阻塞、已有回复或防循环标志不符时直接放行。不会从普通“继续”、历史消息或问题推导批准。该功能仅请求宿主再检查并回复一次，可能消耗一次额外模型调用，不能唤醒已关闭的会话。

真实 Codex 客户端与本机模拟端点回放空答，第一次 Stop 返回一次固定提示，第二次 stop_hook_active 为 true，正常退出。暂停、只分析、任务不符、跨轮次、重复 Stop、正常回复、worker 和未开启场景均未续轮。PLAY-105 待审批及 PLAY-102 等待派发结果均放行。未验证真实模型自主执行、宿主权限拒绝或用户中途打断的全部事件顺序。
