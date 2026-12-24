# H1 · 托管 Lead 可行性验证

基线 `5ef8b6b`，Node 24.22.2，Codex CLI `0.180.0-alpha.5.1`（实验功能）。仅在临时 Git 项目中运行，使用独立的 `VIBE_STATE_ROOT`。真实调用使用已登录账户和临时线程，未连接现有桌面会话。本文仅记录结果，不保存令牌、会话 ID、对话副本或任务文件。

## H1.1 · 线程与传输

- `pnpm build:cli` 通过。用 `codex app-server generate-json-schema --experimental --out <临时目录>` 核对本机契约。原生用户问题、命令、文件和权限请求有独立的方法名。该结果仅证明协议存在。
- 通过 `codex app-server --listen stdio://` 发送 `initialize`、`initialized`、`thread/start`。离线空配置下核对返回的 cwd、临时线程、只读沙箱与按需授权策略。关闭 stdin 后子进程退出 0。
- 已登录账户实测 `turn/start` 收到中文 `item/agentMessage/delta` 和 `turn/completed`。再启动一轮，按当前 threadId 和 turnId 调用 `turn/interrupt`，收到 `interrupted`，关闭 stdin 后退出 0。
- 首轮模型遵守探针的“禁止读取项目外文件”约束，拒绝执行项目外的 CLI。虽然本轮状态为 `completed`，实际没有执行命令。面板须用 CLI 状态或回执确认业务结果。
- stdin 关闭意味着本次托管进程结束。浏览器断开时服务应保留原通道。页面重连留到 H2 验证，进程重启后恢复原线程不在首版范围。
