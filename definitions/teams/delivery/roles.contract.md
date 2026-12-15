# Portable team role contract

Contract version: **1.0.0**. Delivery stage: **M1 implementation — opt-in CLI gates and a host-neutral dispatch protocol; live acceptance pending**.

This document is the source of truth for the portable role responsibilities and for how any agent host runs them. The executable data contracts are `src/core/contracts/brief-schema.ts` and `src/core/contracts/role-result-schema.ts`. Tasks started with `--issue` use the portable workflow. Existing tasks and starts without that option retain the legacy workflow in the [Vibe guide](../../skills/vibe/SKILL.md); those runs do not satisfy this contract.

The contract binds to no agent product and needs no runtime configuration. Any host that offers the capabilities in [Host requirements](#host-requirements) can run it; product tool names, model names and effort levels are the host's own business and never appear in vibe state.

The following portable defaults apply unless the task opts into [strict mode](#strict-mode).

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
      responsibility: Implement exactly one approved step and run lightweight checks on that change.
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
- **Output.** Record decisions and open questions in the plan or handoff and give each approved step a clear scope and check. Route feature implementation to coding. Apply the existing `vibe tweak` limits only where that path is available.

### Coding

- **Principle.** Match the project's stack and conventions. Work through the feature's normal entry points and preserve existing behavior outside the approved change.
- **Method.** Read the applicable rules and inspect a comparable implementation before editing. Reuse established components and state ownership. For affected UI, account for applicable loading, empty, error and success states. Check semantics, accessible names, keyboard operation and focus at the changed interaction. Use lightweight checks appropriate to the step.
- **Output.** Return the changed files, checks and handoff evidence for the assigned step. Send unclear requirements, design gaps and out-of-scope work to lead. Final browser acceptance and independent branch review stay with their assigned roles.

### Reviewer

- **Principle.** Prioritize correctness, user impact and concrete evidence. Review independently of the coding session.
- **Method.** In plan review, trace each acceptance criterion to an owned step and a credible check. In branch review, trace the assigned diff through changed entry points and compare behavior with the plan, project rules and affected callers. Identify the trigger, consequence and location for each actionable issue. Reconcile earlier findings when the brief includes them.
- **Output.** Classify required fixes as **blocking** and return them in the existing `findings` structure. Keep **should-fix** improvements and **nits** in the report when they are worth acting on. If there are no must-fix findings, say so directly and summarize what was checked and any coverage limits. Send repairs through lead to coding.

### Verify

- **Principle.** Verify observable behavior against the acceptance criteria. Each check should prove a specific outcome from a known starting state.
- **Method.** Run the configured checks on the reviewed revision and exercise applicable success and failure paths. For an important new check, use an available safe negative control, such as an existing fixture with the expected behavior disabled, to confirm that the check can fail for the intended reason. Route any source changes required for a negative control through lead and coding, outside the reviewed checkout.
- **Output.** Record the revision, environment, inputs, expected and observed outcomes, and evidence for completed checks. Report failures, skipped checks and blockers with the affected scope. Keep the reviewed checkout read-only.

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

When an ordinary portable plan opts into `spec.verificationMethods`, each branch review (including incremental reviews) and final verification must cover every acceptance ID in the brief. Reviews use `covered` with evidence and include `checked` evidence and explicit `unreviewed` scope on pass. Findings require trigger, impact and evidence. Only final verification checks the specified evidence kinds for `passed` outcomes. These results retain the acceptance reports described below. Ordinary plans without verification methods keep their existing contract.

## Host requirements

The protocol is host-mediated dispatch plus CLI artifact validation; the CLI itself does not spawn agents. A host can run portable tasks when it can:

- **Create a worker with clean context**: no inherited lead conversation.
- **Identify the worker**: give lead a stable session or agent ID before the worker starts task work.
- **Message the worker**: send the brief after registration.
- **Wait for and stop the worker**: wait until it finishes, and interrupt it on timeout or failure.
- **Share the worktree**: let the worker read and, for coding, edit the repository.

If any capability is missing, stop and report it; do not emulate independent roles inside the lead session. Tool permissions are SOP restrictions unless the host can enforce them; a session ID passed to the CLI is an audit identifier, not an authenticated identity.

## Dispatch and return

For each assigned role, including strict plan review, use the following sequence.

1. Lead creates a clean-context worker or resumes the assigned session. Tell it to **wait for registration before reading task files, running commands or editing**.
2. Run `vibe dispatch KEY --role ROLE --session WORKER_ID`. Add `--step N` only for coding. To preview first, run `vibe brief KEY --role ROLE [--step N]` and register that exact brief with `vibe dispatch KEY --attempt ID --session WORKER_ID`. On registration failure, send nothing and stop the waiting worker.
3. Keep the attempt ID. Send the worker the returned `jsonPath`, `briefHash` and `resultReportPath` (the JSON brief's own `reportPath`). The dispatch output's `reportPath` points to the Markdown brief.
4. Workers read the retained team contract, their assigned role card and required sources. Reuse unchanged sources by hash. The workflow overview is available on demand to workers in new runs. Coding runs `vibe code KEY --step N --handoff "<change and remaining work>"` and returns its handoff path. Verify runs `vibe verify KEY`. Each worker writes its report and returns JSON matching `role-result-schema.ts`.
5. Lead saves the exact JSON outside the business worktree and runs `vibe result KEY --from /absolute/result.json`. Strict mode requires `--signature /absolute/result.sig`. The CLI checks identity, schema, artifacts, hashes and the current snapshot. Only an accepted pass authorizes progression.
6. Follow the returned action. Resolve questions and repair findings before retrying. Commit checked steps explicitly with `vibe commit KEY --step N`. Repairs invalidate earlier branch and verification results.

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
- Compare executed verification commands with the required command set; schema success alone does not establish coverage. Bare unit-test runners target changed test files. Explicit targets and related-test commands are preserved.
- Preserve each attempt's brief, sources, results and command outputs instead of overwriting historical reports. Validate actual snapshot hashes.
- Preserve CLI scope/state safeguards and lessons approval behavior. Keep `vibe pr` as local draft generation unless separately authorized and implemented.

M0 delivered the contract and schemas. M1 now includes opt-in double-format briefs, retrieved-input import, registered host dispatch, results and current-code gates. The full M1 milestone is not accepted until a run in a real agent host on a real Jira task produces a trace. RAG retrieval remains a later milestone.

## Strict mode

Strict mode is opt-in for new portable tasks. Start with `--strict --host-enforced --host-public-key /absolute/host-public.pem` in addition to the regular `--issue` and `--lead-session` arguments. Add `--skill /absolute/SKILL.md` for shared skill files or references. Pass final browser and visual verification instructions with `--verify-skill /absolute/SKILL.md`. Both flags are optional and repeatable. Existing tasks use their recorded workflow mode.

### Roles and gates

- Lead coordinates dispatch, records user decisions and uses Vibe to submit checked changes. Coding owns every repository edit, including one-line fixes, migration specifications and design-gap TODOs. Use `vibe fix` for a repair inside scope and `vibe extend` for a scope change. Both reopen the plan review gate. Strict tasks disable the lead's `vibe tweak` and out-of-band `vibe sync` shortcuts.
- The same independent reviewer handles `plan-review`, `branch-review`, and all review rounds for the task. Each round gets a new brief and attempt. `vibe review` provides a local diagnostic. A passing independent plan-review result is required before coding begins. Verification remains a separate role and requires a current passing branch review.
- Resume the reviewer's registered session with each new brief. On a lost session, confirm the worker has stopped and cancel any active attempt with `vibe dispatch-cancel KEY --stopped --reason "<reason>"`. Record the replacement through `vibe reviewer-replace KEY --session ID --reason "<reason>" --stopped` and give the new reviewer the current brief and prior findings. Keep coding, review and verify sessions separate.

### Coding assignments

A small change can use one approved step and one coding worker. For larger work, split the plan at deliverable, file scope, or dependency boundaries. For example, a migration can assign one worker to shared infrastructure, another to business behavior, and another to integration when it has its own deliverable. Record each step's expected files, lightweight checks, and handoff. Place prerequisite steps before the work that uses them.

Give each approved step one primary coding worker. Dispatch steps sequentially in the shared worktree, and accept and commit the checked change before dispatching the next step. Use a separate coding session for each step. A worker can resume its own step for a retry. Keep the same independent reviewer across both review loops regardless of how many coding workers are assigned.

When the task enables `software-architecture`, lead and reviewers can use the pinned `references/frontend-dispatch-example.md` attachment listed in their brief. At startup, lead can also open it relative to the skill path shown in Planning Skills.

### Handoff and local files

Send the latest brief path and changed inputs on each new round. For workflow instructions and project rules, workers use the applicable retained sources referenced in the brief. Built-in and `--skill` documents are captured at start. The CLI hashes project rules when building a brief, so workers can reuse previously read content and open only new or changed snapshots. A fresh worker can recover the same inputs and prior review evidence from the task directory.

The optional project profile `vibe.skills.json` selects project skills by role. A portable start pins each configured skill and its explicitly declared references. Matching briefs include the skill under rules and list the retained reference files in `contextSources` as attachments. Attachments can be binary. Resolve skill-relative links from the pinned skill path and use the listed snapshot paths when opening an attachment directly.

The run pins the workflow, team and skills in `history/<runId>/definitions.json`. Each brief includes the selected skills for its role and uses their retained snapshots. The CLI owns state transitions and result validation. Archived plans, diagnostics, and content-addressed snapshots live in `history/<runId>/plans/`, `history/<runId>/plan-checks/`, and `history/<runId>/sources/`. Use `plan.md`, `reports/plan-check.md`, and `reports/review.md` to find the latest versions. Attempt directories under `attempts/<attemptId>/` retain the briefs, dispatches, accepted reports and receipts, signed results, and any cancellation records.

In plan review, check design coverage by interaction state and record any gaps. Plan findings have an `id`, `problem` and `suggestedChange`. Branch findings use the same stable ID with the file and step details above. Use `resolvedFindingIds` to reconcile prior findings against the current plan or diff before passing the review. Use `deviations` entries with `id`, `expected`, `observed` and `disposition` for design or implementation deviations. Each entry can also include `source` and `evidence`. When browser acceptance is blocked, leave the specific affected checks and blocker visible in the verification record.

Use targeted lint, type checking, or other simple existing checks for coding attempts. Plan and branch review can inspect design evidence, source, and diffs. Browser and visual acceptance, including UI smoke checks and applicable screenshots, run only in final verification after branch review. Record the evidence and any blocked checks in the verification report.

### Host enforcement and signing

The host must enforce distinct worker identities and give repository write access only to coding, with checked commits mediated by Vibe. It must also control the Ed25519 private key and protect the workflow's state and commit entry points from direct agent mutation. The declaration `--host-enforced` records the caller's assertion about these capabilities. It does not grant or validate operating system permissions. A shared unrestricted shell is unsuitable for strict mode. If the host lacks these capabilities, report the blocker before starting the task.

Provision the trusted public key and state root through the host. Keep raw Git write access, alternate state roots, cleanup and adoption, and legacy-mode entry into the same managed checkout under administrative control. Give agents only the commands and paths their roles need, including a way for workers to submit results to the host for signing. Host administration can recover a run without granting agents the ability to change its trust or permissions.

After authenticating the worker and matching the result to its registered attempt, the trusted host signs the exact result file bytes. This is a host-side operation. Keep the private key outside all worker and lead environments.

```bash
node --input-type=module - /protected/host-private.pem /absolute/result.json /absolute/result.sig <<'NODE'
import { sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [privateKeyPath, resultPath, signaturePath] = process.argv.slice(2);
const privateKey = readFileSync(privateKeyPath);
const result = readFileSync(resultPath);
writeFileSync(signaturePath, sign(null, result, privateKey), { flag: 'wx' });
NODE
```

Import the signed result with `vibe result KEY --from /absolute/result.json --signature /absolute/result.sig`. The CLI validates the signature against the configured public key and checks the attempt metadata and current snapshot. Host signing alone supplies proof of approval by the configured key. The host remains responsible for authenticating the actual worker and enforcing its role's permissions.

### Acceptance and evidence

New strict runs track criterion ownership and verification. Older strict runs and ordinary portable runs use their recorded contracts without the new evidence requirements.

1. Read the context printed by `vibe start` or refresh it with `vibe context KEY` to see the stable IDs alongside the imported Jira criterion text. IDs derive from the text and survive reordering. Exact duplicate criteria share one ID.
2. Add `acceptanceIds: ["AC-…"]` to the responsible steps in the plan JSON. The plan must cover every ID. Several steps may own one criterion, and a step may have no acceptance IDs. Use the repeatable `--acceptance <id>` option on `vibe fix` or `vibe extend` to add ownership to a repair.
3. Use the brief's `acceptanceTrace` as the current mapping. Coding sees the criteria assigned to its step. Plan review, branch review and verify each report the whole task's criteria.

Add an `acceptance` array to each signed plan-review, branch-review and verify result. Return exactly one row per ID. Review statuses are `covered`, `failed`, `blocked` and `not-covered`. Verify uses `passed` in place of `covered`. Provide a `reason` for every failed, blocked or uncovered criterion. A covered or passed row must include evidence:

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

Plan evidence should point to the responsible step and acceptance approach. Branch evidence can cite the implementation, diff, or a prior retained review for unchanged scope. Verify evidence records the observed outcome from a check or final browser validation. A passing result requires every applicable criterion to be covered or passed for that stage. Final command checks must also pass before the signed verification can move the task to PR-ready.

For each branch finding, include `trigger`, `impact`, and an `evidence` array alongside the existing ID, file, step, problem and suggested change. Use a concrete path and line or a recorded observation that allows the reviewer to locate the issue. A passing branch review includes a nonempty `checked` evidence array and an explicit `unreviewed` string array, empty when there is no unreviewed scope. Record an unreviewed acceptance criterion as `not-covered` or `blocked`.

Review and verify attempt directories retain `acceptance.md`. Branch attempts also retain `branch-review-evidence.md`. The signed JSON remains the authoritative receipt. `reports/acceptance.md` shows the most recently accepted verification attempt, including failed or blocked results. The PR draft reads the current passing receipt.

### Requirement revisions and shared interface impacts

A strict plan can record changing requirements and shared interfaces that need compatibility review. Use these optional fields in the plan JSON:

- `requirementRevisions` records have an `id`, `decision`, `rationale`, `source`, `acceptanceIds` and `stepIds`. The decision states the current expected behavior and the source identifies where it was confirmed. Set `supersedes` to an earlier active revision when replacing it. Give the new decision a new ID and include all criteria from the prior decision, even if the change restores original behavior for one of them.
- `sharedImpacts` records have an `id`, `interface`, `owner`, `affectedCallers`, `compatibility`, `checks`, `rollback`, `acceptanceIds` and `stepIds`. Use arrays for affected callers and checks. Identify what remains compatible, what callers need to change and how to restore the previous behavior if needed. Checks in the impact record are review inputs. Put commands to execute in the usual step or task verification configuration.

Both record types link to known acceptance criteria and planned steps. Include a step that owns each linked criterion. IDs are unique within the plan and saved records are immutable. The plan archive retains superseded decisions. Briefs, acceptance reports and the PR draft show any active decision beside the original Jira criterion and give the relevant shared impact IDs. The original source wording and acceptance ID remain available for traceability.

To amend an existing strict plan, run:

```bash
vibe plan KEY --amend --from /absolute/changes.json
```

The amendment file accepts `requirementRevisions`, `sharedImpacts` and optional new `steps`. Include at least one new trace record. New steps are numbered after the highest existing step; their `acceptanceIds` identify criterion ownership. Use those assigned step numbers in the new records. An amendment preserves the existing steps and commits. It requires a clean worktree and no active worker. You can retry the same input after an interrupted write without adding its steps twice. Use `vibe fix` or `vibe extend` if you only need to append a step.

Review the amended plan before dispatching new code. An amendment invalidates the old signed approvals and verification even on the same Git revision. The next branch review starts at the task base. Browser and visual checks remain part of final verification after branch review.
