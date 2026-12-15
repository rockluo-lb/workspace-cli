# Configuration and recovery

Use `vibe resume KEY` first for an interrupted task. Follow the active worker, current gate, and recovery action it reports. The state layouts and heuristic settings below include older modes. The [strict mode contract](../../../teams/delivery/roles.contract.md#strict-mode) explains signed receipts, host recovery, and portable attempt artifacts.

## State Management

Vibe-cli keeps all state outside the repository, at `~/.vibe/`. That directory belongs to the host agent, which creates and manages it; no other platform directory is read, so a machine that only has an older `~/Library/Application Support/vibe-cli`, `$XDG_STATE_HOME/vibe-cli` or `%APPDATA%\vibe-cli` starts clean at `~/.vibe`. Shared conventions live at `~/.vibe/lessons.json`. Each repository has its own directory under that:

`~/.vibe/workspaces/<repo>-<hash>/`

- `<repo>` is the lowercased repository folder name; `<hash>` is the first 12 hex characters of the SHA-1 of the repository's absolute path
- Setting `VIBE_STATE_ROOT` replaces `~/.vibe` with that directory. Tests use it to keep runs isolated
- The fastest way to find a task: every `vibe context`, `vibe plan`, `vibe review`, and `vibe code-review` result prints a `reportPath` inside `<state dir>/tasks/<JIRA_KEY>/`
- A `.vibe/` directory inside a repository is legacy and no longer used. It is not `~/.vibe`
- The first `vibe start` in a repository also initializes the root: it checks whether `~/.vibe` exists and creates it only when missing. An existing root is never emptied or replaced, so the Jira-named task directories already inside it survive; later starts just reuse it. A path occupied by a file fails with `STATE_ROOT_INVALID` instead of being overwritten

The workspace config is `<state dir>/config.json`. Each task lives in `<state dir>/tasks/<JIRA_KEY>/`. Portable tasks add attempt histories under `attempts/` and strict tasks also retain plan revisions and review diagnostics under `history/<runId>/`. The shared files include the following.

| File                | Content                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `issue.json`        | Jira issue data                                                                                    |
| `links.json`        | External links (Figma, Confluence)                                                                 |
| `repo-context.json` | Local repo analysis                                                                                |
| `plan.json`         | Execution plan with step statuses                                                                  |
| `progress.json`     | Task progress, commits, current step, plan/code review iterations & last scores                    |
| `reports/`          | Generated reports (context.md, plan.md, review.md, step-N-code-review.md, verify-report.md, pr.md) |
| `logs/`             | Operation logs                                                                                     |

### Legacy step status lifecycle

```
pending → coded / verified → committed
   ↑________↓
 (step check failed: fix and rerun vibe code)
```

- `pending`: Step not yet started
- `coded`: `vibe code` ran and no check command applied (for example a docs-only step with a `{files}` lint); committing is unlocked
- `verified`: `vibe code` ran and the step check passed; committing is unlocked
- `reviewed`: The optional `vibe code-review` passed; committing is unlocked
- `committed`: Changes committed to git
- `failed`: Step failed (can be retried)

### Legacy task status lifecycle

```
initialized → context_ready → planned ⇄ reviewing → plan_approved → coding ⇄ code_review → verifying → pr_ready
                                  ↑__________________|
                          (loop back when uncertainty is too high)
```

- `planned`: A plan exists but has not been approved by review
- `reviewing`: Plan is being reviewed; transitions to `plan_approved` (low uncertainty) or back to `planned` (needs refinement)
- `plan_approved`: Uncertainty is low enough; execution (`vibe code`) is unlocked. `vibe fix` also returns a `failed`, `verifying`, or `pr_ready` task here
- `coding`: A step is being implemented, or a step passed code review and is ready to commit
- `code_review`: A step's diff is awaiting/undergoing code review; committing is blocked until it passes

---

## Configuration

Vibe-cli config is stored in `<state dir>/config.json` (see [State Management](#state-management)). It is created on first run. Key settings:

```json
{
	"branchPattern": "feat/{jiraKey}",
	"commitPattern": "feat({jiraKey}): {message}",
	"baseBranch": "main",
	"jira": {
		"provider": "auto",
		"allowedPrefixes": ["PROJ"]
	},
	"figma": {
		"provider": "figma-mcp"
	},
	"github": {
		"provider": "github-mcp",
		"repository": "owner/repo"
	},
	"planning": {
		"minSteps": 3,
		"maxSteps": 7,
		"maxFilesPerStep": 12
	},
	"verify": {
		"stepCommands": ["<pm> exec eslint {files}"],
		"taskCommands": ["<pm> lint", "<pm> typecheck", "<pm> test"]
	},
	"review": {
		"uncertaintyThreshold": 0.2,
		"maxIterations": 3
	},
	"codeReview": {
		"riskThreshold": 0.25,
		"maxIterations": 3,
		"maxInsertions": 1000,
		"maxFileLines": 300
	}
}
```

**Heuristic plan review settings (`review`)**

In strict mode, `vibe review` produces diagnostic output. An accepted independent result approves the plan.

- `uncertaintyThreshold`: The plan is approved when `uncertaintyScore <= threshold`. Lower it to demand a more certain plan (more loop iterations); raise it to be more permissive.
- `maxIterations`: Safety cap on the plan → review loop. Unresolved uncertainty at the limit requires a human decision.

**Code review settings (`codeReview`):**

- `riskThreshold`: The diff passes when `riskScore <= threshold`. Lower it to be stricter about over-engineering.
- `maxIterations`: Safety cap on repeated `vibe code-review` runs. At the limit, stop automatic retries if risk still exceeds the threshold. Resolve the findings and rerun step checks before reviewing again.
- These settings drive the optional `vibe code-review`; the branch review sub-agent applies the same limits.
- `maxInsertions`: Total inserted code lines above this is flagged as too large a step.
- `maxFileLines`: A code file that this step creates or grows past this many lines must be split when it has a clear split boundary (see the single-file size rule above).
- Tests and docs are not counted by `maxInsertions` or `maxFileLines`. The number of new files in a step is not limited.

---

## Error Handling

| Error Code               | Meaning                                                                                                                                                      | Resolution                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `INVALID_JIRA_KEY`       | Jira key doesn't match `jira.allowedPrefixes`                                                                                                                | Use `<PREFIX>-<NUMBER>` from config, or add the prefix there                                                     |
| `TARGET_NOT_CONFIRMED`   | Cross-repo issue started without confirming the write repo                                                                                                   | Re-run `vibe start <KEY> --confirm-target` and pass `--source` for the reference repo                            |
| `GIT_DIRTY_WORKTREE`     | Uncommitted changes exist                                                                                                                                    | Inspect the existing changes and preserve them before continuing                                                 |
| `BRANCH_ALREADY_EXISTS`  | Feature branch already exists                                                                                                                                | Use `vibe resume` for the existing task                                                                          |
| `PLAN_NOT_FOUND`         | No plan exists for the task                                                                                                                                  | Run `vibe plan` first                                                                                            |
| `PLAN_INVALID`           | The `vibe plan --from` file does not match the plan format, or a check command in it (or in `vibe scope --verify`) runs a package script that does not exist | Fix the fields or commands listed in the error and rerun                                                         |
| `STEP_NOT_FOUND`         | Step number not in plan                                                                                                                                      | Check plan with `vibe show`                                                                                      |
| `STEP_ALREADY_COMMITTED` | Step was already committed, or `vibe plan` ran after a commit                                                                                                | Move to the next step; add later work with `vibe fix`                                                            |
| `STEPS_NOT_COMMITTED`    | `vibe verify` or `vibe pr` ran with uncommitted steps                                                                                                        | Finish each open step through `vibe code` and `vibe commit`                                                      |
| `TASK_NOT_VERIFIED`      | `vibe pr` ran before the task reached `pr_ready`                                                                                                             | Run `vibe verify` until it passes                                                                                |
| `DIFF_OUT_OF_SCOPE`      | Changed files outside the whole plan's scope, or too many code files                                                                                         | Confirm scope with lead and preserve unrelated changes                                                           |
| `PLAN_NOT_APPROVED`      | Tried to execute before the plan was approved                                                                                                                | Resolve open questions and complete the applicable plan review                                                   |
| `STEP_NOT_CHECKED`       | Tried to commit a step before `vibe code` passed for it                                                                                                      | Run `vibe code <JIRA_KEY> --step <N>` and fix until it passes                                                    |
| `CODE_REVIEW_NOT_PASSED` | `vibe done` stopped because its code review did not pass                                                                                                     | Fix the findings in `step-<N>-code-review.md`, then rerun `vibe done`                                            |
| `VERIFY_FAILED`          | Verification commands failed                                                                                                                                 | During a step, fix the code and rerun `vibe code`. After all steps are committed, add a fix step with `vibe fix` |
| `STATE_CORRUPTED`        | Internal state inconsistency                                                                                                                                 | Inspect retained evidence and follow the recovery action. Cleanup requires an explicit request                   |
| `JIRA_FETCH_FAILED`      | Cannot fetch Jira issue                                                                                                                                      | Check Jira connectivity and permissions                                                                          |
