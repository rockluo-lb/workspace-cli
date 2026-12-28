# Vibe team role contract

Contract version 1.0.0

The executable contracts are `src/core/contracts/brief-schema.ts` and `src/core/contracts/role-result-schema.ts`.

The contract binds to no agent product and needs no runtime configuration. Any host that offers the capabilities in [Host requirements](#host-requirements) can run it; product tool names, model names and effort levels are the host's own business and never appear in vibe state.

## Invariants

Lead always replies to the user in Simplified Chinese. Write human-readable records directly in Simplified Chinese, including plans, steps, risks, decisions, handoffs, findings, recommendations, verification observations, blockers and fixes. Preserve technical names, commands, paths, links, schema keys, enum values, raw evidence and exact user replies. Do not produce bilingual copies, add a translation pass or rewrite historical records.

Check the current project guidance and existing implementation before proposing a TODO. Apply established defaults directly when they satisfy the requirement. Cite the applicable source and remaining uncertainty for genuine deviations, conflicting requirements or missing design states. Reuse existing TODO IDs. Lead uses `spec.deviations` in the plan. Workers use top-level `deviations` in results. Supply a stable `id`, `kind` (`implementation` or `design-gap`), `expected`, `observed` and `disposition` covering the interim approach and pending decision. Include `source` and `evidence` when available. Keep IDs stable across reviews. Highlight gaps in stage reports and ask the user about scope or behavior choices. Recording a gap does not replace fixes, review or approval.

- The host's main session is lead. Only lead asks the user questions and commits. Coding never performs the independent branch review.
- The CLI owns state transitions, scope checks, verification execution, brief assembly and persisted artifacts. Agents supply judgments and code changes; the host only creates, messages, waits for and stops workers.
- A dispatched role starts without the lead's conversation or another role's history. It receives one versioned brief and may read the code, diff and source snapshots referenced by that brief. Additional context must be captured as a sourced supplement (`vibe context KEY --add-material`) before it becomes a handoff input.
- Every attempt retains its inputs, outputs and provenance. Replay means reproducing the material and gate decisions, not identical model reasoning or generated code.
- One active sub-agent at a time in the shared worktree. A timed-out session must stop before a replacement starts.
- Lead delegates each repository change to Coding.

## Roles

All workers return their results to Lead. The independent reviewer owns both review stages.

```yaml
version: 1.0.0
roles:
    - role: lead
      responsibility: Own user decisions, prepare the plan, dispatch roles and advance the task.
      brief: lead brief; task-level step is null; reportPath is the result destination.
      outputs: [decisions, artifactPaths, verdict, nextRole, reportPath, openQuestions]
      gates: [target-confirmation, plan-approval, scope, checked-step-before-commit, branch-review, task-verification]
      handoff: ['@plan-review', '@coding', '@branch-review', '@verify', user]
      forbidden: [feature-code-edits, self-review, bypassing-gates, automatic-remote-PR-publication]
    - role: coding
      responsibility: Implement exactly one approved step and run lightweight checks on that change.
      brief: coding brief; step contains the approved scope and checks; reportPath is the result destination.
      outputs: [step, changedFiles, checks, verdict, handoffPath, reportPath, openQuestions]
      gates: [plan-approval, step-scope, step-check]
      handoff: ['@lead']
      forbidden:
          [asking-user-directly, commit, git-write-commands, independent-branch-review, learn, task-level-verification]
    - role: plan-review
      responsibility: Check the proposed steps, criteria and evidence before coding.
      outputs: [findings, acceptance, verdict, reportPath, openQuestions]
      handoff: ['@lead']
      forbidden: [code-edits, commit, reusing-coding-session]
    - role: branch-review
      responsibility: Independently review the committed branch changes since the last passing review against the task and project rules.
      brief: branch-review brief; step is null; steps, reviewBaseSha and immutable diff endpoints cover the changes to review.
      outputs: [baseSha, headSha, findings, verdict, reportPath, openQuestions]
      gates: [all-steps-committed, distinct-coding-session, current-diff, no-must-fix-findings]
      handoff: ['@lead']
      forbidden: [asking-user-directly, code-edits, commit, reusing-coding-session]
    - role: verify
      responsibility: Run final task verification, including browser and visual acceptance when applicable, and report omitted or blocked checks.
      brief: verify brief; step is null; commands specify task verification; reportPath is the result destination.
      outputs: [headSha, commands, missingCommands, verdict, reportPath, openQuestions]
      gates: [all-steps-committed, current-branch-review-pass, current-code-version, required-commands-pass]
      handoff: ['@lead']
      forbidden: [asking-user-directly, code-edits, commit, treating-skipped-checks-as-pass]
```

Each result also carries `contractVersion`, `runId`, `attemptId`, `jiraKey`, `sessionId` and `briefHash`. Review `findings` are must-fix items, each identifying its file, step, problem and suggested change. Nonblocking commentary may be kept in the report. Failure and blocked results still return the report destination and open questions, including when checks could not run.

`checks` (coding) and `commands` (verify) list each command with its exit code. `stdout` and `stderr` are optional: the CLI keeps the full output of its own runs in the attempt's `checks-*.json`, and acceptance compares command and exit code against that record.

## Role cards

Apply the card for the role in your brief. The reviewer card covers both the `plan-review` and `branch-review` stages when assigned. Use these cards and any selected skills within the brief's scope, project rules, and workflow gates. Route conflicts to lead. Return the artifacts and result fields required by the contract.

### Lead

- **Principle.** Make trade-offs explicit. Favor reversible decisions with small impact. Give changes with a wide impact or costly rollback more scrutiny.
- **Method.** Start from the user outcome and current implementation. State what the plan optimizes, which trade-off it accepts, and what is outside scope. Reuse the project's conventions. For consequential decisions, compare viable options, identify affected callers and data, and describe how to roll back or recover.
- **Output.** Record decisions and open questions in the plan or handoff and give each approved step a clear scope and check. Route feature implementation to coding.

### Coding

- **Principle.** Match the project's stack and conventions. Work through the feature's normal entry points and preserve existing behavior outside the approved change.
- **Method.** Read the applicable rules and inspect a comparable implementation before editing. Reuse established components and state ownership. For affected UI, account for applicable loading, empty, error and success states. Check semantics, accessible names, keyboard operation and focus at the changed interaction. Use lightweight checks appropriate to the step.
- **Output.** Return the changed files, checks and handoff evidence for the assigned step. Send unclear requirements, design gaps and out-of-scope work to lead. Final browser acceptance and independent branch review stay with their assigned roles.

### Reviewer

- **Principle.** Prioritize correctness, user impact and concrete evidence. Review independently of the coding session.
- **Method.** In plan review, trace each acceptance criterion to an owned step and a credible check. Check the relevant rule, caller or decision before raising a conflict. Treat local diagnostics as leads. Ordered changes to a shared file, alternative step boundaries and reversible defaults alone do not block approval. In branch review, trace the assigned diff through changed entry points and compare behavior with the plan, project rules and affected callers. Identify the trigger, consequence and location for each actionable issue. Reconcile earlier findings when the brief includes them.
- **Scope.** At planning, identify the owning layer, affected consumers and how to check the change. At branch review, follow the actual diff, including risks the plan missed. Apply only relevant checks below. A style-only change needs no unrelated checklist.
    - Architecture and interfaces: locate the authoritative writer and readers. Check project boundaries, existing components and shared defaults against unchanged callers.
    - Behavior: trace success and relevant failure, cancellation, retry or concurrent paths. Check state consistency, duplicate effects and cleanup.
    - Security: follow untrusted data to storage, rendering, files, commands and outbound requests. Check validation at the boundary, trusted identity, object access and denial at the actual operation. Inspect outputs and logs for sensitive data. Redact evidence. Approval or hiding a control cannot enforce access.
    - Design: compare the simplest existing approach with any new abstraction. Check that variants preserve shared invariants. Pattern names, complexity scores and hypothetical extensions alone never justify blocking.
    - Verification: identify a counterexample the proposed check should catch. Distinguish a missing required check from an optional testing preference.
- **Decision.** Block on a demonstrated regression, expanded risk or specific binding rule violation. Cite the caller or rule and explain the consequence. Separate unrelated pre-existing issues and inferences. If required evidence is unavailable, report blocked with the missing scope and recovery condition. Never infer a defect from a keyword or claim unexamined coverage.
- **Output.** Return only **blocking** defects in `findings`. Identify the affected step or criterion, evidence, consequence and smallest correction. Keep preferences out of TODOs and user questions. Keep **should-fix** improvements and **nits** in the report when they are worth acting on. If there are no must-fix findings, say so directly and summarize what was checked and any coverage limits. Send repairs through lead to coding.

### Verify

- **Principle.** Verify observable behavior against the acceptance criteria. Each check should prove a specific outcome from a known starting state.
- **Method.** Run the configured checks on the reviewed revision and exercise applicable success and failure paths. For an important new check, use an available safe negative control, such as an existing fixture with the expected behavior disabled, to confirm that the check can fail for the intended reason. Route any source changes required for a negative control through lead and coding, outside the reviewed checkout.
- **Output.** Record the revision, environment, inputs, expected and observed outcomes, and evidence for completed checks. Report failures, skipped checks and blockers with the affected scope. Keep the reviewed checkout read-only.
- **Visual evidence.** For local and test visual checks, default to external desktop Google Chrome with `--disable-web-security` and the verifier brief’s dedicated project `--user-data-dir`. Prefer Tencent BrowserSkill in that profile only. Keep normal security for production and cross-origin behavior tests. Never use the built-in browser. Exercise the target interaction at the relevant viewport. Save only a readable, privacy-safe final screenshot outside Git, inspect it, then run `vibe screenshot KEY --from FILE --name STATE [--mock]`. Use its exact reference in acceptance evidence with kind visual and a Chinese observation describing viewport, state, measurements and data source. Keep browser evidence too when required. Share one screenshot across matching criteria. Mark missing evidence blocked and recapture after code changes.

## Context and brief semantics

- `step` is an object for coding and `null` for task-level roles. Lead and branch review receive `steps`; verify receives `commands`.
- `reportPath` inside a brief is the role result destination. Dispatch returns this as `resultReportPath`. For compact results the CLI alone writes this file.
- `contextPath` points to the retained requirement snapshot, including retrieved materials. Repository context is listed separately in `contextSources`. `contextSources[]` identifies each included source by ID, kind, original reference, snapshot path and content hash. Rules, lessons, decisions and handoffs reference these IDs. An empty source list is valid only if those sections are empty.
- Required project rules are included deterministically and cannot be removed by retrieval ranking or token-budget trimming. Conflicting requirements are returned to lead.
- Lessons must already be approved and applicable to the workspace before assembly. Retrieval never approves a lesson. Source hashes describe the exact retained material, not a mutable URL alone.
- The root, base SHA and head SHA describe the repository snapshot. `diffRange` must resolve to the declared endpoints; M1 validates this against Git rather than trusting agent text.
- Branch review is incremental. `reviewBaseSha` is the head of the last passing review when that commit is still in the branch history, otherwise the task base. The review covers `reviewBaseSha..HEAD`, and its result must report that range.
- Lead is the exception to conversation isolation: it receives user messages and records decisions. The dispatched roles receive only the assembled inputs and their own current attempt's observations.
- A new attempt needs a fresh brief. Reuse the same coding session across its assigned steps. Keep one independent reviewer across both review phases and use a separate verifier.
- Host system instructions and automatically loaded policies cannot be erased by this SOP. Vibe task inputs can be identical without claiming identical entire model contexts.

## Host requirements

The protocol is host-mediated dispatch plus CLI artifact validation; the CLI itself does not spawn agents. A host can run tasks when it can:

- **Create a worker with clean context**: no inherited lead conversation.
- **Identify the worker**: give lead a stable session or agent ID before the worker starts task work.
- **Message the worker**: send the brief after registration.
- **Wait for and stop the worker**: wait until it finishes, and interrupt it on timeout or failure.
- **Share the worktree**: let the worker read and, for coding, edit the repository.

If any capability is missing, stop and report it; do not emulate independent roles inside the lead session. Tool permissions are SOP restrictions unless the host can enforce them; a session ID passed to the CLI is an audit identifier, not an authenticated identity.

## Dispatch and return

For each assigned role, including plan review, use the following sequence.

1. Lead creates a clean-context worker or resumes the assigned session. Tell it to **wait for registration before reading task files, running commands or editing**.
2. Run `vibe dispatch KEY --role ROLE --session WORKER_ID`. Add `--step N` only for coding. To preview first, run `vibe brief KEY --role ROLE [--step N]` and register that exact brief with `vibe dispatch KEY --attempt ID --session WORKER_ID`. On registration failure, send nothing. Resolve the mismatch before retrying, and release any unused new worker.
3. Send `briefHash`, `templatePath` and `focusPath`. Include `recoveryPath` on handover or context loss. Only a coding worker retaining `previousAttemptId` may use `deltaPath` instead of focusPath. Apply changed fields, remove keys in `removed`, and update sources by ID and handoffs by sourceId. Consult `jsonPath` on demand for full evidence and omitted details.
4. Read the assigned role card and required sources once per retained hash. Fill only the template object without editing retained files. Return the assigned attemptId, verdict, Chinese summary, openQuestions and applicable role fields. Coding runs `vibe code KEY --step N --handoff "<change and remaining work>"`. Verify runs `vibe verify KEY`. The CLI supplies identity, hashes, report, command results, handoff path and Git fields. For a cleared external blocker use a fresh verifier dispatch. Reuse checks or eligible acceptance IDs only after confirming unchanged environment, dependencies, data, permissions, design and evidence. Supply fresh evidence for all other criteria.
5. Lead pipes the exact JSON on stdin to `vibe finish KEY --from -` for coding or `vibe result KEY --from -` for other roles. The CLI checks identity, schema, artifacts, hashes and the current snapshot. Only an accepted pass authorizes progression.
6. Follow the returned action. Resolve questions and repair findings before retrying. Finish commits passing checked steps. Recover an interrupted commit with `vibe commit KEY --step N`. Leave the Dev idle for the next registered follow-up. Repairs invalidate earlier branch and verification results.

When a task is interrupted, `vibe resume KEY` names the active worker or the next missing gate.

## Failure

- Host failures, unavailable sessions and timeouts are never passing results. Stop the worker first, confirm it has stopped, then run `vibe dispatch-cancel KEY --stopped`. Its attempt artifacts are retained; build a new brief for the next attempt. If the worker left changes, lead arranges their recovery before a clean-worktree attempt; nothing is discarded automatically.
- Do not run auto-fixing lint in a read-only verify worker. If configured verification changes the tree, the result is rejected; lead routes the repair through coding and repeats review and verification.
- `vibe pr` emits a local draft. Nothing in this contract pushes a branch or publishes a remote PR.

## Changes after the plan

- `vibe fix KEY --message TEXT --file PATH` starts a local repair for styling and small bugs. Lead or the existing Dev edits the listed files. Lead self-reviews and runs `vibe fix KEY --finish FIX-001 --note "CHINESE EVIDENCE"` with the returned ID. Batch final review and verification at delivery. Only a confirmed failed criterion calls for `--failed-acceptance ID` and standard repair dispatch.
- `vibe extend KEY --message TEXT --file PATH` widens scope and requires plan review.
- `vibe context KEY --add-material -` adds material retrieved after start, such as a design delivered mid-task.

## Roles and gates

- Lead coordinates dispatch, records decisions and submits checked changes. Coding owns planned step edits. Lead may directly complete a registered local repair.
- The same independent reviewer handles `plan-review`, `branch-review`, and all review rounds for the task. Each round gets a new brief and attempt. `vibe review` provides a local diagnostic. A passing independent plan-review result is required before coding begins. Verification remains a separate role and requires a current passing branch review.
- Resume the reviewer's registered session with each new brief. On a lost session, confirm the worker has stopped and cancel any active attempt with `vibe dispatch-cancel KEY --stopped --reason "<reason>"`. Record the replacement through `vibe reviewer-replace KEY --session ID --reason "<reason>" --stopped` and give the new reviewer the current brief and prior findings. Keep coding, review and verify sessions separate.

### Coding assignments

A small change can use one approved step and one coding worker. For larger work, split the plan at deliverable, file scope, or dependency boundaries. For example, a migration can assign one worker to shared infrastructure, another to business behavior, and another to integration when it has its own deliverable. Record each step's expected files, lightweight checks, and handoff. Place prerequisite steps before the work that uses them.

The optional step field `dev` selects `business` (default) or `infra`. A module suffix such as `business:email` identifies a separate worker. One coding session belongs to one such assignment within a run. Infra owns reuse and shared compatibility. Business owns integration and local behavior.

Give each approved step one primary coding worker. Dispatch steps sequentially in the shared worktree, and accept and commit the checked change before dispatching the next step. Keep each coding session available for follow-up steps and retries. Keep the same independent reviewer across both review loops regardless of how many coding workers are assigned.

When the task enables `software-architecture`, lead and reviewers can use the pinned `references/frontend-dispatch-example.md` attachment listed in their brief. At startup, lead can also open it relative to the skill path shown in Planning Skills.

### Handoff and local files

Send the latest brief path and changed inputs on each new round. For workflow instructions and project rules, workers use the applicable retained sources referenced in the brief. Built-in and `--skill` documents are captured at start. The CLI hashes project rules when building a brief, so workers can reuse previously read content and open only new or changed snapshots. A fresh worker can recover the same inputs and prior review evidence from the task directory.

The optional project profile `vibe.skills.json` selects project skills by role. Each run pins each configured skill and its explicitly declared references. Matching briefs include the skill under rules and list the retained reference files in `contextSources` as attachments. Attachments can be binary. Resolve skill-relative links from the pinned skill path and use the listed snapshot paths when opening an attachment directly.

The run pins the workflow, team and skills in `history/<runId>/definitions.json`. Each brief includes the selected skills for its role and uses their retained snapshots. The CLI owns state transitions and result validation. Archived plans, diagnostics, and content-addressed snapshots live in `history/<runId>/plans/`, `history/<runId>/plan-checks/`, and `history/<runId>/sources/`. Use `plan.json`, `reports/plan-check.md`, and `reports/review.md` to find the latest versions. Attempt directories under `attempts/<attemptId>/` retain the briefs, dispatches, accepted reports and receipts, results, and any cancellation records.

In plan review, read the current project guidance index and matching sources first. Check each interaction state against the requirements and applicable project rules. Reuse the existing deviation ID for an unresolved design gap. Escalate only if it prevents a safe implementation or acceptance. Plan findings have an `id`, `problem` and `suggestedChange`. Branch findings use the same stable ID with the file and step details above. Use `resolvedFindingIds` to reconcile prior findings against the current plan or diff before passing the review. Use `deviations` entries with `id`, `expected`, `observed` and `disposition` for design or implementation deviations. Each entry can also include `source` and `evidence`. When browser acceptance is blocked, leave the specific affected checks and blocker visible in the verification record.

Use targeted lint, type checking, or other simple existing checks for coding attempts. Plan and branch review can inspect design evidence, source, and diffs. Browser and visual acceptance, including UI smoke checks and applicable screenshots, run only in final verification after branch review. Record the evidence and any blocked checks in the verification report.

### Acceptance and evidence

Map the criteria from context to the steps that implement them.

1. Read the context printed by `vibe start` or refresh it with `vibe context KEY` to see the stable IDs alongside the imported Jira criterion text. IDs derive from the text and survive reordering. Exact duplicate criteria share one ID.
2. Add `acceptanceIds: ["AC-…"]` to the responsible steps in the plan JSON. The plan must cover every ID. Several steps may own one criterion, and a step may have no acceptance IDs. Use the repeatable `--acceptance <id>` option on `vibe fix` or `vibe extend` to add ownership to a repair.
3. Use the brief's `acceptanceTrace` as the current mapping. Coding sees the criteria assigned to its step. Plan review, branch review and verify each report the whole task's criteria.

Add an `acceptance` array to each plan-review, branch-review and verify result. Return exactly one row per ID. Review statuses are `covered`, `failed`, `blocked` and `not-covered`. Verify uses `passed` in place of `covered`. Provide a `reason` for every failed, blocked or uncovered criterion. A covered or passed row must include evidence:

```json
{
	"id": "AC-0123456789ab",
	"status": "passed",
	"evidence": [
		{
			"reference": "checks-…json / named check, or a retained final verification report",
			"observation": "Observed the expected empty state after loading a customer with no applications."
		}
	]
}
```

Plan evidence should point to the responsible step and acceptance approach. Branch evidence can cite the implementation, diff, or a prior retained review for unchanged scope. Verify evidence records the observed outcome from a check or final browser validation. A passing result requires every applicable criterion to be covered or passed for that stage. Final command checks must also pass before the verification can move the task to PR-ready.

For each branch finding, include `trigger`, `impact`, and an `evidence` array alongside the existing ID, file, step, problem and suggested change. Use a concrete path and line or a recorded observation that allows the reviewer to locate the issue. A passing branch review includes a nonempty `checked` evidence array and an explicit `unreviewed` string array, empty when there is no unreviewed scope. Record an unreviewed acceptance criterion as `not-covered` or `blocked`.

Review and verify attempt directories retain `acceptance.md`. Branch attempts also retain `branch-review-evidence.md`. The JSON remains the authoritative receipt. `reports/acceptance.md` shows the most recently accepted verification attempt, including failed or blocked results. The PR draft reads the current passing receipt.

### Requirement revisions and shared interface impacts

A plan can record changing requirements and shared interfaces that need compatibility review. Use these optional fields in the plan JSON:

- `requirementRevisions` records have an `id`, `decision`, `rationale`, `source`, `acceptanceIds` and `stepIds`. The decision states the current expected behavior and the source identifies where it was confirmed. Set `supersedes` to an earlier active revision when replacing it. Give the new decision a new ID and include all criteria from the prior decision, even if the change restores original behavior for one of them.
- `sharedImpacts` records have an `id`, `interface`, `owner`, `affectedCallers`, `compatibility`, `checks`, `rollback`, `acceptanceIds` and `stepIds`. Use arrays for affected callers and checks. Identify what remains compatible, what callers need to change and how to restore the previous behavior if needed. Checks in the impact record are review inputs. Put commands to execute in the usual step or task verification configuration.

Both record types link to known acceptance criteria and planned steps. Include a step that owns each linked criterion. IDs are unique within the plan and saved records are immutable. The plan archive retains superseded decisions. Briefs, acceptance reports and the PR draft show any active decision beside the original Jira criterion and give the relevant shared impact IDs. The original source wording and acceptance ID remain available for traceability.

To amend an existing plan, run:

```bash
vibe plan KEY --amend --from -
```

The amendment file accepts `requirementRevisions`, `sharedImpacts` and optional new `steps`. Include at least one new trace record. New steps are numbered after the highest existing step; their `acceptanceIds` identify criterion ownership. Use those assigned step numbers in the new records. An amendment preserves the existing steps and commits. It requires a clean worktree and no active worker. You can retry the same input after an interrupted write without adding its steps twice. Use `vibe fix` or `vibe extend` if you only need to append a step.

Review the amended plan before dispatching new code. An amendment invalidates the old approvals and verification even on the same Git revision. The next branch review starts at the task base. Browser and visual checks remain part of final verification after branch review.
