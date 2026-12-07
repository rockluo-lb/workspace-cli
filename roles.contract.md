# Portable team role contract

Contract version: **1.0.0**. Delivery stage: **M1 implementation — opt-in CLI gates and a host-neutral dispatch protocol; live acceptance pending**.

This document is the source of truth for the portable role responsibilities and for how any agent host runs them. The executable data contracts are `src/core/contracts/brief-schema.ts` and `src/core/contracts/role-result-schema.ts`. Tasks started with `--issue` use the portable workflow. Existing tasks and starts without that option retain the legacy workflow in `skill.md`; those runs do not satisfy this contract.

The contract binds to no agent product and needs no runtime configuration. Any host that offers the capabilities in [Host requirements](#host-requirements) can run it; product tool names, model names and effort levels are the host's own business and never appear in vibe state.

## Invariants

- The host's main session is lead. Only lead asks the user questions and commits. Coding never performs the independent branch review.
- The CLI owns state transitions, scope checks, verification execution, brief assembly and persisted artifacts. Agents supply judgments and code changes; the host only creates, messages, waits for and stops workers.
- A dispatched role starts without the lead's conversation or another role's history. It receives one versioned brief and may read the code, diff and source snapshots referenced by that brief. Additional context must be captured as a sourced supplement (`vibe context KEY --add-material`) before it becomes a handoff input.
- Every attempt retains its inputs, outputs and provenance. Replay means reproducing the material and gate decisions, not identical model reasoning or generated code.
- One active sub-agent at a time in the shared worktree. A timed-out session must stop before a replacement starts.
- Lead does not write feature code. The one exception is `vibe tweak`: a change of at most 3 files and 40 lines that the CLI checks, commits and records as a step. A tweak invalidates the previous branch review and verification like any other change.

## Roles

`handoff` names a logical recipient, not a product-specific messaging API. All sub-agent results go to lead, which decides the next action. Preparation (`context`, `plan`, plan review) belongs to lead in this four-role contract; it is not an additional role.

```yaml
version: 1.0.0
roles:
    - role: lead
      responsibility: Own user decisions, prepare the plan, dispatch roles and advance the task.
      brief: lead brief; task-level step is null; reportPath is the result destination.
      outputs: [decisions, artifactPaths, verdict, nextRole, reportPath, openQuestions]
      gates: [target-confirmation, plan-approval, scope, checked-step-before-commit, branch-review, task-verification]
      handoff: ['@coding', '@branch-review', '@verify', user]
      forbidden: [feature-code-edits-beyond-tweak, self-review, bypassing-gates, automatic-remote-PR-publication]
    - role: coding
      responsibility: Implement exactly one approved step and run its simple checks.
      brief: coding brief; step contains the approved scope and checks; reportPath is the result destination.
      outputs: [step, changedFiles, checks, verdict, handoffPath, reportPath, openQuestions]
      gates: [plan-approval, step-scope, step-check]
      handoff: ['@lead']
      forbidden:
          [asking-user-directly, commit, git-write-commands, independent-branch-review, learn, task-level-verification]
    - role: branch-review
      responsibility: Independently review the committed branch changes since the last passing review against the task and project rules.
      brief: branch-review brief; step is null; steps, reviewBaseSha and immutable diff endpoints cover the changes to review.
      outputs: [baseSha, headSha, findings, verdict, reportPath, openQuestions]
      gates: [all-steps-committed, distinct-coding-session, current-diff, no-must-fix-findings]
      handoff: ['@lead']
      forbidden: [asking-user-directly, code-edits, commit, reusing-coding-session]
    - role: verify
      responsibility: Run task verification and identify required checks that were omitted.
      brief: verify brief; step is null; commands specify task verification; reportPath is the result destination.
      outputs: [headSha, commands, missingCommands, verdict, reportPath, openQuestions]
      gates: [all-steps-committed, current-branch-review-pass, current-code-version, required-commands-pass]
      handoff: ['@lead']
      forbidden: [asking-user-directly, code-edits, commit, treating-skipped-checks-as-pass]
```

Each result also carries `contractVersion`, `runId`, `attemptId`, `jiraKey`, `sessionId` and `briefHash`. Review `findings` are must-fix items, each identifying its file, step, problem and suggested change. Nonblocking commentary may be kept in the report. Failure and blocked results still return the report destination and open questions, including when checks could not run.

`checks` (coding) and `commands` (verify) list each command with its exit code. `stdout` and `stderr` are optional: the CLI keeps the full output of its own runs in the attempt's `checks-*.json`, and acceptance compares command and exit code against that record.

## Context and brief semantics

- `step` is an object for coding and `null` for task-level roles. Lead and branch review receive `steps`; verify receives `commands`.
- `reportPath` inside a brief is the **role result destination**, not the brief's own path. The current legacy CLI uses `BriefResult.reportPath` for the Markdown brief path; hosts must not conflate the two.
- `contextPath` points to the retained context snapshot. `contextSources[]` identifies each included source by ID, kind, original reference, snapshot path and content hash. Rules, lessons, decisions and handoffs reference these IDs. An empty source list is valid only if those sections are empty.
- Required project rules are included deterministically and cannot be removed by retrieval ranking or token-budget trimming. Conflicting requirements are returned to lead.
- Lessons must already be approved and applicable to the workspace before assembly. Retrieval never approves a lesson. Source hashes describe the exact retained material, not a mutable URL alone.
- The root, base SHA and head SHA describe the repository snapshot. `diffRange` must resolve to the declared endpoints; M1 validates this against Git rather than trusting agent text.
- Branch review is incremental. `reviewBaseSha` is the head of the last passing review when that commit is still in the branch history, otherwise the task base. The review covers `reviewBaseSha..HEAD`, and its result must report that range.
- Lead is the exception to conversation isolation: it receives user messages and records decisions. The dispatched roles receive only the assembled inputs and their own current attempt's observations.
- Each attempt normally uses a fresh worker. A coding worker may be reused for a later attempt of the **same step**, so a retry keeps what it learned about that step. Branch review and verify always use fresh workers, and no session ever serves two different roles or steps.
- Host system instructions and automatically loaded policies cannot be erased by this SOP. Portable task inputs can be identical without claiming identical entire model contexts.

## Host requirements

The protocol is host-mediated dispatch plus CLI artifact validation; the CLI itself does not spawn agents. A host can run portable tasks when it can:

- **Create a worker with clean context**: no inherited lead conversation.
- **Identify the worker**: give lead a stable session or agent ID before the worker starts task work.
- **Message the worker**: send the brief after registration.
- **Wait for and stop the worker**: wait until it finishes, and interrupt it on timeout or failure.
- **Share the worktree**: let the worker read and, for coding, edit the repository.

If any capability is missing, stop and report it; do not emulate independent roles inside the lead session. Tool permissions are SOP restrictions unless the host can enforce them; a session ID passed to the CLI is an audit identifier, not an authenticated identity.

## Dispatch and return

For each coding step, then branch review, then verify:

1. Lead runs `vibe brief KEY --role ROLE [--step N]` and keeps the `attemptId`, `briefHash`, `jsonPath` and Markdown `reportPath`. The brief's own `reportPath` is the worker's report destination.
2. Lead creates a worker with clean context. Its first instruction is to **wait for the brief before reading task files, running commands or editing**. This handshake gives lead the worker ID without allowing task work before registration.
3. Lead runs `vibe dispatch KEY --attempt ID --session WORKER_ID`. This reserves the active role. If registration fails, stop the waiting worker and send it nothing.
4. Lead sends the worker the brief JSON path, hash and report destination, plus the instruction to read the role contract snapshot referenced in `contextSources`.
5. Lead waits. The worker follows its brief, writes its Markdown report and returns JSON matching `role-result-schema.ts`. Coding runs `vibe code` and `vibe handoff`; verify runs `vibe verify`.
6. Lead saves the returned JSON outside the business worktree and runs `vibe result KEY --from /absolute/result.json`. The CLI validates the schema, identity, artifact existence, input hash and current code snapshot. Only a passing accepted result authorizes the next phase.
7. Lead follows the result: ask unresolved questions, append a step, dispatch the next role, or commit a checked coding step with `vibe commit`. Any repair invalidates the previous branch review and verification for the old diff; the next review covers only the new changes.

When a task is interrupted, `vibe resume KEY` names the active worker or the next missing gate.

## Failure

- Host failures, unavailable sessions and timeouts are never passing results. Stop the worker first, confirm it has stopped, then run `vibe dispatch-cancel KEY --stopped`. Its attempt artifacts are retained; build a new brief for the next attempt. If the worker left changes, lead arranges their recovery before a clean-worktree attempt; nothing is discarded automatically.
- Do not run auto-fixing lint in a read-only verify worker. If configured verification changes the tree, the result is rejected; lead routes the repair through coding and repeats review and verification.
- `vibe pr` emits a local draft. Nothing in this contract pushes a branch or publishes a remote PR.

## Changes after the plan

- `vibe fix KEY --message … [--type fix|refactor|style]` appends a follow-up step inside the approved scope.
- `vibe extend KEY --message … [--type feat]` appends a step that widens the scope; the task returns to `planned` and must pass `vibe review` again before coding.
- `vibe tweak KEY --message …` is lead's small-change path described in the invariants.
- `vibe sync KEY` records commits made on the task branch outside vibe (for example while addressing PR comments) and reopens branch review and verification, so task state matches the branch again.
- `vibe context KEY --add-material file.json` adds material retrieved after start, such as a design delivered mid-task.

## Enforcement and migration boundary

M0 schema validation rejects unknown fields, unsupported versions, missing role-specific data, duplicate/dangling source IDs and contradictory passing results. It does not authenticate an agent, inspect Git, read artifacts or enforce tool permissions.

Portable tasks implement the following CLI checks and retain per-attempt artifacts. Host identity and permissions remain declared rather than authenticated:

- Validate real external input; a synthetic Jira issue is not a real end-to-end task.
- Persist dispatch/result identities and distinguish coding from review sessions. Enforce role permissions where the host supports them; a shared unrestricted shell cannot be secured by prompt text alone.
- Require a passing branch review for the current diff before verification and a current verification before PR draft generation. Update resume guidance accordingly.
- Compare executed verification commands with the required command set; schema success alone does not establish coverage. Unit-test commands run only the test files added or modified on the branch.
- Preserve each attempt's brief, sources, results and command outputs instead of overwriting historical reports. Validate actual snapshot hashes.
- Preserve CLI scope/state safeguards and lessons approval behavior. Keep `vibe pr` as local draft generation unless separately authorized and implemented.

M0 delivered the contract and schemas. M1 now includes opt-in double-format briefs, retrieved-input import, registered host dispatch, results and current-code gates. The full M1 milestone is not accepted until a run in a real agent host on a real Jira task produces a trace. RAG retrieval remains a later milestone.
