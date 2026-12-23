# Dashboard 开发索引

## 前端

从 `src/App.tsx` 进入页面。页面持有路由、筛选和跨组件状态，功能组件负责各自的交互。

| 位置 | 职责 |
| --- | --- |
| `src/api/` | 会话、请求、响应校验和查询缓存 |
| `src/overview/` | 概览筛选、任务表格、任务跳转 |
| `src/task/` | 任务详情、计划、派发记录、决策、待办 |
| `src/task/workflow/` | 流程图、进度计算和修复记录 |
| `src/task/acceptance/` | 验收矩阵、截图关联与预览、反馈 |
| `src/memory/` | 项目记忆、审核、偏好、检索、用户技能 |
| `src/shared/` | 跨页面组件、标签和公共样式 |

页面通过 `src/api/` 访问本地服务。前后端共用的类型、校验和角色定义放在仓库的 `src/contracts/`。功能专用样式与对应组件放在一起。

## 后端

以下路径相对于仓库根目录。

- `src/server/index.ts` 组装服务和静态资源，`session.ts` 管理本地会话，`events.ts` 提供事件通知。
- `src/server/routes/` 按任务读取、任务变更、项目记忆、用户技能注册路由，负责 HTTP 输入校验和响应。
- `src/application/queries/dashboard.ts` 组装任务快照，处理并发读取、重试和跨项目概览。`queries/activity.ts` 和 `queries/acceptance.ts` 从当前记录读取活动、回执及验收结果。
- `src/application/transforms/dashboard/` 负责详情、时间线、统计、记忆及脱敏展示。转换结果只用于响应，不落盘。
- `src/application/commands/` 在写锁内重新读取原始记录，核对运行 ID、版本和操作权限后处理变更。禁止从 Dashboard 展示结果恢复业务数据。记忆与技能操作复用 `src/core/memory/` 中的本地存储和版本校验。

例如排查截图缺失，先看 `queries/dashboard/artifacts.ts` 的文件清单和补充关联，再看 `task/acceptance/screenshots.ts` 的分组，最后检查 `Evidence.tsx` 的预览。

## 验证

在仓库根目录运行 `pnpm typecheck`、`pnpm build` 和 `pnpm test`。仅修改任务查询或服务路由时，可先运行 `pnpm exec vitest run tests/unit/dashboard/`。
