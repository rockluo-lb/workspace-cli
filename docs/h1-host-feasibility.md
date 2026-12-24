# H1 · 托管 Lead 可行性验证

基线 `5ef8b6b`，Node 24.22.2，Codex CLI `0.180.0-alpha.5.1`（实验功能）。仅在临时 Git 项目中运行，使用独立的 `VIBE_STATE_ROOT`。真实调用使用已登录账户和临时线程，未连接现有桌面会话。本文仅记录结果，不保存令牌、会话 ID、对话副本或任务文件。

## H1.1 · 线程与传输

- `pnpm build:cli` 通过。用 `codex app-server generate-json-schema --experimental --out <临时目录>` 核对本机契约。原生用户问题、命令、文件和权限请求有独立的方法名。该结果仅证明协议存在。
- 通过 `codex app-server --listen stdio://` 发送 `initialize`、`initialized`、`thread/start`。离线空配置下核对返回的 cwd、临时线程、只读沙箱与按需授权策略。关闭 stdin 后子进程退出 0。
- 已登录账户实测 `turn/start` 收到中文 `item/agentMessage/delta` 和 `turn/completed`。再启动一轮，按当前 threadId 和 turnId 调用 `turn/interrupt`，收到 `interrupted`，关闭 stdin 后退出 0。
- 首轮模型遵守探针的“禁止读取项目外文件”约束，拒绝执行项目外的 CLI。虽然本轮状态为 `completed`，实际没有执行命令。面板须用 CLI 状态或回执确认业务结果。
- stdin 关闭意味着本次托管进程结束。浏览器断开时服务应保留原通道。页面重连留到 H2 验证，进程重启后恢复原线程不在首版范围。

## H1.2 · Lead 身份与角色复用

**隔离启动通过。** 将本次构建的 CLI 和定义放入临时项目，使用独立状态目录和合成工单。临时工作区写入线程通过本地脚本执行 `vibe --version`、`vibe start PJ-1 --no-context --issue -` 和 `vibe resume PJ-1 --json`。命令退出 0，读回仅一个任务，状态为 `initialized` 和待选基线。实际 cwd、目标目录、注入的状态根均匹配。未传 `--lead-session`，子命令的 `CODEX_THREAD_ID`、线程 ID 和 `progress.portable.leadSessionId` 三者一致。

**角色复用通过。** 另一个临时只读 Lead 使用原生子 Agent，仅要求回复角色和轮次。观察到以下映射，编号为实验内别名。

| 角色 | 首轮 | 续跑 | 线程 |
| --- | --- | --- | --- |
| Dev | Dev 1 | Dev 2 | 1 → 1 |
| Reviewer | Reviewer 1 | Reviewer 2 | 2 → 2 |
| Verifier | Verifier 1 | Verifier 2 | 3 → 3 |

本机的 `collabAgentToolCall` 只观察到 wait，接收者列表为空。复测从 `subAgentActivity.agentThreadId` 核对三个不同线程的 started、completed、interacted、completed，并按回复的 threadId 校对内容。消息流必须区分 Lead 与子线程，不能把任意子线程结束当成 Lead 完成。

上述两项分别验证了会话能力。未让 Worker 在业务仓库执行任务，未模拟七步验收或签发评审回执。线程 ID 可用于关联，不证明独占控制权。

## H1.3 · 问答、权限与控制权

| 实验 | 观察结果 | 产品约束 |
| --- | --- | --- |
| 原生提问 | Plan 模式及临时启用 `default_mode_request_user_input` 的默认模式均返回中文文本，未观察到 `item/tool/requestUserInput` | 原生表单尚未验证。普通对话可用，不得从文本猜测权限或批准 |
| 对话续接 | 首轮询问颜色，第二轮输入绿色，回复绿色。两轮 `thread/read` 均返回原线程 | 保留同一进程的普通问答可行。每轮完成可能仍在等用户 |
| 工具权限 | 只读线程收到 `item/commandExecution/requestApproval`，threadId、turnId 匹配。按原请求 ID 返回 decline，命令状态为 declined，标记文件不存在 | 拒绝链路可用。未授予提升权限，未验证文件授权和其他扩展能力，未知请求默认拒绝 |
| 并发控制 | 两个独立 stdio 进程在同一临时项目与同一隔离配置下均可创建线程。第二个进程读取首个临时线程返回 -32600，原进程仍可读 | 临时线程不可跨进程读取并不能阻止两条不同线程写同一任务。目录与 ID 不提供独占保证 |
| 业务批准 | 当前 CLI 核对待决 ID 和明确答复，面板仍存在直接写入入口。两者无法单靠回复文字验证人类来源 | 不能把工具授权、模型生成的同意或旧消息当成本轮业务授权 |

**结论：基础能力可行，正式控制功能暂缓。** 已证明本机托管新线程、中文消息、停止、CLI 身份映射、子线程复用和拒绝命令可行。未证明普通消息具备可靠的人类授权来源，也没有跨进程的独占控制。H1 完成实验，未通过全部放行条件。

进入正式 H2 前，先在隔离环境验证两项约束。

1. 仅允许新建托管线程。为同一项目和任务分配独立控制锁，创建任务前按项目和 key 互斥，初始化后复核 runId 与线程。第二服务或页面不得同时取得写权。等待模型或用户时不得持有任务写锁。所有面板写入口都要遵守控制权检查，无法确认既有控制者时只读。
2. 人工业务决定必须由受信任的交互入口确认并绑定当前运行、审批 ID 和一次请求。Lead 仍调用 CLI，CLI 落账前核实此答复确实来自当前人类确认。拒绝过期、重复和仅凭模型文本构造的批准。原生表单可选，工具权限独立拒绝或逐项确认。

**验证边界**　现有 decision、workflow-sessions、Dashboard 后端 tasks、next-action 四组测试共 30 项通过。未改应用代码、未连接真实工单、未进行浏览器测试，未验证真实服务重启恢复、原生表单回传、跨服务写入互斥或七步端到端交付。临时线程使用已登录模型额度，未测算账单。
