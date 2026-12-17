# Vibe Flow CLI

Jira-driven, step-based vibe coding workflow CLI. Run commands from the repository you want to change. All task state lives outside the repository, under `~/.vibe/`, which the host agent creates and manages; contributing to this project only ever commits source.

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
pnpm dev -- start PROJ-123
```

In the target repository:

```bash
vibe start PROJ-123
vibe context PROJ-123
vibe plan PROJ-123
vibe review PROJ-123
vibe code PROJ-123 --step 1
vibe commit PROJ-123 --step 1
vibe verify PROJ-123
vibe pr PROJ-123
```

Other commands: `skill`, `adopt`, `show`, `brief`, `handoff`, `scope`, `code-review`, `done`, `fix`, `extend`, `tweak`, `sync`, `group`, `estimate`, `close`, `report`, `learn`, `memory`, `resume`, `abort`, `clean`.

## Local dashboard

This panel is for human engineers only. The host and workers use workflow CLI commands for task state and decisions.

From any directory, use `vibe dashboard PROJ-123` to open the task in its recorded project. With or without a key, the overview, decisions, acceptance and activity lists include all local projects. Search by partial key, title or project. Each row links to its own workspace, even for duplicate keys.

Discovery uses current task records under the same local state root. The project must still exist and match the recorded workspace ID. When multiple projects have the same key, the current project takes priority. Otherwise select one of the printed IDs with `vibe dashboard PROJ-123 --workspace <id>`. To enable approvals, launch the selected project with `--allow-approvals` in an interactive terminal. Cross-project links never enable task writes or switch the memory library.

```bash
vibe dashboard
vibe dashboard PROJ-123
vibe dashboard --port 8788 --no-open
```

The dashboard listens on `127.0.0.1:8787` by default. It prints a private, single-use link and opens the browser unless you pass `--no-open`. The browser exchanges the link fragment for a one-hour session. To renew it, restart the dashboard. Ctrl+C stops the server and its file watcher. Task commands work independently.

The dashboard reads workspaces under `VIBE_STATE_ROOT` or `~/.vibe`. It shows the latest run, dispatch history, pending decisions and acceptance evidence. Changes in the selected workspace trigger immediate refreshes. Other projects update on manual or periodic refresh. A 30-second refresh also checks for changed Git snapshots. A dispatch records an assignment, with no inference about worker availability. Switch to the task branch to check its receipts. Task data is read-only by default. The authenticated local session can manage Vibe user skills.

### Memory Palace (M1)

Open **记忆宫殿** at `/memory` in the authenticated dashboard. It shows the workspace, project fingerprint, migration counts and a sample of up to eight project records after binding. Refresh after each change. Project binding, migration and preference decisions still use CLI commands in the current local directory.

Opening **记忆宫殿 → 用户记忆目录 · Skills** initializes an empty private directory at `<state-root>/memory-palace/users/<user-id>/skills` without binding a project or enabling SQLite. Projects under the same account and state root share this directory. Use **新建 Skill** to save Markdown as `<name>/SKILL.md`. Use **查看 / 编辑** to update or delete it. Deleting removes the managed file and preserves unrelated files. Click **复制引用参数** and append the copied `--skill` argument to a new `vibe start PROJ-123 --strict` command. Skills are opt-in. Existing run snapshots keep their original content.

Use **导入目录** with an absolute path or `~/` path such as `~/.codex/skills`. Vibe links each Skill separately under `skills/.imports/`, scanning a single root `SKILL.md` or immediate non-hidden child directories on import. **刷新列表** reads only the saved links. **解除链接** removes one Skill, while **解除目录** removes the entire group. Only **手动同步** reconciles the group with the source, restoring previously unlinked Skills and removing missing ones. Use it once to convert older directory links. Content edits remain visible through existing symlinks. Vibe never edits the source files or their permissions.

1. Run `vibe memory status` or `vibe memory migrate` for a read-only preview. Check the local directory and workspace. Each command below needs the latest `revision` from the preview or the preceding result's `view`.
2. Run `vibe memory bind --revision <digest>` to confirm this directory. The project identifier is derived solely from its real local path. Separate directories have separate project libraries, even when their contents match. Moving the directory requires a new binding. Memory commands work without Git. Task directories and receipts stay workspace-specific.
3. Run `vibe memory migrate --revision <digest>` to back up `lessons.json` and import this workspace. Global, unscoped, malformed and unrelated entries stay in the original file. Review counts, statuses and samples before switching. Repeat the import if the source changes.
4. Run `vibe memory enable --revision <digest>` to use SQLite for listing, learning and review. New briefs in enabled directories use scoped retrieval. Unscoped and global legacy records remain excluded.
5. Run `vibe memory rollback --revision <digest>` to export the project records and audit delta before returning to legacy storage. The output path is printed. SQLite files are retained. Rollback does not copy new records into the global file.

Use a private local state root outside the working directory (default `~/.vibe`). The local identity, per-user database, project databases and backups live under `<state-root>/memory-palace`. The CLI probes SQLite on demand. Without FTS5, exact lookups remain available. If SQLite is missing or a database is busy or unreadable, resolve the error before writing to that library. No automatic fallback writes occur.

### Local preferences and decisions (M2)

After enabling a directory, open **记忆宫殿 → 偏好与裁决**. Review the proposed value, overlapping roles, earlier versions and sources. Choose a scope and run the command displayed by the dashboard in the same directory. Refresh to check the result. To propose a preference independently of a task, use a stable topic and a distinct source identifier for each observation.

```bash
vibe memory propose --topic tests.policy --value 'Add unit tests on request' --source manual-1 --role coding
vibe memory preferences --topic tests.policy
vibe memory resolve --choice user --revision <pending-revision>
vibe memory undo --revision <current-undo-digest>
```

- `ACCEPT` creates a pending proposal. `MERGE` adds evidence without rewriting the approved value. `DEFER` flags a different value for the same topic and overlapping role. `DROP` discards duplicates, rejected suggestions and detected unsafe content. Keep secrets out of CLI arguments and shell history.
- `user` updates the local account default. `project` changes only this directory. `keep` rejects the proposal. `defer` leaves it pending and refreshes the revision. With `--task PROJ-123`, `once` records only the current task choice. Task approvals, hard rules and dispatched briefs remain unchanged.
- A Strict task requires a separate Ed25519 signature from its registered host for every choice except deferral. Sign the UTF-8 bytes of `vibe-memory-v1:<revision>:<choice>` without a trailing newline and pass `--signature <base64>` to `resolve`. A task approval cannot serve as this authorization.
- Use `vibe memory preferences` to inspect current and historical versions. Undo appends a version restoring the previous value or archives a first version. Rolling back M1 disables preference management for that directory. Other directories retain their settings.

### Role retrieval (M3)

Use **记忆宫殿 → 角色检索预览** or run a local query. Preview does not select a task or apply a one-time task choice.

```bash
vibe memory recall --role coding --profile quick --query '订单筛选 OrderList' --files src/OrderList.tsx
```

The supported roles are `lead`, `coding`, `plan-review`, `branch-review` and `verify`. The CLI reads local Lead memory directly during context collection and `vibe resume KEY`. Resume includes current plan paths in the query. Historical references remain separate from shared context. Use `vibe show KEY --files` to locate the underlying task records. Coding uses the selected step. Portable briefs retain the selected version, evidence digest, reason and policy in hashed sources. Reusing an attempt checks those sources. Compatibility Markdown includes its own selection and budget summary. Historical material cannot authorize execution or satisfy current verification.

Confirmed task choices take precedence over directory exceptions and personal defaults. Conflicting preferences remain excluded while a decision is pending. Current task decisions and mandatory rules retain priority. The selector uses paths, topic terms, identifiers, Chinese character pairs and optional FTS5 matching. It skips whole entries when the estimated budget is exhausted.

| Profile | Entries | Estimated tokens |
| --- | ---: | ---: |
| quick | 3 | 500 |
| standard | 5 | 1500 |
| complex | 8 | 3000 |

Set `VIBE_MEMORY_MAX_ITEMS` or `VIBE_MEMORY_MAX_TOKENS` to lower either cap. Set `VIBE_MEMORY_RETRIEVAL=0` to use the earlier JSON selector with active-library review checks. Previously dispatched snapshots remain unchanged.

### Learning and recovery (M4)

In an enabled directory, `vibe learn KEY` counts distinct tasks after the existing verification gates pass. Two tasks with the same finding produce a single correction for review. Two independently verified fixes can suggest a separate Skill, test or CLI improvement. Each fix requires a resolved finding in a later passing review and evidence for each linked acceptance criterion in the current passing verification. No business files are modified.

Use **记忆宫殿 → 复盘与纠正** or `vibe memory learning` for history and available actions. Run one of these commands with the latest item revision, then refresh.

```bash
vibe memory revise --action accept --revision <digest>
vibe memory revise --action undo --revision <digest>
vibe memory revise --action counterexample --source PROJ-123:AC2 --revision <digest>
vibe memory revise --action track-file --source src/OrderList.tsx --revision <digest>
vibe memory revise --action track-dependency --source react --revision <digest>
vibe memory learning --check
vibe memory revise --action restore --revision <digest>
```

Use `reject` to decline a suggestion. Accepting a suggestion does not approve its underlying lesson. Counterexamples are explicit user reports with a reference, not automatically verified task receipts. Branch findings can supply a file link. Dependency tracking compares the declared version in the directory's package.json. Learning, brief selection and `--check` persist environment failures. Fix the missing file or version mismatch before explicitly restoring the record. Rollback exports learning history alongside project records.

### Optional decision requests

Run `vibe dashboard --allow-approvals` in an interactive terminal. In **人工决策**, open a task and enter a reason. Use **提交确认** to approve or **要求调整** to ask for a revised plan. Check the ticket, stage, digest and reason in the terminal, then type the displayed phrase within 90 seconds. Press Enter to cancel. Strict decisions always require a trusted host signature. Tasks with unresolved questions or active dispatches have no web action.

The server rechecks the session, run, plan revision, decision digest and worker state under a lock shared with the CLI. A stale request returns HTTP 409 and refreshes the task. A repeated request ID with the same payload cannot create another decision. The server records the local OS user and reason. Human confirmation leaves the existing review gates in place.

Change requests are available before any step is committed, when the workflow can regenerate a plan. The request remains unresolved until the lead submits a changed plan with `vibe plan KEY --from <file>`. Review the new decision digest. If a pending decision deferred diagnostics, run `vibe review KEY` after confirmation.

Preview retained Markdown, text, PNG, JPEG and WebP files up to 8 MiB under the task's `reports/`, `screenshots/` and `evidence/` directories. Accepted attempts can also provide reports and images. External evidence references are displayed as text. The local PR draft and optional human review suggestions appear at delivery.

For UI development, run `pnpm build`, then `pnpm dev dashboard --no-open` and `pnpm dev:dashboard` in separate terminals. Open the printed link with the port changed from `8787` to `5173` before using the link elsewhere. Production installs serve the built UI directly from `dist/dashboard`.

### Acceptance feedback and repairs

Use `vibe dashboard PROJ-123 --allow-feedback` in an interactive terminal. This permission is independent of `--allow-approvals`. Enable both flags to use both features. Strict and legacy tasks remain read-only for acceptance feedback.

1. Open **验收与交付** and choose **提交验收反馈** for a criterion with current branch review or verification evidence. Confirm the feedback in the terminal. Feedback records the run, criterion, source attempt, author and observation. It leaves the delivery verdict unchanged.
2. To schedule a repair, choose **追加 Fix** on the feedback. Select explicit files from committed steps mapped to that criterion and confirm the file list in the terminal. The dashboard never accepts arbitrary file paths or verification commands. An outstanding decision, active dispatch, open step or stale snapshot prevents the write.
3. Follow `vibe resume PROJ-123` to dispatch coding, commit the fix, review the updated branch and verify again. The panel links the feedback to the step and marks it reverified only when current receipts cover and pass the criterion. No code is edited or committed by the dashboard.

## Human decisions and delivery

Use `vibe decision KEY` to inspect a pending requirement or architecture decision. Blocking questions suspend the previous plan. Resolve them in an explicit spec and resubmit with `vibe plan KEY --from <file>`. Requirement decisions also cover user-sourced answers, requirement revisions, missing criteria and sensitive task signals. Complex work, shared interfaces, cross-repo work, permission changes and unresolved uncertainty at the review limit can require architecture confirmation.

- Lead asks the user in chat about the current scope, risks and recommendation. On explicit approval in ordinary mode, Lead runs `vibe decision KEY --approve DIGEST --reply "EXACT USER ANSWER"` with the digest from the question and follows the returned next action. Ask separately for each new decision. On changes, revise and resubmit. On refusal, stop. The user never needs to run a command.
- Ordinary mode trusts the host to interpret and relay consent. The CLI checks the digest and stores the reply with the local account. It cannot authenticate the chat participant. Manual terminal confirmation via `--confirm` remains optional.
- In Strict mode the host authenticates a human and signs only after explicit approval. Use `vibe decision KEY --from approval.json --signature approval.sig`. Sign the UTF-8 bytes of compact JSON in this exact field order with the registered Ed25519 key. Use the displayed request fields and trim both added strings. The signature file contains raw bytes.

```json
{"kind":"vibe-human-approval-v1","stage":"architecture","jiraKey":"PJ-123","digest":"<request digest>","approvedBy":"<engineer>","reason":"<decision and rationale>"}
```

To request changes, leave the request pending and revise the plan. Run `vibe resume KEY` after each confirmation. Decisions are bound to their task inputs. A changed verification command invalidates technical checks without restarting architecture approval. Human confirmation never substitutes for Strict independent review.

At delivery, `vibe pr KEY` includes optional human code review suggestions. No human code review receipt is required. For a defect, use `vibe fix KEY --message "<issue>" --file <path>` with applicable `--acceptance <id>` flags, then repeat review and verification and regenerate the draft. Use `extend` for new scope. Publishing still requires separate authorization.

## Productivity records

Each task can carry the data the engineering AI framework asks for: the engineer's with-AI and without-AI estimates (`vibe estimate`, original kept, revisions recorded with a reason), actual human hours and variance reasons (`vibe close`, `na` when unknown), and a JSON/CSV record (`vibe report`, or `vibe report --all` for the workspace). vibe adds what it already knows: phase timing from status changes, agent execution time kept apart from human hours, and rework counts. Estimated savings are labelled as expectations; records with partial or missing data are excluded from saving rates. Run `vibe --help` for options.

## Workflow definitions

[Dual Loop](definitions/workflows/dual-loop/WORKFLOW.md) describes the planning and branch review loops. The [Delivery team](definitions/teams/delivery/roles.contract.md) defines who does the work. The packaged [skills](definitions/skills) provide instructions for those roles. Run `vibe skill` to print the [Vibe lead guide](definitions/skills/vibe/SKILL.md). Open the guide’s references for individual commands, configuration, recovery, and legacy workflow details.

Each successful start uses a fresh task directory. The previous directory is moved to `runs/<jiraKey>/<uuid>/` under workspace state. Resume and replan keep the current run. Aborting keeps the Git branch, so rename it before reusing the same branch name.

Each new portable run retains the selected workflow, team, and skill texts and hashes under `history/<runId>/` in its task directory. Briefs include the skills for the assigned role and step. The design-coverage skill is for review, and the final-verification skill is for verify. Existing runs can continue from their earlier state and snapshots. The definitions describe role instructions and skill assignment. The TypeScript workflow still enforces transitions, authorization, and evidence checks.

New portable tasks list [Requirement analysis](definitions/skills/requirement-analysis/SKILL.md) under Planning Skills by default. Only Lead receives the entry and its four retained references. Lead opens the relevant bugfix, feature, migration or refactor guidance on demand and records the result in the existing task spec.

The [role cards](definitions/teams/delivery/roles.contract.md#role-cards) are part of the retained team contract. For frontend tasks, select any applicable specialty guidance:

- [Frontend design system](definitions/skills/frontend-design-system/SKILL.md) covers shared component APIs, tokens, and state ownership.
- [Accessibility](definitions/skills/accessibility/SKILL.md) covers semantics, keyboard interaction, focus, and state feedback.
- [UI test strategy](definitions/skills/ui-test-strategy/SKILL.md) maps interaction states to checks and acceptance evidence.

Append `--skill /absolute/path/to/definitions/skills/frontend-design-system/SKILL.md` to `vibe start --strict` to share that file across the task. Repeat `--skill` for additional files. In strict mode, use `--verify-skill` for a file needed exclusively in final verification. A project skill profile can assign repository-local skill files to specific roles in any portable run.

Use the optional [Software architecture skill](definitions/skills/software-architecture/SKILL.md) for changes to shared contracts, software boundaries, or migration paths. Enable it explicitly at portable start:

```bash
vibe start PROJ-123 --issue /absolute/issue.json --lead-session lead-session-id \
  --enable-skill software-architecture
```

The start output identifies the retained skill for lead to read before drafting the plan. Branch review briefs and strict mode's plan review briefs include the same snapshot and its optional React reference. Coding and final verification continue with their assigned briefs. The skill is off by default, and the flag can be repeated to select additional packaged options when available.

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

Use `lead`, `coding`, `plan-review`, `branch-review`, or `verify` for roles. The skill path is relative to the repository root. Each optional reference is relative to the skill's directory and must stay in the target repository, including after symlink resolution. Declare only the individual files the skill needs. The CLI reads the profile when starting a portable run, retains exact file bytes and hashes, and preserves relative links between each skill and its declared files. Matching briefs list the archived paths. Changes to the profile or its files take effect on the next run.

Keep a project skill in one entry with all its applicable roles. If a file is selected by the profile, leave it out of `--skill` and `--verify-skill`. Configuring browser skills for `verify` keeps those instructions in the final verification brief.

## Portable team workflow (M1 implementation)

[The Delivery team contract](definitions/teams/delivery/roles.contract.md) defines the versioned four-role contract and the host dispatch protocol. It binds to no agent product and needs no runtime setting: any host that can create a clean-context worker, report its ID, message it, wait for it and stop it can run it. Dispatch is host-mediated: `vibe dispatch` registers a worker the host created; it does not launch an agent process.

Lead reads the full AI workflow guide with `vibe skill`, independent of the local project or personal skill library. Run `vibe resume KEY` in the target project first. On `TASK_NOT_INITIALIZED`, verify the project and state root and initialize with the retrieved issue. A duplicate CLI start leaves the active run intact. Use `--restart` only when the user explicitly requests a new run. Never restart on a read or context error.

New portable tasks explicitly import retrieved Jira input:

```bash
vibe start PROJ-123 --issue /absolute/issue.json --lead-session "$LEAD_ID"
vibe plan PROJ-123 --from /absolute/plan.json
# After approval, create a waiting worker in the host.
vibe dispatch PROJ-123 --role coding --step 1 --session "$WORKER_ID"
# Send the registered brief to the worker. After editing, the worker runs
vibe code PROJ-123 --step 1 --handoff "Describe the change and remaining work"
# Lead accepts the worker's result and commits the checked step.
vibe result PROJ-123 --from /absolute/result.json
vibe commit PROJ-123 --step 1
# After all steps: dispatch/accept branch-review, then dispatch/accept verify.
vibe pr PROJ-123
```

Portable starts collect context and print acceptance IDs. Plans run local diagnostics unless a human decision is pending. Follow the next action printed after each result and commit. Use `vibe resume KEY` after interruptions. For an existing host script, the [command reference](definitions/skills/vibe/references/command-reference.md#portable-shortcuts) lists the separate commands and opt-outs.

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

Portable tasks require agent-authored plans, emit JSON and Markdown briefs for lead/coding/branch-review/verify, and retain attempt sources and hashes outside the business repository. Coding results must match the command and exit code of the CLI's own checks before commit; workers do not echo command output. Branch review and verify results bind to the current plan, Git HEAD and worktree; repairs invalidate old results, and the next review covers only the changes since the last passing review. Verification includes existing `lint`, `typecheck` and `test` scripts even when omitted from task commands; unit tests run only the test files added or modified on the branch. Configure non-mutating checks for the read-only verify role.

Material retrieved after start, such as a design delivered mid-task, is added with `vibe context KEY --add-material /absolute/material.json`.

Keep per-step checks lightweight, such as lint on changed files or targeted type checking. When browser or visual acceptance applies, run it in final verification after branch review. Retain screenshots when needed and record checks that were blocked.

`vibe resume` reports the next missing gate. Stop a lost native worker before `vibe dispatch-cancel KEY --stopped`. No automatic cleanup removes unfinished code. The original commands without `start --issue` remain the legacy workflow: legacy briefs are Markdown-only, synthetic providers remain possible, and portable review gates do not apply. Legacy runs do not count toward M1 acceptance.

Validation uses the existing suite plus a portable lifecycle integration case. Live Jira and native sub-agent acceptance remains pending until a real task and target repository are supplied.

### Strict portable workflow

Use strict mode after configuring a host that can enforce separate worker identities, protect workflow state, and grant repository write access only to coding workers. The host holds an Ed25519 signing key outside agent access and signs results only after authenticating the worker and its assigned attempt. `--host-enforced` declares that this external setup is in place. The default shared Codex shell cannot provide these guarantees on its own. Give Vibe the host-provisioned public key at start.

```bash
vibe start PROJ-123 --strict --issue /absolute/issue.json \
  --lead-session <main-session-id> --host-enforced --host-public-key /absolute/host-public.pem \
  --skill /absolute/migration/SKILL.md \
  --verify-skill /absolute/browser-verification/SKILL.md
vibe plan PROJ-123 --from /absolute/plan.json
# Resolve any human decisions and wait for the independent reviewer session.
vibe dispatch PROJ-123 --role plan-review --session "$REVIEWER_ID"
```

`--skill` is optional and repeatable. Use it for files shared by the whole task. Use the optional, repeatable `--verify-skill` for BrowserSkill or other project instructions that only the verify worker needs. `vibe review` runs local plan checks. Coding is gated on the independent `plan-review` worker result.

Send the registered brief to the waiting reviewer. Once the host signs the exact bytes of the worker's result JSON, import it with `vibe result PROJ-123 --from /absolute/result.json --signature /absolute/result.sig`. Reuse that reviewer session for later plan reviews and all rounds of `branch-review`. Register separate workers for coding and verification. If the reviewer is gone, stop it before recording a replacement with `vibe reviewer-replace PROJ-123 --session <new-reviewer-id> --reason "<reason>" --stopped`.

All repository changes, including design-gap TODOs, go through coding dispatch. Use `vibe fix` to queue a follow-up within scope and `vibe extend` for a scope change. In strict mode, both reopen plan review for the new revision. The task directory retains versioned plans, review results, deviations, and checks. See the [strict mode contract](definitions/teams/delivery/roles.contract.md#strict-mode) for artifact paths, result fields, and host requirements.

#### Acceptance trace for new strict runs

Read the context printed by `vibe start` or refresh it with `vibe context KEY` to get stable acceptance IDs for the imported Jira criteria. In the plan JSON, set `acceptanceIds` on the steps that own each criterion. A criterion may span multiple steps. Foundation steps may have no IDs. For a repair, use `vibe fix KEY --acceptance <id>` alongside the step's message and file scope.

The reviewer records criterion coverage and the verify worker records the final result and evidence for each criterion. A passing result needs evidence for every criterion. Branch findings also record the trigger, impact, and evidence. The task directory retains each round's trace and the PR draft includes the current verification summary. See the [acceptance and evidence contract](definitions/teams/delivery/roles.contract.md#acceptance-and-evidence).

#### Requirement revisions and shared interface changes

A strict plan can link changed requirements and shared interface impacts to acceptance IDs and their owning steps. Run `vibe plan KEY --amend --from /absolute/changes.json` to append those records and any follow-up steps to an existing plan. The original Jira criteria and recorded commits stay traceable. Reviewers and verify see the active decision beside each linked criterion. The amendment reopens plan review and requires a new branch review and verification. See the [trace record fields](definitions/teams/delivery/roles.contract.md#requirement-revisions-and-shared-interface-impacts).

## One ticket in several repositories

Start each repository with the same group, cutting from the base the user named:

```bash
vibe start PROJ-123 --base origin/feat/PROJ-100 --group PROJ-123
```

`--base` is checked on the remote and lists similar branches when it is missing. Already started tasks join with `vibe group PROJ-123 --join PROJ-123`. A group shares the user's decisions between the repositories' plans, keeps a single estimate for the ticket, sums each repository's actual hours, and reports the ticket once. Group state lives under `groups/<id>/` in the vibe state directory.

## Task specification

Include a spec in the JSON passed to `vibe plan KEY --from plan.json`. Without one, replanning keeps the last spec or starts with the issue summary and acceptance criteria. Provide the complete replacement spec when changing scope. Decisions, assumptions and acceptance IDs stay on the plan.

```json
{
  "spec": {
    "objective": "Restore the last saved values on Cancel",
    "currentBehavior": ["Cancel restores the original values"],
    "expectedBehavior": ["Cancel restores the most recent successful save"],
    "outOfScope": ["Create flow"],
    "openQuestions": [{"question":"Update help text too?", "severity":"advisory"}]
  },
  "steps": [{"title":"Restore saved values", "expectedFiles":["src/form.ts"]}]
}
```

A blocking question rejects the draft before saving. Resolve it, record the answer in decisions and resubmit. For strict plans include the acceptanceIds from context in steps as usual.

## Behavioral acceptance

Portable context provides criterion IDs. To require specific evidence, set `spec.verificationMethods` to a map such as `{"AC-…":["browser","integration"]}` covering every criterion and assign each ID to at least one step. Each list contains alternatives. Choose from static, unit, integration, browser, api, network, visual and manual. A passed verify outcome needs at least one matching evidence entry such as `{"kind":"browser","reference":"trace.zip","observation":"Save closed the drawer"}`. Report blocked checks with a reason. Vibe validates the kind and outcome against the reviewed revision. The verifier remains responsible for observing the behavior and retaining real artifacts. Existing plans without a policy keep their previous checks.

Bare test runners and runners with only an unqualified `--changed` target changed tests using the step or branch diff, including committed test files. Empty check sets fail step, tweak and final verification. Explicit Vitest/Jest no-tests messages also fail the check even when the runner exits successfully. Explicit test paths and related commands such as `pnpm exec vitest related --run {files}` are preserved, including when only application source changed.

## Delivery profiles

Start classifies Jira text, labels and design links once. Narrow copy edits default to quick, shared contracts, migrations and permissions to complex, and other tasks to standard. Review the reason and signals in start output and context. Override with `vibe start KEY --profile standard` or add repeatable `--signal` values from `vibe start --help`. The profile guides planning and portable briefs for the run. It never removes review, signature or verification requirements.

### Conditional project skills

Add an optional `when` to each entry in `vibe.skills.json`. All specified conditions must match. A false flag requires that signal to be absent. Omit `when` for unconditional selection.

```json
{
  "skills": [
    {"path":"skills/browser/SKILL.md","roles":["verify"],"when":{"uiChange":true}},
    {"path":"skills/contracts/SKILL.md","roles":["lead","branch-review"],"when":{"profile":"complex","sharedComponent":true}}
  ]
}
```

Supported flags are uiChange, sharedComponent, apiContractChange, crossRepository, dataMutation and permissionChange. Vibe retains the classification, profile file and matched bundles in run history at portable start. Skill files must exist even when excluded. Only assigned roles receive their matched files and attachments. Explicitly enabled packaged skills remain independent of these filters. To change the selection, start a new run.

## Retrospectives and corrections

Run `vibe retro KEY` on any planned task, including blocked work. It writes a local `reports/retro.md` with step counts, verification failures, recorded portable reviews and blockers. After delivery checks pass, `vibe learn KEY` refreshes this report and saves decisions, authored handoffs and review findings as workspace-scoped candidates. Use `--no-retro` to preserve the existing report. Existing global lessons remain global.

Retro compares current findings with learned findings from the same workspace. A matching problem on two distinct Jira keys produces a correction proposal with sources. Matching ignores case and whitespace. Multiple rounds on one ticket count once for recurrence. Rejected findings stay excluded. Only approved lessons enter briefs. Retro never approves lessons or edits the repository.

### Review validity

Portable snapshots bind the plan (excluding step status), issue materials, applicable project rules and retained skill selection. After a material change, refresh the brief and repeat branch review over the whole task before verifying again. Ordinary portable receipts created before this version lack the context digest and need fresh checks. Strict tasks continue using the signed brief context.

Legacy commits require a successful step check for the current HEAD, worktree, plan, scope and commands. A code review alone cannot refresh that check. After edits, a check that modifies files, or an upgrade from a version without check snapshots, run `vibe code KEY --step N` again before committing.
