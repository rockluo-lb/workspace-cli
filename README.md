# Vibe Flow CLI

Jira-driven, step-based vibe coding workflow CLI. Run commands from the repository you want to change. Regular tasks use `~/.vibe/` by default.

## Repository development

Run `pnpm sandbox demo` to prepare six [Agent Playground](playground/README.md) tasks in a linked Git worktree. Exercise commits belong to this repository. Local task state and memory stay under the ignored `.vibe/playground/state/` directory.

Track delivery status and next steps in [Vibe 里程碑总览](docs/vibe-milestones.md).

See [W 系列 · 人工决策后由原宿主继续执行](docs/milestones/W-host-wakeup.md) for the host wake-up experiments and acceptance criteria.

For changes to Vibe itself, see the [研发规范与约束](AGENTS.md) and [Vibe maintenance skill](.agents/skills/vibe-maintainer/SKILL.md). The [delivery guide](definitions/skills/vibe/SKILL.md) covers running Vibe in a target project.

## Usage

Node.js `>= 24` (run `nvm use` in the repository). Build, then register `vibe` globally:

```bash
pnpm install
pnpm build
pnpm link --global
```

If the shell cannot find `vibe`, run `pnpm setup`, reopen the shell, and link again. Source changes only need another `pnpm build`. Remove the global command with `pnpm unlink --global`.

Without a global install:

```bash
pnpm dev -- skill
```

### 跨宿主交接

在同一工作区、同一用户和相同的 `VIBE_STATE_ROOT`（默认 `~/.vibe`）下，宿主通过 `vibe resume KEY --json` 接手。工作流 JSON 参数中的 `-` 表示从标准输入读取，CLI 自动保存。已有外部 JSON 可用重定向导入，例如 `vibe plan KEY --from - < existing.json`。直接传文件时仅接受 CLI 分配的绝对路径。

| 输入      | CLI 提供的位置               | 文件名                          |
| --------- | ---------------------------- | ------------------------------- |
| Jira 快照 | 未初始化时的提示             | `intake/KEY/issue.json`         |
| 计划草稿  | `planDraftPath`              | `plan-draft.json`               |
| 计划变更  | `amendmentPath`              | `amendment.json`                |
| 补充材料  | `materialPath`               | `materials.json`                |
| 角色结果  | 当前派发的 `resultDraftPath` | `attempts/ID/result-draft.json` |

每项业务事实只有一个当前来源。新任务将 Jira 需求、链接和材料保存在 `requirement.json`，步骤状态取自 `plan.json`，运行阶段、提交和决策取自 `progress.json`。用 `vibe show KEY --markdown` 即时查看计划。角色简报引用本次派发的需求和仓库上下文快照。历史计划、回执、归档和截图用于追溯，不能替代当前状态。

宿主按需使用 `vibe show KEY --json` 查看当前任务摘要。通过 `vibe show KEY --section plan --json` 读取单项，支持 `requirement`、`plan`、`progress`、`acceptance`、`todos`。使用 `--section full` 获取完整需求、计划和进度。摘要和各项查询均按需生成，无需额外同步。

读取以 `resume` 和 `show KEY --files` 返回的本地文件为准。草稿仍需校验，已接收的计划和回执由 CLI 管理。宿主可通过 `--host NAME` 或 `VIBE_HOST` 记录名称，参与写入的宿主显示在「宿主工具调用」。切换宿主不会迁移原会话，已确认停止的角色按恢复指引更换。不要使用宿主缓存目录作为交接位置。

In the target repository, the host runs `vibe skill` and `vibe resume PROJ-123`. On `TASK_NOT_INITIALIZED` it runs `vibe start PROJ-123 --issue -`. See [Vibe workflow](#vibe-workflow) for the full sequence.

### Base selection and recovery

Without `--base`, `start` registers a task and asks the host to confirm a base before any checkout. Use `vibe base KEY --base BRANCH` after the reply. A known base may be supplied at start. Use `--json` on core task commands for structured records, guidance and errors. Inspect `vibe recover KEY --json` before retrying a failed commit. Recovery is read-only.

The optional workspace configuration `verify.formatCommands` runs before step checks. For example, `["pnpm exec prettier --write {files}"]` formats changed JavaScript and TypeScript files. Git hooks remain enabled. When a hook changes the checked tree, Vibe validates the scope and reruns the step checks on the clean commit before recording it. A failed recheck preserves the commit.

## Local dashboard

After a task reaches delivery, later manual commits keep the last verified version and its acceptance counts visible in the dashboard and `vibe show`. The latest branch tip is flagged for branch review. The historical receipts cannot authorize changes or delivery of that new revision.

This panel is for human engineers only. The host and workers use workflow CLI commands for task state and decisions.

From any directory, use `vibe dashboard PROJ-123` to open the task in its recorded project. With or without a key, the overview, decisions, acceptance and activity lists include all local projects. Search by partial key, title or project. Each row links to its own workspace, even for duplicate keys.

Without a key, the dashboard uses the current project for decisions and acceptance actions. With a key, it checks local task records and verifies each project directory and workspace ID. A single match opens directly. For duplicate keys, select a project by name and ID in the browser, even if the current project matches. The selection lasts until the server stops. To select another project, restart with the task key. Cross-project detail links are read-only for decisions and acceptance actions. The Memory Palace link carries the selected task workspace into the project view.

```bash
vibe dashboard
vibe dashboard --dev
vibe dashboard PLAY-105 --dev
vibe dashboard PROJ-123
vibe dashboard --port 8788 --no-open
```

The default dashboard excludes Playground tasks and memory. Use `--dev` to add the read-only Mock task section and the Mock project memory entry. Existing `VIBE_STATE_ROOT` overrides remain isolated.

The dashboard listens on `127.0.0.1:8787` by default. It prints a private, single-use link and opens the browser unless you pass `--no-open`. The browser exchanges the link fragment for a browser session cookie with no fixed timeout. Restarting the dashboard invalidates previous cookies. If the cookie is lost, restart the server for a new link. Ctrl+C stops the server and its file watcher. Task commands work independently.

The dashboard reads workspaces under `VIBE_STATE_ROOT` or `~/.vibe`. It shows the latest run, dispatch history, pending decisions and acceptance evidence. Changes in the selected workspace trigger immediate refreshes. Other projects update on manual or periodic refresh. A 30-second refresh also checks for changed Git snapshots. A dispatch records an assignment, with no inference about worker availability. Switch to the task branch to check its receipts. Human decisions are enabled by default. Acceptance feedback and Fix requests also require terminal confirmation. The authenticated local session can manage Vibe user skills.

### Optional Lead hooks

See [project setup and removal](docs/milestones/L-lifecycle-hooks.md#项目接入与移除) for Codex and Claude Code. Only Lead uses recovery hints. Workers follow their assigned briefs. CLI workflows work without hooks or a running dashboard.

### Host tool usage

Open **任务详情 → 宿主工具调用** to inspect invocation counts grouped by Skill, MCP and other tools. Counts include failed calls. They are separate from configured or pinned skills. Vibe stores local identifiers, counts, source, hashed event IDs and a read cursor in the run’s `host-usage.json`. It does not retain tool arguments, results or conversation text in this file.

When `CLAUDE_CODE_SESSION_ID` matches the run's Lead, successful workflow writes incrementally read the local Claude Code main session for that project since registration. Set `VIBE_CLAUDE_USAGE=0` to disable this. `vibe usage KEY --claude` syncs on demand. A session shared between tasks may contain unrelated calls. Use a dedicated session per task or disable collection and report scoped batches.

With Codex PostToolUse enabled, Vibe records named Lead calls with a tool-use ID and skips duplicate IDs. Collection is best effort. Avoid manually reporting covered calls.

For intake calls before registration or hosts without a matching log, use `vibe usage KEY --event intake-1 --skill staff-migration --mcp jira.getIssue --tool Read` using only actual invocations. Repeat each flag per call. Reuse the event ID only on retries. Avoid duplicating automatically collected calls.

### Delete a local task record

工作台直接展示本机任务记录。宿主和各角色在回复和写入任务详情时直接用简体中文。原始材料、技术标识、命令、日志和历史记录保持原样。工作台不生成或保存译文。

编码会话在同一任务运行内按职责复用。计划步骤的 `dev` 默认为 `business`，基建用 `infra`，独立模块可用 `business:email`。计划前可让基建 Dev 只读调研，将组件选择和依据写入 `spec.reuse`，首次计划顶层用 `infraSession` 登记其会话。`vibe resume KEY --json` 给出创建、复用或替换建议。宿主登记每次派发后再发送消息，上下文连续时使用 `deltaPath`，否则读取完整 `jsonPath`。每步仍单独检查、回执和提交，共享工作区一次仅允许一项派发。`vibe fix KEY --todo TOKEN --message "..." --file PATH` 可按负责人回派，必要时通过 `--dev` 指定。任务详情「开发与评审」按步骤展示提交、检查和评审发现。明确记录的解决项可追溯复审轮次，缺少解决依据的历史问题标为待核实。「运行记录」保留派发明细、会话复用统计和完整时间线。

任务概览用「待确认」标记待办数。点击任务详情右侧悬浮的「待确认」打开 **TODO List** 抽屉。宽屏卡片分列设计稿缺失和实现偏差数量，可用箭头收起。空间不足时入口自动缩为胶囊，窄屏显示在右下角。点击关闭按钮、遮罩或按 Esc 收起，悬浮入口保留待确认数量。确认处理后勾选归档，展开「已完成」可查看来源、时间与说明，取消勾选可恢复当前版本。跨工作区也可整理本机清单。该操作不代替审批、评审或验收。

计划、角色回执和交付会附带待办摘要。`priority` 默认为 `important`，`advisory` 表示建议，只有明确标注 `blocking` 的未完成项会阻止 CLI 生成交付草稿。宿主按需通过 `vibe todo KEY --json` 读取本地记录，验证处理结果后执行 `vibe todo KEY --done TOKEN --note "处理结果和验证依据"`，误标时用 `vibe todo KEY --reopen TOKEN`。同一次运行中复核沿用事项 ID，预期、实际或处理方案改变时重新待确认，旧版本保留在归档。完成记录只保存在本机任务目录的 `todo-archive.json`。

In **工作台概览 → 全部任务**, select **删除** and check the project, workspace ID and ticket before choosing **删除记录**. This permanently removes the current local task directory, including its plan, logs, dispatch history and evidence. Code, Git branches, Jira, archived runs, shared memory and other projects stay intact. Deletion is unavailable during an active dispatch. If the record changes while the dialog is open, refresh and review it again.

### Memory Palace

#### 项目规范与技能

任务初始化、构建上下文及生成计划评审简报时，Vibe 自动同步当前项目的规范和技能到本地记忆宫殿。打开 **记忆宫殿 → 项目 → 规范与技能** 可查看数量、来源和最近更新时间。同步无需绑定或迁移经验库，内容未变时不会重复写入。删除的来源在下次同步时移除。同步失败时直接使用当前项目文件。

规范来源包括根目录的 `AGENTS.md`、`CLAUDE.md`、`.github/copilot-instructions.md` 和 `.cursor/rules`、`.claude/rules` 下的 Markdown 规则。技能优先遵循 `vibe.skills.json` 的显式路由。没有清单时，从项目内的 `.cursor`、`.agents`、`.claude`、`.codex`、`.github` 下发现 `skills/*/SKILL.md`，按真实路径去重，跳过项目外链接和大于 1 MiB 的技能文件。仅限手动调用的技能不加入自动参考列表。

计划与评审使用当前文件，按索引打开适用内容。项目已有明确约定且满足需求时直接采用。需求冲突、真实实现偏差和仍缺失的设计继续记录为 TODO。历史待办不会自动删除。

#### 项目与私人记忆

在 **记忆宫殿 → 项目** 切换本地项目。项目记录和检索预览使用同一工作区。只有一个任务项目时默认选中该项目。

**记忆宫殿 → 私人** 无需绑定项目。手动新增的经验和偏好先进入待审列表，确认后可供本机同一账号的项目检索。私人检索预览只读取私人库。项目经验不会自动转入私人库。

使用导入工单启动工作流时，新项目会自动启用本地经验库。已回退、目录变更、待迁移的项目保留原状态。评审问题、偏差、验收失败和已完成的轻量修复自动记录为候选。验收通过时合并决策、手写交接、修复和验证证据。候选需经批准才可用于其他任务。验证角色可在本次实际通过且有证据的验收项中填写可选的 `reusableMethod`，包含标题、适用场景、验证步骤和对照依据。方法进入项目「验证」知识待审区，批准后仅供同项目其他任务的验证角色参考。复用验收项不会重复提取。记忆不可用时研发流程可继续。历史任务满足交付检查后可在对应项目运行 `vibe learn KEY --no-retro` 补录，保留原复盘报告。

Opening **记忆宫殿 → 私人 → 规范与技能** initializes an empty private directory at `<state-root>/memory-palace/users/<user-id>/skills` without binding a project. Projects under the same account and state root share this directory. Use **新建 Skill** to save Markdown as `<name>/SKILL.md`. Use **查看 / 编辑** to update or delete it. Deleting removes the managed file and preserves unrelated files. Click **复制引用参数** and append the copied `--skill` argument to a new `vibe start PROJ-123` command. Skills are opt-in. Existing run snapshots keep their original content.

Use **导入目录** with an absolute path or `~/` path such as `~/.codex/skills`. Vibe links each Skill separately under `skills/.imports/`, scanning a single root `SKILL.md` or immediate non-hidden child directories on import. **刷新列表** reads only the saved links. **解除链接** removes one Skill, while **解除目录** removes the entire group. Only **手动同步** reconciles the group with the source, restoring previously unlinked Skills and removing missing ones. Use it once to convert older directory links. Content edits remain visible through existing symlinks. Vibe never edits the source files or their permissions.

1. Run `vibe memory status` or `vibe memory migrate` for a read-only preview. Check the local directory and workspace. Each command below needs the latest `revision` from the preview or the preceding result's `view`.
2. Run `vibe memory bind --revision <digest>` to confirm this directory. The project identifier is derived solely from its real local path. Separate directories have separate project libraries, even when their contents match. Moving the directory requires a new binding. Memory commands work without Git. Task directories and receipts stay workspace-specific.
3. Run `vibe memory migrate --revision <digest>` to back up `lessons.json` and import this workspace. Global, unscoped, malformed and unrelated entries stay in the original file. Review counts, statuses and samples before switching. Repeat the import if the source changes.
4. Run `vibe memory enable --revision <digest>` to use SQLite for listing, learning and review. New briefs in enabled directories use scoped retrieval. Unscoped and global legacy records remain excluded.
5. Run `vibe memory rollback --revision <digest>` to export the project records and audit delta before returning to legacy storage. The output path is printed. SQLite files are retained. Rollback does not copy new records into the global file.

For task progress, use `vibe show KEY --section plan --json` or `vibe resume KEY --json`. The task store derives completed steps from `progress.json` commits. A verified delivery on a different branch remains visible, with live actions subject to the current checkout.

The project database stores a replaceable mirror of local guidance. On first open the v2 migration imports the previous guidance JSON and indexes task, file and dependency associations. Role recall looks up candidate IDs before loading evidence and returns up to three relevant guidance paths. Current project files govern execution. Pending lessons require review and remain excluded from recall.

Use a private local state root outside the working directory (default `~/.vibe`). The local identity, per-user database, project databases and backups live under `<state-root>/memory-palace`. The CLI probes SQLite on demand. Without FTS5, exact lookups remain available. If SQLite is missing or a database is busy or unreadable, resolve the error before writing to that library. No automatic fallback writes occur.

### Local preferences and decisions (M2)

Open **记忆宫殿 → 项目 → 偏好裁决** to compare proposals, roles, earlier versions and sources. Select a scope and confirm in the panel. Use 当前偏好 to undo the current version. To propose a preference independently of a task, use a stable topic and a distinct source identifier for each observation.

```bash
vibe memory propose --topic tests.policy --value 'Add unit tests on request' --source manual-1 --role coding
vibe memory preferences --topic tests.policy
vibe memory resolve --choice user --revision <pending-revision>
vibe memory undo --revision <current-undo-digest>
```

- `ACCEPT` creates a pending proposal. `MERGE` adds evidence without rewriting the approved value. `DEFER` flags a different value for the same topic and overlapping role. `DROP` discards duplicates, rejected suggestions and detected unsafe content. Keep secrets out of CLI arguments and shell history.
- `user` updates the local account default. `project` changes only this directory. `keep` rejects the proposal. `defer` leaves it pending and refreshes the revision. With `--task PROJ-123`, `once` records only the current task choice. Task approvals, hard rules and dispatched briefs remain unchanged.
- Use `vibe memory preferences` to inspect current and historical versions. Undo appends a version restoring the previous value or archives a first version. Rolling back M1 disables preference management for that directory. Other directories retain their settings.

### Role retrieval (M3)

Use **记忆宫殿 → 项目或私人 → 检索预览** or run a local query. Preview does not select a task or apply a one-time task choice.

```bash
vibe memory recall --role coding --profile quick --query '订单筛选 OrderList' --files src/OrderList.tsx
```

The supported roles are `lead`, `coding`, `plan-review`, `branch-review` and `verify`. The CLI reads local Lead memory directly during context collection and `vibe resume KEY`. Resume includes current plan paths in the query. Historical references remain separate from shared context. Use `vibe show KEY --files` to locate the underlying task records. Coding uses the selected step. Vibe briefs retain the selected version, evidence digest, reason and policy in hashed sources. Reusing an attempt checks those sources. Compatibility Markdown includes its own selection and budget summary. Historical material cannot authorize execution or satisfy current verification.

Confirmed task choices take precedence over directory exceptions and personal defaults. Conflicting preferences remain excluded while a decision is pending. Current task decisions and mandatory rules retain priority. The selector uses paths, topic terms, identifiers, Chinese character pairs and optional FTS5 matching. It skips whole entries when the estimated budget is exhausted.

| Profile  | Entries | Estimated tokens |
| -------- | ------: | ---------------: |
| quick    |       3 |              500 |
| standard |       5 |             1500 |
| complex  |       8 |             3000 |

Set `VIBE_MEMORY_MAX_ITEMS` or `VIBE_MEMORY_MAX_TOKENS` to lower either cap. Set `VIBE_MEMORY_RETRIEVAL=0` to use the earlier JSON selector with active-library review checks. Previously dispatched snapshots remain unchanged.

### Learning and recovery (M4)

In an enabled directory, `vibe learn KEY` counts distinct tasks after the existing verification gates pass. Two tasks with the same finding produce a single correction for review. Two independently verified fixes can suggest a separate Skill, test or CLI improvement. Each fix requires a resolved finding in a later passing review and evidence for each linked acceptance criterion in the current passing verification. No business files are modified.

在 **记忆宫殿 → 项目 → 知识沉淀** 审核项目知识。原始记录保留问题、交接、历史决定及「纠正与复核」。宿主用 `vibe memory learning --evidence KEY` 读取尚未关联的来源，结合项目规范和相似业务提炼中文候选，按[复盘指引](definitions/skills/vibe/references/recovery.md)通过标准输入提交给 `vibe memory distill`。加 `--dry-run` 可预演。命令校验来源并匹配归一化文本，语义重叠由宿主判断。

- **来源任务** 支持多选，匹配任一来源的记录只显示一次。从任务详情进入记忆宫殿时会带入当前任务。清空选择可查看整个项目。
- **原始记录** 仅供追溯，不能直接批准。点击「复制提炼请求」后交给项目宿主处理。新候选需说明适用场景、执行规则、适用边界、验证方法和项目依据。
- **批准复用** 将知识用于本项目后续相关任务。验证类知识只提供给验证角色。
- **编辑后批准** 只更新本地记忆。规则或场景改变产生新标识时，原候选保留在「已忽略」。后续写回项目文档需由宿主重新核对全文。
- **覆盖原规则 / 追加规则** 由宿主在学习时指定一行唯一原文和拟写入的完整行。核对差异并确认后，覆盖只替换该行，追加只在其后插入一行。文件变化后停止写入。原文不唯一、缺少定位信息或需调整多处时使用宿主重写。
- **交给宿主重写** 复制提示词到项目宿主会话。宿主用 `vibe memory rewrite` 读取完整文档、核对项目约定并整合已有段落，再通过标准输入提交完整新稿及规则所在行。CLI 校验原文版本和唯一片段后更新本地关联。复制提示词不会批准知识或写文件。业务文档可按项目模板新建，已有规则可重新整合。
- 已写入的章节按文件核对，内容变化或文件不可见时暂停复用。**忽略** 保留历史并排除召回。

The panel checks the selected workspace and revision on each write. CLI users can inspect history with `vibe memory learning` and run the following actions with the latest item revision.

```bash
vibe memory revise --action accept --revision <digest>
vibe memory revise --action undo --revision <digest>
vibe memory revise --action counterexample --source PROJ-123:AC2 --revision <digest>
vibe memory revise --action track-file --source src/OrderList.tsx --revision <digest>
vibe memory revise --action track-dependency --source react --revision <digest>
vibe memory learning --check
vibe memory revise --action restore --revision <digest>
```

Use `reject` to decline a suggestion. Accepting a suggestion does not approve its underlying lesson. Counterexamples are explicit user reports with a reference, not automatically verified task receipts. Files observed in findings are provenance only. Explicit track-file references remain required. Dependency tracking compares the declared version in the directory's package.json. Learning, brief selection and `--check` persist environment failures. Fix the missing file or version mismatch before explicitly restoring the record. Rollback exports learning history alongside project records.

### Human decisions in the dashboard

Run `vibe dashboard` or `vibe dashboard PROJ-123`. The selected project accepts human decisions by default. In **人工决策**, review the scope, select an option and submit. Approval uses the selected answer. When changes are available, a custom reply records a change request and never grants approval. Combined approval covers both requirements and architecture in one write. No terminal prompt is required for these decisions. Tasks with unresolved questions or active dispatches have no web action.

The server rechecks the session, run, plan revision, decision digest and worker state under a lock shared with the CLI. A stale request returns HTTP 409 and refreshes the task. A repeated request ID with the same payload cannot create another decision. The server records the local OS user and reason. Human confirmation leaves the existing review gates in place.

The original agent can run `vibe decision KEY --wait APPROVAL_ID --json` alongside its question. With no ID the command observes the currently pending decision. It holds no write lock. The default timeout is 120 seconds (`--timeout 1` through `--timeout 3600`). Interrupting the command leaves the task untouched. Recheck `vibe resume KEY --json` after approval, requested changes, interruption or a version change. A timeout leaves the question open. A finished host turn receives the update on its next resume.

Change requests are available before any step is committed, when the workflow can regenerate a plan. The request remains unresolved until the lead submits a changed plan with `vibe plan KEY --from -`. Review the new decision digest. If a pending decision deferred diagnostics, run `vibe review KEY` after confirmation.

Preview retained Markdown, text, PNG, JPEG and WebP files up to 8 MiB under the task's `reports/`, `screenshots/` and `evidence/` directories. Accepted attempts can also provide reports and images. External evidence references are displayed as text. The local PR draft and optional human review suggestions appear at delivery.

For UI development, run `pnpm build`, then `pnpm dev dashboard --no-open` and `pnpm dev:dashboard` in separate terminals. Open the printed link with the port changed from `8787` to `5173` before using the link elsewhere. Production installs serve the built UI directly from `dist/dashboard`.

### Acceptance feedback and repairs

Run `vibe dashboard PROJ-123` with both input and output connected to an interactive terminal. After submitting in the browser, check the terminal details and type the exact phrase shown (`FEEDBACK` or `FIX`, task key and eight-character digest prefix) within 90 seconds. Press Enter with an empty answer to cancel. Without an interactive terminal these two actions are disabled. Human decisions remain available.

1. Open **验收与交付** and choose **提交验收反馈** for a criterion with current branch review or verification evidence. Confirm the feedback in the terminal. Feedback records the run, criterion, source attempt, author and observation. It leaves the delivery verdict unchanged.
2. To schedule a repair, choose **追加 Fix** on the feedback. Select explicit files from committed steps mapped to that criterion and confirm the file list in the terminal. The dashboard never accepts arbitrary file paths or verification commands. An outstanding decision, active dispatch, open step or stale snapshot prevents the write.
3. 样式和小 Bug 默认登记为独立轻量修复。仅在确认该验收项未通过时勾选「已确认此验收项不通过」。当前回执中对应的失败项会自动进入标准修复流程。任务详情中的轻量修复记录可展开查看文件、检查和提交。

## Human decisions and delivery

Use `vibe decision KEY` to inspect a pending requirement or architecture decision. Blocking questions suspend the previous plan. Resolve them in an explicit spec and resubmit with `vibe plan KEY --from -`. Requirement decisions also cover user-sourced answers, requirement revisions, missing criteria and sensitive task signals. Complex work, shared interfaces, cross-repo work and permission changes can require architecture confirmation. In the seven-stage workflow, local uncertainty scores are advisory. Only the independent reviewer can pass plan review.

- Lead asks the user in chat about the current scope, risks and recommendation. On explicit approval, Lead runs `vibe decision KEY --approve APPROVAL_ID --reply "EXACT USER ANSWER"` with the short `approvalId` from the question and follows the returned next action. Ask separately for each new decision. On changes, revise and resubmit. On refusal, stop. The user never needs to run a command.
- Vibe trusts the host to interpret and relay consent. The CLI checks the digest and stores the reply with the local account. It cannot authenticate the chat participant. Manual terminal confirmation via `--confirm` remains optional.
  To request changes, leave the request pending and revise the plan. Run `vibe resume KEY` after each confirmation. Decisions are bound to their task inputs. A changed verification command invalidates technical checks without restarting architecture approval. Human confirmation never substitutes for independent review.

At delivery, `vibe pr KEY` includes optional human code review suggestions. No human code review receipt is required. For a defect, use `vibe fix KEY --message "<issue>" --file <path>` with applicable `--acceptance <id>` flags, then repeat review and verification once at delivery and regenerate the draft. Use `extend` for new scope. Publishing still requires separate authorization.

## Productivity records

Each task can carry the data the engineering AI framework asks for: the engineer's with-AI and without-AI estimates (`vibe estimate`, original kept, revisions recorded with a reason), actual human hours and variance reasons (`vibe close`, `na` when unknown), and a JSON/CSV record (`vibe report`, or `vibe report --all` for the workspace). vibe adds what it already knows: phase timing from status changes, agent execution time kept apart from human hours, and rework counts. Estimated savings are labelled as expectations; records with partial or missing data are excluded from saving rates. Run `vibe --help` for options.

## Workflow definitions

[Dual Loop](definitions/workflows/dual-loop/WORKFLOW.md) describes the planning and branch review loops. The [Delivery team](definitions/teams/delivery/roles.contract.md) defines who does the work. The packaged [skills](definitions/skills) provide instructions for those roles. Run `vibe skill` to print the [Vibe lead guide](definitions/skills/vibe/SKILL.md). Open the guide’s references for individual commands, configuration and recovery.

Each successful start uses a fresh task directory. The previous directory is moved to `runs/<jiraKey>/<uuid>/` under workspace state. Resume and replan keep the current run. Aborting keeps the Git branch, so rename it before reusing the same branch name.

Each new run retains the selected workflow, team, and skill texts and hashes under `history/<runId>/` in its task directory. Briefs include the skills for the assigned role and step. The design-coverage skill is for review, and the final-verification skill is for verify. The definitions describe role instructions and skill assignment. The TypeScript workflow still enforces transitions, authorization, and evidence checks.

New tasks list [Requirement analysis](definitions/skills/requirement-analysis/SKILL.md) under Planning Skills by default. Only Lead receives the entry and its four retained references. Lead opens the relevant bugfix, feature, migration or refactor guidance on demand and records the result in the existing task spec.

The [role cards](definitions/teams/delivery/roles.contract.md#role-cards) are part of the retained team contract. For frontend tasks, select any applicable specialty guidance:

- [Frontend design system](definitions/skills/frontend-design-system/SKILL.md) covers shared component APIs, tokens, and state ownership.
- [Accessibility](definitions/skills/accessibility/SKILL.md) covers semantics, keyboard interaction, focus, and state feedback.
- [UI test strategy](definitions/skills/ui-test-strategy/SKILL.md) maps interaction states to checks and acceptance evidence.

Append `--skill /absolute/path/to/definitions/skills/frontend-design-system/SKILL.md` to `vibe start` to share that file across the task. Repeat `--skill` for additional files. Use `--verify-skill` for a file needed exclusively in final verification. A project skill profile can assign repository-local skill files to specific roles in any run.

Use the optional [Software architecture skill](definitions/skills/software-architecture/SKILL.md) for changes to shared contracts, software boundaries, or migration paths. Enable it explicitly at start:

```bash
vibe start PROJ-123 --issue - --lead-session lead-session-id \
  --enable-skill software-architecture
```

The start output identifies the retained skill for lead to read before drafting the plan. Branch review briefs and plan review briefs include the same snapshot and its optional React reference. Coding and final verification continue with their assigned briefs. The skill is off by default, and the flag can be repeated to select additional packaged options when available.

### Project skills

Add an optional `vibe.skills.json` at the target repository root to give specific roles project instructions and the files those instructions reference. For example, assign browser acceptance instructions and assets to final verification:

```json
{
	"skills": [
		{
			"path": "skills/browser-acceptance/SKILL.md",
			"roles": ["verify"],
			"references": ["references/checklist.md", "assets/expected-page.png"]
		}
	]
}
```

Use `lead`, `coding`, `plan-review`, `branch-review`, or `verify` for roles. The skill path is relative to the repository root. Each optional reference is relative to the skill's directory and must stay in the target repository, including after symlink resolution. Declare only the individual files the skill needs. The CLI reads the profile when starting a run, retains exact file bytes and hashes, and preserves relative links between each skill and its declared files. Matching briefs list the archived paths. Changes to the profile or its files take effect on the next run.

Keep a project skill in one entry with all its applicable roles. If a file is selected by the profile, leave it out of `--skill` and `--verify-skill`. Configuring browser skills for `verify` keeps those instructions in the final verification brief.

## Vibe workflow

[The Delivery team contract](definitions/teams/delivery/roles.contract.md) defines the versioned four-role contract and the host dispatch protocol. It binds to no agent product and needs no runtime setting: any host that can create a clean-context worker, report its ID, message it, wait for it and stop it can run it. Dispatch is host-mediated: `vibe dispatch` registers a worker the host created; it does not launch an agent process.

Lead reads the full AI workflow guide with `vibe skill`, independent of the local project or personal skill library. Run `vibe resume KEY` in the target project first. On `TASK_NOT_INITIALIZED`, verify the project and state root and initialize with the retrieved issue. A duplicate CLI start leaves the active run intact. Use `--restart` only when the user explicitly requests a new run. Never restart on a read or context error.

Pipe the corresponding JSON into each command that uses `-` below. Start with the retrieved Jira snapshot. The CLI reads `CODEX_THREAD_ID`, `CODEX_SESSION_ID` or `CLAUDE_CODE_SESSION_ID`. If none is available, pass `--lead-session ID` with the actual host session.

```bash
vibe start PROJ-123 --issue - --base main
vibe plan PROJ-123 --from -
# Resolve pending decisions in chat. Register the waiting independent reviewer.
vibe dispatch PROJ-123 --role plan-review --session "$REVIEWER_ID"
vibe result PROJ-123 --from -
# After approval, register the waiting coding worker.
vibe dispatch PROJ-123 --role coding --step 1 --session "$WORKER_ID"
# Send the registered brief to the worker. After editing, the worker runs
vibe code PROJ-123 --step 1 --handoff "Describe the change and remaining work"
# Lead accepts the worker's result and commits the checked step.
vibe finish PROJ-123 --from -
# After all steps, collect reports from the reviewer and a separate verifier.
vibe dispatch PROJ-123 --role branch-review --session "$REVIEWER_ID"
vibe result PROJ-123 --from -
vibe dispatch PROJ-123 --role verify --session "$VERIFY_ID"
# The verify worker runs vibe verify PROJ-123 before returning its result.
vibe result PROJ-123 --from -
vibe pr PROJ-123
```

Vibe starts collect context and print acceptance IDs. Plans run local diagnostics unless a human decision is pending. Follow the returned `lead.state`, `lead.action` and `lead.worker` in JSON mode. `finish` accepts and commits a passing coding result. If the commit fails after acceptance, inspect `vibe recover KEY --json` and retry only the pending `vibe commit KEY --step N`. After a stopped Dev, inspect the preserved changes before using the suggested `--takeover` dispatch. Use `vibe skill --stage recovery` for details. Use `vibe resume KEY` after interruptions. For an existing host script, the [command reference](definitions/skills/vibe/references/command-reference.md#intake-and-decisions) lists the separate commands and opt-outs.

The import format is validated by `src/core/portable/issue-import.ts`:

```json
{
	"version": "1.0.0",
	"source": {
		"provider": "atlassian-mcp",
		"url": "https://YOUR-SITE.atlassian.net/browse/PROJ-123",
		"fetchedAt": "2026-11-30T00:00:00Z"
	},
	"issue": {
		"key": "PROJ-123",
		"summary": "Replace with the retrieved issue summary",
		"description": "Full retrieved description",
		"acceptanceCriteria": ["Actual acceptance criterion"],
		"labels": [],
		"links": []
	},
	"materials": []
}
```

This example describes the shape only; do not use it as real task input. Include retrieved comments and external context in `materials` as `{ "reference": "original URL or comment ID", "content": "retrieved text" }`. Figma and Confluence links need matching material references. The host is responsible for retrieving authentic input; the CLI validates its shape and provenance declarations, not the remote server's authenticity.

Vibe tasks require agent-authored plans, emit JSON and Markdown briefs for lead/plan-review/coding/branch-review/verify, and retain attempt sources and hashes outside the business repository. Coding results must match the command and exit code of the CLI's own checks before commit; workers do not echo command output. Branch review and verify results bind to the current plan, Git HEAD and worktree; repairs invalidate old results, and incremental review requires an eligible prior snapshot. Verification includes existing `lint`, `typecheck` and `test` scripts even when omitted from task commands; unit tests run only the test files added or modified on the branch. Configure non-mutating checks for the read-only verify role.

Material retrieved after start, such as a design delivered mid-task, is added with `vibe context KEY --add-material -`.

Keep per-step checks lightweight, such as lint on changed files or targeted type checking. When browser or visual acceptance applies, run it in final verification after branch review. For authorized local and test UI checks, the verifier brief supplies a Chrome launch command with `--disable-web-security` and a dedicated `--user-data-dir` per project under the local Vibe state directory. This disables same-origin protection. Keep normal security for production and cross-origin tests. Prefer a connected [Tencent BrowserSkill](https://github.com/Tencent/BrowserSkill) profile in that isolated instance via `bsk browsers --json`. Keep the task in the selected browser session and stop only that session. Use another authorized driver in the same isolated Chrome if BrowserSkill is unavailable. Retain screenshots when needed and record checks that were blocked.

`vibe resume` reports the next missing gate. Stop a lost native worker before `vibe dispatch-cancel KEY --stopped`. No automatic cleanup removes unfinished code.

Validation uses the existing suite plus a lifecycle integration case. Live Jira and native sub-agent acceptance remains pending until a real task and target repository are supplied.

After committed steps, start a small repair with `vibe fix KEY --message TEXT --file PATH`. Lead or the existing Dev edits the specified tracked files. Self-review and run `vibe fix KEY --finish FIX-001 --note "CHINESE EVIDENCE"` with the returned ID. Each local repair has its own commit and leaves the plan unchanged. Review and verify once at delivery. Use `--acceptance ID` for traceability and `--failed-acceptance ID` for a confirmed failure requiring a standard repair step. Use `vibe extend` for new scope.

### Acceptance trace

Read the context printed by `vibe start` or refresh it with `vibe context KEY` to get stable acceptance IDs for the imported Jira criteria. In the plan JSON, set `acceptanceIds` on the steps that own each criterion. A criterion may span multiple steps. Foundation steps may have no IDs. For a repair, use `vibe fix KEY --acceptance <id>` alongside the step's message and file scope.

The reviewer records criterion coverage and the verify worker records the final result and evidence for each criterion. A passing result needs evidence for every criterion. Branch findings also record the trigger, impact, and evidence. The task directory retains each round's trace and the PR draft includes the current verification summary. See the [acceptance and evidence contract](definitions/teams/delivery/roles.contract.md#acceptance-and-evidence).

#### Requirement revisions and shared interface changes

A plan can link changed requirements and shared interface impacts to acceptance IDs and their owning steps. Run `vibe plan KEY --amend --from -` to append those records and any follow-up steps to an existing plan. The original Jira criteria and recorded commits stay traceable. Reviewers and verify see the active decision beside each linked criterion. The amendment reopens plan review and requires a new branch review and verification. See the [trace record fields](definitions/teams/delivery/roles.contract.md#requirement-revisions-and-shared-interface-impacts).

## One ticket in several repositories

Start each repository with the same group, cutting from the base the user named:

```bash
vibe start PROJ-123 --issue - --base origin/feat/PROJ-100 --group PROJ-123
```

`--base` is checked on the remote and lists similar branches when it is missing. Already started tasks join with `vibe group PROJ-123 --join PROJ-123`. A group shares the user's decisions between the repositories' plans, keeps a single estimate for the ticket, sums each repository's actual hours, and reports the ticket once. Group state lives under `groups/<id>/` in the vibe state directory.

## Task specification

Include a spec in the JSON passed to `vibe plan KEY --from -`. Without one, replanning keeps the last spec or starts with the issue summary and acceptance criteria. Provide the complete replacement spec when changing scope. Decisions, assumptions and acceptance IDs stay on the plan.

```json
{
	"spec": {
		"objective": "Restore the last saved values on Cancel",
		"currentBehavior": ["Cancel restores the original values"],
		"expectedBehavior": ["Cancel restores the most recent successful save"],
		"outOfScope": ["Create flow"],
		"openQuestions": [{ "question": "Update help text too?", "severity": "advisory" }]
	},
	"steps": [{ "title": "Restore saved values", "expectedFiles": ["src/form.ts"] }]
}
```

A blocking question rejects the draft before saving. Resolve it, record the answer in decisions and resubmit. Include the acceptanceIds from context in steps as usual.

## Behavioral acceptance

Vibe context provides criterion IDs. To require specific evidence, set `spec.verificationMethods` to a map such as `{"AC-…":["browser","integration"]}` covering every criterion and assign each ID to at least one step. Each list contains alternatives. Choose from static, unit, integration, browser, api, network, visual and manual. A passed verify outcome needs at least one matching evidence entry such as `{"kind":"browser","reference":"trace.zip","observation":"Save closed the drawer"}`. Report blocked checks with a reason. Vibe validates the kind and outcome against the reviewed revision. The verifier remains responsible for observing the behavior and retaining real artifacts. Existing plans without a policy keep their previous checks.

Bare test runners and runners with only an unqualified `--changed` target changed tests using the step or branch diff, including committed test files. Empty check sets fail step, tweak and final verification. Explicit Vitest/Jest no-tests messages also fail the check even when the runner exits successfully. Explicit test paths and related commands such as `pnpm exec vitest related --run {files}` are preserved, including when only application source changed.

## Delivery profiles

Start classifies Jira text, labels and design links once. Narrow copy edits default to quick, shared contracts, migrations and permissions to complex, and other tasks to standard. Review the reason and signals in start output and context. Override with `vibe start KEY --issue - --profile standard` or add repeatable `--signal` values from `vibe start --help`. The profile guides planning and briefs for the run. It never removes review or verification requirements.

### Conditional project skills

Add an optional `when` to each entry in `vibe.skills.json`. All specified conditions must match. A false flag requires that signal to be absent. Omit `when` for unconditional selection.

```json
{
	"skills": [
		{ "path": "skills/browser/SKILL.md", "roles": ["verify"], "when": { "uiChange": true } },
		{
			"path": "skills/contracts/SKILL.md",
			"roles": ["lead", "branch-review"],
			"when": { "profile": "complex", "sharedComponent": true }
		}
	]
}
```

Supported flags are uiChange, sharedComponent, apiContractChange, crossRepository, dataMutation and permissionChange. Vibe retains the classification, profile file and matched bundles in run history at start. Skill files must exist even when excluded. Only assigned roles receive their matched files and attachments. Explicitly enabled packaged skills remain independent of these filters. To change the selection, start a new run.

## Retrospectives and corrections

Run `vibe retro KEY` on any planned task, including blocked work. It writes a local `reports/retro.md` with step counts, verification failures, recorded reviews and blockers. After delivery checks pass, `vibe learn KEY` refreshes this report and saves decisions, authored handoffs and review findings as workspace-scoped candidates. Use `--no-retro` to preserve the existing report. Existing global lessons remain global.

Retro compares current findings with learned findings from the same workspace. A matching problem on two distinct Jira keys produces a correction proposal with sources. Matching ignores case and whitespace. Multiple rounds on one ticket count once for recurrence. Rejected findings stay excluded. Only approved lessons enter briefs. Retro never approves lessons or edits the repository.

### Review validity

Vibe snapshots bind the plan (excluding step status), issue materials, applicable project rules and retained skill selection. After a material change, refresh the brief and repeat branch review over the whole task before verifying again.

## Test coverage

Run the suites separately with Node 24. Each command writes an HTML report and `coverage-summary.json` under its own ignored directory.

```bash
VIBE_STATE_ROOT=$(mktemp -d) pnpm test:coverage tests/unit --coverage.reportsDirectory=coverage/unit
VIBE_STATE_ROOT=$(mktemp -d) pnpm test:coverage --coverage.reportsDirectory=coverage/all
```

Open `coverage/unit/index.html` for unit tests or `coverage/all/index.html` for the full suite. Both measure all TypeScript and TSX sources in `src`, including files never imported by a test. Coverage includes Dashboard server and query logic. The React frontend in `dashboard/src` and declaration files are excluded. Review uncovered branches alongside line coverage, especially for approval and recovery paths.
