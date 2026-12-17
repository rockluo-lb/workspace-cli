# Command reference

Open only the command you need. Run `vibe <command> --help` for current options. The [Delivery team contract](../../../teams/delivery/roles.contract.md) describes portable dispatch, signed results, acceptance tracing, and strict mode restrictions. The examples below identify behavior exclusive to older modes where relevant.

## Portable shortcuts

| Operation | Default behavior | Separate commands |
| --- | --- | --- |
| `start KEY --issue FILE --lead-session ID` | Build context and print acceptance IDs | Use `--no-context` then `vibe context KEY`. If context fails after startup, retry only the context command. |
| `plan KEY --from FILE` | Run a local diagnostic unless a decision is pending. Strict tasks still require independent plan review. | Use `--no-review` then `vibe review KEY`. Resolve pending decisions before running deferred checks. |
| `dispatch KEY --role ROLE --session ID` | Generate a brief and register a waiting worker. Specify `--step N` for coding only. Repeat `--note` for additional instructions. | Preview with `vibe brief`, then register with `vibe dispatch KEY --attempt ID --session WORKER_ID`. |
| `code KEY --step N` | After passing checks, record a file and check summary. Supply `--handoff "text"` for an authored note. Failed checks and dry runs write no handoff. | Use `--manual-handoff` then `vibe handoff KEY --step N --text "text"`. |
| `result` and `commit` | Return guidance after successful writes. A commit always requires an explicit command. | Recover with `vibe resume KEY`. Do not replay an accepted result. |
| `learn KEY` | Refresh the local retrospective after delivery checks. Only authored notes are eligible for learning. | Use `--no-retro` to skip this refresh. Run `vibe retro KEY` independently for blocked work. |

The host must create or resume the assigned waiting session first. Send the brief only after registration succeeds. See the [dispatch protocol](../../../teams/delivery/roles.contract.md#dispatch-and-return) for handoff fields and failure recovery.

### `vibe skill`

Print this prerequisite guide. Coding and branch review sub-agents read their brief instead.

---

### `vibe skill`

Print only the full AI workflow guide. Then run `vibe resume KEY` in the target project. Only `TASK_NOT_INITIALIZED` calls for a new start. Never overwrite partial state.

### `vibe start <JIRA_KEY>`

Repeated CLI starts preserve the active run. Only use `--restart` for an explicit restart. Strict isolation and existing branch checks still apply.

**Purpose:** Initialize a new task from a Jira issue.

**What it does:**

1. Validates the Jira key against `jira.allowedPrefixes` in the workspace config (empty by default, which accepts any `<PREFIX>-<NUMBER>` key)
2. Ensures git worktree is clean
3. Loads retrieved issue data from `--issue` for portable tasks or fetches the Jira issue, links and comments in legacy mode
4. When the issue reads like a cross-repo port, stops until `--confirm-target` is passed. Optional `--source <path>` records a read-only reference repository
5. Creates a feature branch from `branchPattern` (default: `feat/<JIRA_KEY>`), cut from `--base` when given, otherwise from the current branch
6. Prints the write target, base branch, and feature branch, then saves issue data and links

**State root:** the first `vibe start` also initializes `~/.vibe/`, the directory the host agent owns. It holds one `workspaces/<repo>-<hash>/` directory per repository, the shared `lessons.json`, and every Jira-named task directory already inside it. Initialization checks before it creates:

- Root missing: created, and the result says `stateRootStatus: 'created on this first start'`
- Root already there: nothing is created, emptied or replaced, and the result reports it as `already present` with how many workspace directories it kept. Later `vibe start` runs therefore never touch existing task data
- Path occupied by something that is not a directory: `vibe start` fails with `STATE_ROOT_INVALID` (exit code 4) and says how to move it away or point `VIBE_STATE_ROOT` elsewhere. Vibe never replaces it

There is no separate init command: `vibe start` is the only entry point that creates the root, and every other command reuses whatever is already there.

**Usage:**

```bash
vibe start PROJ-123
vibe start PROJ-123 --base origin/feat/PROJ-100          # cut from a branch the user named
vibe start PROJ-123 --base origin/feat/PROJ-100 --group PROJ-123   # one ticket in several repositories
```

**`--base <branch>`:** pass the branch the user names as the base. It is checked on the remote before anything else, and fetched fresh, so a stale local tracking ref of a branch deleted on the remote is never used. When the branch is not on the remote, start fails with `BASE_NOT_FOUND` and lists similar remote branches (shared name parts, nearest ticket number). Ask the user which one to use; never pick one yourself. A branch that exists only locally is accepted with a warning that the PR has no remote target. The remote branch is recorded as the PR target.

**`--group <id>`:** see [`vibe group`](#vibe-group-jira_key---join-id).

---

### `vibe context <JIRA_KEY>`

**Purpose:** Build rich context from Jira, Figma, Confluence, and the local repo.

**What it does:**

1. Resolves Confluence page content from linked URLs
2. Resolves Figma design context (node info, text, components, layout hints)
3. Fetches GitHub repository metadata
4. Analyzes the local repo structure (package manager, apps, routes, UI framework)
5. Generates a `context.md` report in the task's reports directory

**Usage:**

```bash
vibe context PROJ-123
vibe context PROJ-123 --add-material /abs/figma-update.json   # portable tasks
```

`--add-material` adds material retrieved after start, for example a design delivered mid-task, to the imported issue before the context is rebuilt. The file holds one `{ "reference": "<URL or comment ID>", "content": "<retrieved text>" }` or an array of them; a URL reference that is not yet a task link is added as a link. Only portable tasks accept it.

**After this:** Run `vibe plan <JIRA_KEY>`

---

### `vibe plan <JIRA_KEY>`

**Purpose:** Generate a step-by-step execution plan.

Saves ordered steps in `plan.json` and renders `plan.md`. The default skeleton has 3–7 steps; import a concrete plan using the format below.

**Usage:**

```bash
vibe plan PROJ-123
vibe plan PROJ-123 --from plan-draft.json
```

Portable tasks require an agent-authored file with `--from`. In legacy mode, the steps generated without `--from` are a skeleton with generic titles and few or no `expectedFiles`. Use it to see the shape, then write the real plan in a JSON file and import it with `--from`. Do not edit `plan.json` in the state directory by hand.

`--from` file format. Only `steps[].title` is required:

```json
{
	"summary": "One-line goal of the task",
	"assumptions": ["Things the plan relies on that the user has not confirmed"],
	"risks": ["Known risks that still need an answer"],
	"decisions": [
		{
			"question": "Risk, assumption, or open-question text, copied verbatim",
			"answer": "What the user decided",
			"source": "user"
		},
		{ "question": "Another question the lead filled in", "answer": "The lead's default", "source": "lead" }
	],
	"steps": [
		{
			"title": "Add reporting API types",
			"description": "What this step changes and why",
			"expectedFiles": ["src/api/reporting.ts"],
			"verifyCommands": ["pnpm lint"],
			"commitMessage": "feat(PROJ-123): add reporting api types"
		}
	]
}
```

- Imported steps are kept as written: no padding to `planning.minSteps`, no truncation of `expectedFiles`. Step ids are assigned in order from 1
- `verifyCommands` defaults to `verify.stepCommands`; `commitMessage` is re-rendered with `commitPattern`
- Every `pnpm`/`npm`/`yarn <script>` in `verifyCommands` must exist in `package.json` (or as a binary in `node_modules/.bin`); otherwise the import fails with `PLAN_INVALID`. This catches typos, not missing arguments, so check that each command runs as written
- `decisions` records answers to the review's questions. A decision matches a risk, assumption, or open question whose text equals its `question`. Its `source` decides how much it counts:
    - `"source": "user"`: the user confirmed the answer. The question is closed and stops counting toward uncertainty
    - `"source": "lead"` (or no `source`): the lead picked a default. The question stays open at half weight and is listed under "Lead Defaults" in `review.md`, so the lead can ask the user to confirm them in one go. Never mark a decision `user` unless the user actually confirmed it
- Briefs show lead defaults as unconfirmed, so sub-agents report back when the code contradicts one
- When a later `vibe plan` (with or without `--from`) has no `decisions`, the previous plan's decisions are kept
- An invalid file fails with `PLAN_INVALID` and lists the bad fields

Replacing the plan fails with `STEP_ALREADY_COMMITTED` once any step is committed. Add later work with `vibe fix` or `vibe extend`. In strict runs with acceptance tracing, use `vibe plan KEY --amend --from /absolute/changes.json` to append requirement or shared-interface records.

Use `vibe review <JIRA_KEY>` for deferred or legacy checks. In strict mode, dispatch the independent plan reviewer and accept its signed result before coding.

---

### `vibe review <JIRA_KEY>`

**Purpose:** Evaluate the plan and score its uncertainty. In strict mode this command is diagnostic. Use `vibe dispatch KEY --role plan-review --session REVIEWER_ID` and accept the independent reviewer’s signed result to approve the plan. The transitions and iteration cap below apply to the heuristic gate in other modes.

**What it does:**

1. Evaluates the plan against heuristics and computes an `uncertaintyScore` (0–1)
2. Produces `openQuestions` grouped by category: `divergence`, `scope`, `design`, `verification`, `context`
3. Compares the score to `review.uncertaintyThreshold`:
    - `score <= threshold` → check pending human decisions and any independent review before execution
    - `score > threshold` → task returns to `planned`; you must resolve open questions and re-plan
4. Saves a `review.md` report and returns a recommended `nextAction`
5. When uncertainty persists at `review.maxIterations`, run `vibe decision KEY` and follow [Decisions in chat](../SKILL.md#decisions-in-chat). Lead records the user’s explicit reply and continues.

**Usage:**

```bash
vibe review PROJ-123
```

**Agent behavior when not approved:**

- Read the `openQuestions` in the returned result / `review.md`
- Skip questions the user already answered earlier in the conversation: add them to `decisions` instead of asking again
- **Ask the user** to resolve the remaining divergence and uncertainty
- Rerun `vibe plan <JIRA_KEY> --from <file>` with the answers in `decisions`. Run `vibe review <JIRA_KEY>` separately for legacy or deferred checks

**After this (when approved):** For each step, starting from step 1, the lead dispatches a coding sub-agent (`vibe code`), then runs `vibe commit`. After the last step, one branch review sub-agent reviews the whole branch.

---

### `vibe brief <JIRA_KEY> --role <role> [--step <N>] [--note <text>]`

**Purpose:** Run by lead before dispatching a worker. Portable briefs include the selected role inputs and retained sources. The legacy brief layout and rule loading below describe tasks started without `--issue`.

**Usage:**

```bash
vibe brief PROJ-123 --role coding --step 2
vibe brief PROJ-123 --role coding --step 2 --note "Fix the review finding in list.vue first"
vibe brief PROJ-123 --role branch-review
```

**What the brief contains:**

- the role card: what the sub-agent does, which commands it may run, and what it returns. The branch review role also gets the over-engineering and single-file split checklist
- the issue summary and acceptance criteria
- the step (or, for `branch-review`, every step and the exact diff range)
- the plan's `decisions` and the lead's `--note` lines
- project rules: `AGENTS.md`, every `alwaysApply: true` rule, and every rule whose `globs` match the step's `expectedFiles` (all steps' files for `branch-review`), in full. Other rules are listed by name and description only, to be opened on demand
- lint tools, package manager, and links to `context.md`, Figma, and Confluence for details

**Legacy brief behavior:**

- `--role` is `coding` (default) or `branch-review`; `coding` needs `--step`, otherwise it fails with `STEP_NOT_FOUND`
- Saves `step-<N>-<role>-brief.md` or `branch-review-brief.md` under `reports/` and returns its `reportPath` and the applied rule files
- Includes this task's handoff notes and up to 8 approved lessons visible to this repo (global conventions plus this workspace's lessons). Pending lessons are left out

---

### `vibe handoff <JIRA_KEY> --step <N> --text <text>`

**Purpose:** Run by the coding sub-agent after `vibe code` passes. Appends the note to `<state dir>/tasks/<JIRA_KEY>/logs/handoff.md`.

The file is outside the repository. Do not `git add` it.

---

### `vibe learn <JIRA_KEY>`

Lead runs this after all steps are committed and verified. Portable tasks require valid branch review and verification receipts with no active worker. Suggestions from decisions, findings and authored handoffs stay pending in the configured local memory store.

Fails with `TASK_NOT_VERIFIED` before that. A repeated run merges evidence into an existing lesson instead of adding a duplicate. A rejected lesson stays rejected.

### `vibe memory`

Lists every lesson with its scope. New decisions, handoff notes and review findings are workspace scoped. Existing global lessons retain their scope. `vibe memory approve --id <id>` approves a lesson; `vibe memory reject --id <id>` keeps it out. A decision recorded on the current task, and a project rule, win when they conflict with a shared convention. Leave suggested lessons pending for user review; do not approve them inside the coding loop.

Rerun `vibe brief` after `vibe scope`, `vibe plan --from`, `vibe handoff`, or an approved lesson, so the brief matches the current step.

---

### `vibe code <JIRA_KEY> --step <N>`

**Purpose:** Run by the coding sub-agent after it edits the code for step N. Records the step execution and runs the step verify commands.

**Usage:**

```bash
vibe code PROJ-123 --step 1
```

**Key behaviors:**

- Fails with `PLAN_NOT_APPROVED` before the plan is approved
- Keep `verify.stepCommands` and per-step `verifyCommands` lightweight. Reserve browser and visual checks for final verification
- In a step verify command, `{files}` is replaced with the JS/TS files this step changed (deleted files excluded). A command with `{files}` is skipped when no such file changed. When the config is first created for a repo that uses eslint, `verify.stepCommands` defaults to `<pm> exec eslint {files}` (`npx eslint` for npm, `yarn eslint` for yarn), so each step only lints its own files; typecheck, tests, and build run once in `vibe verify`
- If a step verify command exits non-zero, stops with `VERIFY_FAILED`. Fix the code and run it again
- `--dry-run` only previews: it runs no check and does not change the step status, so it never unlocks `vibe commit`. If a check command itself is wrong, fix it with `vibe scope --verify` and rerun `vibe code`

---

### `vibe code-review <JIRA_KEY> --step <N>`

**Purpose:** Optional heuristic check of the current uncommitted diff for a step. Agents following the multi-agent roles do not run it; `vibe commit` does not require it. It is kept for humans and for `vibe done`.

**What it does:**

1. Reads the current changed files and their diff stats (insertions/deletions, including untracked files)
2. Runs the scope check and heuristics over the diff, computing a `riskScore` (0–1) compared against `codeReview.riskThreshold`
3. Produces `findings` grouped by category: `over-engineering`, `convention`, `complexity`, `dependency`, `scope`
4. Saves a `step-<N>-code-review.md` report

**Usage:**

```bash
vibe code-review PROJ-123 --step 1
```

---

### `vibe commit <JIRA_KEY> --step <N>`

**Purpose:** Run by the lead after `vibe code` has passed for the step. Checks scope, then stages the changed files and commits with the step's commit message (`feat`, `refactor`, `fix`, or `style`). Nothing is staged when the scope check fails.

**Usage:**

```bash
vibe commit PROJ-123 --step 1
```

Strict mode also requires a current accepted coding receipt bound to the checked files. The scope exceptions and cleanup examples below describe the legacy commit flow. Resolve a strict scope mismatch through lead and the reviewed plan.

**Legacy commit behavior:**

- Fails with `STEP_NOT_CHECKED` until `vibe code` has passed for the step
- Scope rules:
    - files in or next to the step's `expectedFiles` pass
    - files in another step's scope pass with a warning, so shared files such as `types.ts` do not block the commit
    - files outside the whole plan fail with `DIFF_OUT_OF_SCOPE`; the error prints a ready-to-run `vibe scope <JIRA_KEY> --step <N> --file ...` command for them. Run it only when the files really belong to this step
    - many more code files than the step expected is reported as a warning in the commit result, not a failure; tests and docs are not counted. Mention a large step in the PR draft instead of splitting files out of the worktree
- Stages every changed file that git reports, including files under dot directories such as `.cursor/rules/`. Only the legacy `.vibe/` directory and gitignored files are skipped

**After every commit, the lead runs `git status --short` and expects empty output.** If files are still listed:

1. If they belong to work that is not committed yet, add them to the next pending step with `vibe scope <JIRA_KEY> --step <N+1> --file <path>` so they go in with that step's commit
2. If the step was the last one, add them with `vibe fix <JIRA_KEY> --message <text> --file <path>` and run the fix step through the coding phase
3. If they do not belong to the task, ask the user before discarding them

Never repair a commit with `git commit --amend`, never pass `--no-verify`, and never edit the SHAs in `progress.json` by hand. Each of these skips the git hooks or desynchronizes the vibe state from the branch.

---

### `vibe done <JIRA_KEY> --step <N>`

Human-only shortcut chaining `code` → `code-review` → `commit`. It stops without committing on `VERIFY_FAILED` or `CODE_REVIEW_NOT_PASSED`; `--dry-run` only previews.

Agents must not use it: the agent workflow uses a simple check per step and one branch review after all commits.

---

### `vibe verify <JIRA_KEY>`

**Purpose:** Run task-level verification commands across all changes.

**What it does:**

1. Runs `verify.taskCommands` from the workspace config. In a task command, `{files}` is replaced with the JS/TS files changed on the whole branch (from the parent of the first step commit to `HEAD`, deleted files excluded); a `{files}` command is skipped when there are none. Use it to keep heavy checks to the branch, for example `pnpm exec eslint {files}`, while type checks and builds run once in full
    - **Explicit targets and related-test commands are preserved.** A bare test command in the list (`vitest`, `jest`, `<pm> test`, `<pm> run test`) is replaced by one run of those files, for example `pnpm exec vitest run 'src/a.test.ts'`. When the branch changes no test file, the test command is dropped instead of running the whole suite. Step checks (`vibe code`) apply the same rule to the step's changed test files
    - When the config file is first created, the commands are inferred from the repo's package scripts, in this order when present: `lint:ts`, `lint:js:check`, `lint:css:check`, `typecheck`, `specs:check`, `test`, `build`. With eslint installed, `lint:js:check` becomes `<runner> eslint {files}`; with vitest installed, `test` becomes `<runner> vitest run`
    - Each command runs in the platform's default shell at lowered process priority, with a 15-minute limit. A command that times out is retried once; a second timeout fails with exit code 124 and says so in its output
2. If any command fails with exit code 127 (command not found), provides a hint to update the vibe config
3. If any fail, transitions the task to `failed`. New strict runs also require the accepted signed verification result for `pr_ready`.

Fails with `STEPS_NOT_COMMITTED` while any plan step is uncommitted. Portable mode requires a current passing branch review before verification.

**Usage:**

```bash
vibe verify PROJ-123
```

**Note:** If verify commands don't match your project's actual scripts (for example `test` is missing), update `config.json` in the workspace state directory (see [State Management](configuration-and-recovery.md#state-management)):

```json
{
	"verify": {
		"taskCommands": ["<pm> lint", "<pm> typecheck", "<pm> test"],
		"stepCommands": ["<pm> exec eslint {files}"]
	}
}
```

**After this:** Run `vibe pr <JIRA_KEY>` (or skip if PR creation is not needed)

---

### `vibe pr <JIRA_KEY>`

**Purpose:** Generate a PR **draft** report. This command NEVER pushes the branch or opens a PR.

**What it does:**

1. Gathers issue context, links, plan, and progress
2. Fetches GitHub PR context (existing related PRs, compare URL)
3. Generates a PR description with AI disclosure (reviewers are left to the repository's own rules, such as CODEOWNERS)
4. Saves the draft as `pr.md` in the task's reports directory

**Usage:**

```bash
vibe pr PROJ-123
```

Fails with `STEPS_NOT_COMMITTED` while any step is uncommitted, and with `TASK_NOT_VERIFIED` unless the task is `pr_ready`.

**Hard rule — do NOT auto-push or auto-create PRs:** After all steps are done and verified, generating the draft is the last automatic action. `git push` and PR creation are manual actions that require the user to review first. Do not run `git push`, `gh pr create`, or any push/PR command on your own. Present the `pr.md` draft to the user and wait for them to explicitly approve; only then perform push / PR creation.

---

### `vibe show <JIRA_KEY>`

**Purpose:** Display the current stored state for a task (issue, plan, progress).

`vibe show <JIRA_KEY> --files` prints a JSON map of available local file paths for direct reading. Use `issue.json` for requirements, `plan.json` for the implementation plan, `progress.json` for state and `reports/context.md` for collected context. Write changes only through workflow commands.

---

### `vibe resume <JIRA_KEY>`

**Purpose:** Show the next recommended action for a task. Useful when you need to continue a previously started task.

---

### `vibe scope <JIRA_KEY> --step <N> [--file <path|glob>] [--files-from <list>] [--from-diff] [--verify <command>]`

**Purpose:** Before commit, add relative paths to a step's `expectedFiles`, or replace the step's check commands. Repeat `--file` or `--verify` for more than one value; pass at least one source.

```bash
vibe scope PROJ-123 --step 5 --file src/routes.ts --file 'src/features/report/**'
vibe scope PROJ-123 --step 5 --files-from /abs/scope.txt   # one path or glob per line
vibe scope PROJ-123 --step 5 --from-diff                    # every file changed in the worktree
vibe scope PROJ-123 --step 7 --verify "pnpm specs:check" --verify "pnpm exec eslint {files}"
```

- Globs expand against existing files and fail when they match nothing. Prefer `--files-from` or a glob over long `--file` lists: a long command line can break before vibe sees it

- `--verify` replaces the whole list, logs the old and new commands in `logs/step-<N>.log`, and rejects scripts that do not exist in `package.json`. Use it when a check command in the plan is wrong (for example a missing argument), then rerun `vibe code`. Never work around a broken check with `--dry-run`

### `vibe fix <JIRA_KEY> --message <text> [--type fix|refactor|style] <scope>`

**Purpose:** Run by the lead to append a follow-up step inside the approved scope after every plan step is committed, for example when `vibe verify` fails or the user asks for changes after review. The scope takes the same `--file <path|glob>`, `--files-from <list>` and `--from-diff` sources as `vibe scope`.

```bash
vibe fix PROJ-123 --message "restore lint" --file src/components/list.tsx
vibe fix PROJ-123 --type refactor --message "extract shared fee module" --file 'src/view/fees/**'
```

**Key behaviors:**

- Fails while any plan step is still uncommitted. Fix the problem inside that step instead
- The new step uses the next step number and the commit message `<type>(<JIRA_KEY>): <text>` (default `fix`). Pick the type that describes the change; a refactor is not a fix
- Strict mode reopens plan review. After the accepted plan review, dispatch coding, commit the checked repair, and obtain a current branch review and verification. Other modes follow their recorded gates
- New behaviour, a new page or anything the plan did not cover is not a fix: use `vibe extend`

### `vibe extend <JIRA_KEY> --message <text> [--type feat] <scope>`

**Purpose:** Append a step that widens the task scope, for example when the user asks to add a sibling page mid-task. Takes the same options as `vibe fix`, with `feat` as the default type.

- The task returns to `planned`. Reopen the applicable plan review, resolve material questions, and code the step after approval

### `vibe tweak <JIRA_KEY> --message <text> [--type fix|style|refactor|feat]`

**Purpose:** Let lead commit a small change in modes that allow it, such as spacing, copy, or a class name. Strict tasks use `vibe fix` and dispatch coding for every edit.

- Requires every step to be committed and an approved plan. Commits every file changed in the worktree, at most 3 files and 40 changed lines; anything larger fails and needs `vibe fix` plus a coding step
- Runs the step check commands on the changed files (bare test commands narrowed to changed test files) and commits only when they pass. The change is recorded as a committed step
- Reopens branch review and verification: run them again before `vibe pr`

### `vibe sync <JIRA_KEY>`

**Purpose:** Record commits that landed outside Vibe on a task that permits external commits. Strict tasks require checked Vibe commits and disable `vibe sync`.

- Adds each unknown commit as a committed step, reports recorded commits that are no longer in the history (after an amend or rebase), and reopens branch review and verification
- Run it before `vibe resume` whenever the branch may have moved without vibe

---

### `vibe estimate <JIRA_KEY> --without-ai <h> --with-ai <h> --confidence low|medium|high [--role dev|qa] [--assumption <text>]`

**Purpose:** Record the engineer's two estimates for a role: working without AI and working with AI, plus confidence and assumptions. Ask the user for them after the plan is approved and before the first coding step.

- The first estimate per role is the original and is never overwritten. When the scope changes (for example after `vibe extend`), record a revision with `--revise --reason <why>`
- An original recorded after implementation started is kept but marked, and the task does not count toward team saving rates
- The command reports the estimated saving (without AI minus with AI). It is an expectation, not a measured saving

### `vibe close <JIRA_KEY> --actual <hours|na> [--role dev|qa] [--variance <reason>] [--note <text>] [--skill <name>] [--mode none|assisted|agent-led] [--agent-minutes <n>]`

**Purpose:** Record the actual human working hours for a role when the task is done (usually after `vibe pr`), then write the productivity record.

- `--actual na` records that the user cannot give reliable hours. Never reconstruct hours from memory or from agent timings
- When actual hours differ from the latest AI-assisted estimate by more than 20%, at least one `--variance` reason is required: `requirement-change`, `technical-complexity`, `legacy-code`, `ai-output-quality`, `integration-environment`, `rework-defects`, `estimation-error`, `other` (needs `--note`)
- `--skill` lists the AI skills used besides vibe-workflow. `--agent-minutes` is only for hosts that do not record worker timings; portable tasks compute agent time from dispatch to acceptance

### `vibe report [<JIRA_KEY>] [--all]`

**Purpose:** Write the productivity record as JSON and CSV: `reports/productivity-record.{json,csv}` for one task, or `reports/productivity-records.{json,csv}` in the workspace state directory for every task with `--all`.

- CSV columns follow the engineering framework's effort record: Jira key, phase, role, both estimates, actual hours, AI usage mode, skills, confidence, variance reason, plus elapsed phase time, agent execution hours and data completeness
- Phase elapsed time comes from the task's status changes. It is wall-clock time, not working hours
- Agent execution time is reported separately and never counted as human hours
- Data completeness is `complete` (every estimated role has actual hours), `partial` or `missing`. Only complete records with an original estimate made before implementation are marked `eligibleForSavingRate`
- Rework signals: follow-up `fix` steps, tweaks, scope extensions, commits recorded by `vibe sync`, plan review rounds, failed verifications and (portable tasks) branch review rounds
- A grouped ticket is reported once, with a `Repository` column naming each member; see [`vibe group`](#vibe-group-jira_key---join-id)

### `vibe group <JIRA_KEY> [--join <id>]`

**Purpose:** Keep one ticket consistent across the repositories it touches. Each repository still has its own vibe task, branch, plan, steps, review and PR; the group shares what belongs to the ticket.

- `--join <id>` puts an already started task into the group (created on first use; one group covers one Jira key). Its own estimate moves to the group, or is dropped with a warning when the group already has one, so the ticket is never estimated twice
- Without `--join`, it exchanges decisions with the group and lists every member repository with its branch, base, status and commit count. Run it before planning in a repository that joined later, and before `vibe review` when another repository answered new questions
- `vibe plan` in a grouped task does the same exchange automatically: decisions recorded in this plan are added to the group, and the group's answers fill questions this plan has not answered. When this plan answers a question differently, the plan keeps its answer and the result warns about the conflict. Ask the user which answer is right for the ticket instead of picking one
- `vibe estimate` in a grouped task records the ticket's estimate on the group. A second original estimate from another repository is refused; record a change with `--revise --reason <why>`
- `vibe close` records each repository's own actual hours. The variance check compares the sum across the group with the estimate once every repository has reported
- `vibe report` in any member writes the ticket-level record (the group's estimate against the summed hours, every repository's phases); `vibe report --all` lists a grouped ticket once and warns about tickets started in other workspaces without a group

### `vibe adopt <JIRA_KEY>`

**Purpose:** Rebuild task state from commits already on `feat/<JIRA_KEY>` when the local task directory is missing. Check out that branch first. Does not overwrite an active task; run `vibe resume` instead.

### `vibe abort <JIRA_KEY>`

Abort a task. It can be restarted with `vibe start`.

---

### `vibe clean [--force]`

Clear this workspace's local vibe state only when requested. Source files, branches, and remotes are unaffected, and `~/.vibe/lessons.json` is kept because lessons are shared across repositories.

Without `--force` it is a dry run: it prints the state directory and its top-level entries and deletes nothing. With `--force` it removes `<state dir>/workspaces/<repo>-<hash>/` only, not the whole `~/.vibe` root, so other repositories and the shared lessons survive.

## vibe retro KEY

Use after rework or a blocked check. Read reports/retro.md for recorded failures and recurring findings. Compare the original attempts before proposing a type, lint or workflow check. This command leaves memory and project rules unchanged.
