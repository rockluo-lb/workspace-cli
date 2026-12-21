# Command reference

Use `vibe COMMAND --help` for flags. Lead runs commands in the target project and handles user questions in chat. Pipe workflow JSON on stdin with `-` or write only to the assigned paths from Vibe.

The JSON flags `--issue -`, `--add-material -` and `--from -` read stdin. Alternatively, substitute the exact absolute path returned for the input. Use the intake path for the issue, planDraftPath for plan, amendmentPath for plan --amend, materialPath for context and resultDraftPath for the active attempt only. Attachments and screenshots retain their own import commands. Use `--host NAME` or `VIBE_HOST` for optional host attribution. Never include the host in a filename.

## Intake and decisions

1. Read `vibe skill` and run `vibe resume KEY`. Use `vibe show KEY --files` to locate task records.
2. On `TASK_NOT_INITIALIZED` run `vibe start KEY --issue -`. The CLI takes Lead's ID from `CODEX_THREAD_ID`, `CODEX_SESSION_ID` or `CLAUDE_CODE_SESSION_ID`. Supply `--lead-session ID` when needed. Use `--base REF` for a specified base, `--group ID` for shared decisions, and `--confirm-target` for a confirmed migration target. Use `--source PATH` for its read-only reference.
3. At start, `--enable-skill ID` selects a packaged skill. `--skill PATH` and `--verify-skill PATH` accept absolute paths for shared and verification-only instructions. Each flag is repeatable.
4. Without an explicit base, ask which branch to use after registration and run `vibe base KEY --base BRANCH`. Context runs automatically unless deferred with `--no-context`. Retry `vibe context KEY` after a failure. Use `--add-material -` for retrieved material containing `reference` and `content`. Review any changed scope before continuing.
5. Run `vibe plan KEY --from -` with a JSON draft. Include `steps` with titles, `expectedFiles` and `acceptanceIds` covering every criterion from context. Use `verifyCommands` for focused step checks. Use `vibe review KEY` if diagnostics were deferred.
6. For pending decisions run `vibe decision KEY`, ask the user, then record explicit approval using `vibe decision KEY --approve APPROVAL_ID --reply "EXACT USER ANSWER"`. If the approval ID changed, inspect the new request and ask again. For changes, revise the draft. Respect a stop request.

## Dispatch and delivery

Create or resume a waiting worker before `vibe dispatch KEY --role ROLE --session ID`. For coding add `--step N`. Optionally preview `vibe brief KEY --role ROLE` and register it with `vibe dispatch KEY --attempt ATTEMPT_ID --session ID`. Send the registered brief, wait for the report and use `vibe finish KEY --from -` for coding and import other results with `vibe result KEY --from -`. The [role contract](../../../teams/delivery/roles.contract.md) defines the JSON and evidence.

| Role | Action after dispatch |
| --- | --- |
| `plan-review` | Check scope, requirements and acceptance coverage. Return unresolved findings to Lead for revision. |
| `coding` | Edit only the approved step. Run `vibe code KEY --step N --handoff "Summary"`. With `--manual-handoff` run `vibe handoff KEY --step N --text "Summary"` separately. Recover interrupted commits via `vibe commit KEY --step N`. |
| `branch-review` | Reuse the plan reviewer. Check the committed diff range and report findings, coverage and unreviewed areas. |
| `verify` | A separate worker runs `vibe verify KEY` and returns results and acceptance evidence. Lead prepares the local draft with `vibe pr KEY` after acceptance. After an external blocker clears, resume the indicated independent verifier with a fresh dispatch. Use `vibe verify KEY --resume-checks` only when the command environment and dependencies are unchanged. Otherwise run full checks. For explicit verify reuseCandidates after repairs, or when checks are reused after a blocker, list previously passed IDs in optional reuseAcceptanceIds only after confirming unchanged environment, data, permissions, design and evidence. Omit those IDs from acceptance. Submit fresh acceptance evidence for everything else. |

After a lost worker stops, cancel its active dispatch with `vibe dispatch-cancel KEY --stopped`. Replace a lost reviewer with `vibe reviewer-replace KEY --session ID --reason TEXT --stopped`. Preserve unfinished edits. Follow `vibe resume KEY`.

## Changed scope and repairs

- For a clean, idle task use `vibe scope KEY --step N --file PATH` to expand scope or `--verify COMMAND` to replace commands. Repeat flags as needed or supply one path per line via `--files-from FILE`.
- After committed steps use `vibe fix KEY --message TEXT --file PATH [--acceptance ID]`. For a local repair Lead edits directly or resumes the existing Dev, then runs `vibe fix KEY --finish FIX-001 --note "CHINESE EVIDENCE"`. Only use `--failed-acceptance ID` when a defined criterion failed. Follow the returned action. Use `vibe extend KEY` for new scope and review changed requirements before editing.
- Use `vibe plan KEY --amend --from -` for requirement revisions and shared impacts. Preserve committed steps and obtain fresh review and verification.
- `vibe memory recall --role lead --query TEXT` retrieves relevant local evidence. `vibe learn KEY` records lessons after delivery. Treat memory as historical context only.

## Optional records

### `vibe estimate <JIRA_KEY> --without-ai <h> --with-ai <h> --confidence low|medium|high [--role dev|qa] [--assumption <text>]`

**Purpose:** Record the engineer's two estimates for a role: working without AI and working with AI, plus confidence and assumptions. Collect estimates when requested.

- The first estimate per role is the original and is never overwritten. When the scope changes (for example after `vibe extend`), record a revision with `--revise --reason <why>`
- An original recorded after implementation started is kept but marked, and the task does not count toward team saving rates
- The command reports the estimated saving (without AI minus with AI). It is an expectation, not a measured saving

### `vibe close <JIRA_KEY> --actual <hours|na> [--role dev|qa] [--variance <reason>] [--note <text>] [--skill <name>] [--mode none|assisted|agent-led] [--agent-minutes <n>]`

**Purpose:** Record the actual human working hours for a role when the task is done (usually after `vibe pr`), then write the productivity record.

- `--actual na` records that the user cannot give reliable hours. Never reconstruct hours from memory or from agent timings
- When actual hours differ from the latest AI-assisted estimate by more than 20%, at least one `--variance` reason is required: `requirement-change`, `technical-complexity`, `legacy-code`, `ai-output-quality`, `integration-environment`, `rework-defects`, `estimation-error`, `other` (needs `--note`)
- `--skill` lists the AI skills used besides vibe-workflow. `--agent-minutes` is only for hosts that do not record worker timings; Vibe computes agent time from dispatch to acceptance

### `vibe report [<JIRA_KEY>] [--all]`

**Purpose:** Write the productivity record as JSON and CSV: `reports/productivity-record.{json,csv}` for one task, or `reports/productivity-records.{json,csv}` in the workspace state directory for every task with `--all`.

- CSV columns follow the engineering framework's effort record: Jira key, phase, role, both estimates, actual hours, AI usage mode, skills, confidence, variance reason, plus elapsed phase time, agent execution hours and data completeness
- Phase elapsed time comes from the task's status changes. It is wall-clock time, not working hours
- Agent execution time is reported separately and never counted as human hours
- Data completeness is `complete` (every estimated role has actual hours), `partial` or `missing`. Only complete records with an original estimate made before implementation are marked `eligibleForSavingRate`
- Rework signals: follow-up `fix` steps, scope extensions, plan review rounds, failed verifications and branch review rounds
- A grouped ticket is reported once, with a `Repository` column naming each member; see [`vibe group`](#vibe-group-jira_key---join-id)

### `vibe group <JIRA_KEY> [--join <id>]`

**Purpose:** Keep one ticket consistent across the repositories it touches. Each repository still has its own vibe task, branch, plan, steps, review and PR; the group shares what belongs to the ticket.

- `--join <id>` puts an already started task into the group (created on first use; one group covers one Jira key). Its own estimate moves to the group, or is dropped with a warning when the group already has one, so the ticket is never estimated twice
- Without `--join`, it exchanges decisions with the group and lists every member repository with its branch, base, status and commit count. Run it before planning in a repository that joined later, and before `vibe review` when another repository answered new questions
- `vibe plan` in a grouped task does the same exchange automatically: decisions recorded in this plan are added to the group, and the group's answers fill questions this plan has not answered. When this plan answers a question differently, the plan keeps its answer and the result warns about the conflict. Ask the user which answer is right for the ticket instead of picking one
- `vibe estimate` in a grouped task records the ticket's estimate on the group. A second original estimate from another repository is refused; record a change with `--revise --reason <why>`
- `vibe close` records each repository's own actual hours. The variance check compares the sum across the group with the estimate once every repository has reported
- `vibe report` in any member writes the ticket-level record (the group's estimate against the summed hours, every repository's phases); `vibe report --all` lists a grouped ticket once and warns about tickets started in other workspaces without a group

### `vibe abort <JIRA_KEY>`

Abort a task. It can be restarted with `vibe start`.

---

### `vibe clean [--force]`

Clear this workspace's local vibe state only when requested. Source files, branches, and remotes are unaffected, and `~/.vibe/lessons.json` is kept because lessons are shared across repositories.

Without `--force` it is a dry run: it prints the state directory and its top-level entries and deletes nothing. With `--force` it removes `<state dir>/workspaces/<repo>-<hash>/` only, not the whole `~/.vibe` root, so other repositories and the shared lessons survive.

## vibe retro KEY

Use after rework or a blocked check. Read reports/retro.md for recorded failures and recurring findings. Compare the original attempts before proposing a type, lint or workflow check. This command leaves memory and project rules unchanged.
