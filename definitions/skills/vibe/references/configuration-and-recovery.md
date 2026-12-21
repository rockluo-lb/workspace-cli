# Configuration and recovery

Run `vibe resume KEY` and follow its next action. See the [role contract](../../../teams/delivery/roles.contract.md) for dispatch recovery.

## State Management

Vibe-cli keeps all state outside the repository, at `~/.vibe/`. Vibe manages this per-user directory across hosts. Never locate task records through private agent stores or host-specific filenames. Shared conventions live at `~/.vibe/lessons.json`. Each repository has its own directory under that:

`~/.vibe/workspaces/<repo>-<hash>/`

- `<repo>` is the lowercased repository folder name; `<hash>` is the first 12 hex characters of the SHA-1 of the repository's absolute path
- Setting `VIBE_STATE_ROOT` replaces `~/.vibe` with that directory. Tests use it to keep runs isolated
- Run `vibe show KEY --files` to find the task records.
- A `.vibe/` directory inside a repository is legacy and no longer used. It is not `~/.vibe`
- The first `vibe start` in a repository also initializes the root: it checks whether `~/.vibe` exists and creates it only when missing. An existing root is never emptied or replaced, so the Jira-named task directories already inside it survive; later starts just reuse it. A path occupied by a file fails with `STATE_ROOT_INVALID` instead of being overwritten

The workspace uses `<state dir>/config.json`. Tasks live under `<state dir>/tasks/<JIRA_KEY>/` with `attempts/` for workers and `history/<runId>/` for plans, definitions and diagnostics.

| File                | Content                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `issue-import.json` | Retained Jira snapshot and additional materials |
| `plan-draft.json`, `amendment.json`, `materials.json` | Assigned inputs. Drafts are never proof of acceptance. |
| `attempts/<id>/result-draft.json` | Exact worker input for the current attempt |
| `attempts/<id>/receipt.json` | Accepted worker result |
| `host-usage.json` | Optional host attribution and tool usage, independent of task recovery |
| `issue.json`        | Jira issue data                                                                                    |
| `links.json`        | External links (Figma, Confluence)                                                                 |
| `repo-context.json` | Local repo analysis                                                                                |
| `plan.json`         | Execution plan with step statuses                                                                  |
| `progress.json`     | Task progress, commits, current step, plan/code review iterations & last scores                    |
| `reports/`          | Generated reports (context.md, plan.md, review.md, plan-check.md, verify-report.md, pr.md) |
| `logs/`             | Operation logs                                                                                     |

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

`vibe review` produces diagnostic output. An accepted independent result approves the plan.

- `uncertaintyThreshold`: The local diagnostic passes when `uncertaintyScore <= threshold`. Lower it to demand a more certain plan (more loop iterations); raise it to be more permissive.
- `maxIterations`: Safety cap on the plan → review loop. Unresolved uncertainty at the limit requires a human decision.

---

## Error Handling

| Error Code               | Meaning                                                                                                                                                      | Resolution                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `INVALID_JIRA_KEY`       | Jira key doesn't match `jira.allowedPrefixes`                                                                                                                | Use `<PREFIX>-<NUMBER>` from config, or add the prefix there                                                     |
| `TARGET_NOT_CONFIRMED`   | Cross-repo issue started without confirming the write repo                                                                                                   | Re-run `vibe start KEY --issue - --confirm-target` and pass `--source` for the reference repo                            |
| `GIT_DIRTY_WORKTREE`     | Uncommitted changes exist                                                                                                                                    | Inspect the existing changes and preserve them before continuing                                                 |
| `BRANCH_ALREADY_EXISTS`  | Feature branch already exists                                                                                                                                | Use `vibe resume` for the existing task                                                                          |
| `PLAN_NOT_FOUND`         | No plan exists for the task                                                                                                                                  | Run `vibe plan KEY --from -` first                                                                                            |
| `PLAN_INVALID`           | The `vibe plan --from` file does not match the plan format, or a check command in it (or in `vibe scope --verify`) runs a package script that does not exist | Fix the fields or commands listed in the error and rerun                                                         |
| `STEP_NOT_FOUND`         | Step number not in plan                                                                                                                                      | Check plan with `vibe show`                                                                                      |
| `STEP_ALREADY_COMMITTED` | Step was already committed, or `vibe plan` ran after a commit                                                                                                | Move to the next step; add later work with `vibe fix`                                                            |
| `STEPS_NOT_COMMITTED`    | `vibe verify` or `vibe pr` ran with uncommitted steps                                                                                                        | Finish each open step through `vibe code` and `vibe commit`                                                      |
| `TASK_NOT_VERIFIED`      | `vibe pr` ran before the task reached `pr_ready`                                                                                                             | Follow `vibe resume KEY` and collect the verification result                                                                                |
| `DIFF_OUT_OF_SCOPE`      | Changed files outside the whole plan's scope, or too many code files                                                                                         | Confirm scope with lead and preserve unrelated changes                                                           |
| `PLAN_NOT_APPROVED`      | Tried to execute before the plan was approved                                                                                                                | Resolve open questions and complete the applicable plan review                                                   |
| `STEP_NOT_CHECKED`       | Tried to commit a step before `vibe code` passed for it                                                                                                      | Run `vibe code <JIRA_KEY> --step <N>` and fix until it passes                                                    |
| `CODE_REVIEW_NOT_PASSED` | A current branch review is missing | Dispatch branch review and resolve outstanding findings before verification. |
| `VERIFY_FAILED`          | Verification commands failed                                                                                                                                 | During a step, fix the code and rerun `vibe code`. After all steps are committed, add a fix step with `vibe fix` |
| `STATE_CORRUPTED`        | Internal state inconsistency                                                                                                                                 | Inspect retained evidence and follow the recovery action. Cleanup requires an explicit request                   |
| `JIRA_FETCH_FAILED`      | Cannot fetch Jira issue                                                                                                                                      | Check Jira connectivity and permissions                                                                          |
