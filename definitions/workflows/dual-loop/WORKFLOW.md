---
name: dual-loop-workflow
description: >-
    Run two review loops for a multi-step change: review the plan before coding,
    then independently review the committed branch and re-review fixes before
    task verification. Use when asked to apply or explain Vibe's dual-loop
    workflow, plan review, or the branch review and repair cycle.
---

# Dual-Loop Workflow

Review the plan before coding. Implement, check, and commit each step. Review the committed branch after all steps are complete, then verify the task and prepare a local PR draft.

For Vibe CLI tasks, lead starts with [the main guide](../../skills/vibe/SKILL.md). Dispatched workers use the brief and its selected sources. When applying this workflow without the CLI, use the same sequence and record the evidence manually. If no independent reviewer is available, record the outstanding review and resume when one is available.

In [strict portable mode](../../teams/delivery/roles.contract.md#strict-mode), the same independent reviewer handles both loops and all review rounds. The lead dispatches every repository edit to a coding worker. After verification leads to a code change, the committed repair goes through branch review again before verification can pass.

```mermaid
flowchart TD
    context["Gather task and project context"] --> plan["Draft or revise the plan"]
    plan --> planReview{"Plan approved?"}
    planReview -->|"Clarify and revise"| plan
    planReview -->|"Approved"| step["Implement, check, and commit each step"]
    step -->|"All steps committed"| branchReview{"Independent branch review passes?"}
    branchReview -->|"Must-fix findings"| repair["Add a repair step"]
    repair -->|"Strict portable"| planReview
    repair -->|"Other tasks"| step
    branchReview -->|"Pass"| verify{"Task verification passes?"}
    verify -->|"Code change needed"| verifyRepair["Add a verification repair step"]
    verifyRepair -->|"Strict portable"| planReview
    verifyRepair -->|"Other portable"| step
    verifyRepair -->|"Legacy"| legacyRepair["Implement, check, and commit the repair"]
    legacyRepair --> verify
    verify -->|"Pass"| draft["Prepare a local PR draft"]
```

## Prepare the context

Collect the task goal, acceptance criteria, relevant existing code, and project rules. Record unresolved differences between requirements, designs, or target environments so they can be addressed in plan review. Portable `vibe start --issue` includes context. Use `vibe context` for refreshes or legacy tasks.

## Loop 1 · Plan, review, revise

1. Draft the smallest set of steps that can be checked and committed individually. Give each step a goal, an expected file scope, verification commands, and a commit intent. Record assumptions, risks, and decisions.
2. Review for unclear requirements, missing evidence, conflicts across environments, broad file scope, and gaps in verification. Portable `vibe plan --from` includes local review when no human decision is pending. Use `vibe review` for deferred checks or legacy tasks.
3. Resolve material questions with the user, record the decisions in the plan, and review again. Begin coding after plan review approves the plan. If uncertainty persists at the iteration limit, Lead runs `vibe decision KEY`, asks the user in chat and records their explicit reply using [Decisions in chat](../../skills/vibe/SKILL.md#decisions-in-chat). Resume the review loop after confirmation.

In strict mode, register the waiting reviewer with `vibe dispatch KEY --role plan-review --session REVIEWER_ID` and import the reviewer's signed result before coding. For UI work, check design coverage per interaction and state. A thumbnail or single-file preview can have a design while its management dialog is still missing one. Record the expected design or behavior, observed coverage, and agreed disposition for each gap.

## Implement, check, and commit each step

1. Give the Coding Agent the approved step, relevant rules, expected files, and check commands. Register a waiting portable worker with `vibe dispatch KEY --role coding --step N --session WORKER_ID`.
2. Implement only that step. Run the step checks and fix failures until they pass. Run `vibe code KEY --step N --handoff "<change and remaining work>"` to save a note after checks pass.
3. The Lead validates the result and commits only the checked step. In Vibe, run `vibe commit KEY --step N` after the step check passes and the portable coding result, where applicable, has been accepted. Repeat for the remaining steps.

Step checks are lightweight and cover the current change. Use targeted lint, type checking, static checks, or simple existing checks. Independent code review takes place in the next phase. If the task needs a broader scope, return to planning and confirm the revised scope before implementing it.

## Loop 2 · Branch review, repair, re-review

After all steps are committed, give an independent reviewer the task, the plan, the applicable project rules, and the committed diff range. Use `vibe dispatch KEY --role branch-review --session REVIEWER_ID` for portable tasks. The reviewer reports findings and leaves repairs to the implementation phase.

Review the actual diff for:

- **Correctness and integration.** Check acceptance criteria, edge cases, and interactions across steps.
- **Scope and conventions.** Check that changes belong to the approved task and follow project rules.
- **Complexity and dependencies.** Flag speculative abstractions, unused extension points, disproportionate rewrites, and dependencies that existing code can cover.

For each must-fix finding, record the file, related step, problem, and suggested change. Use `vibe fix` for repairs within the approved scope. Implement, check, and commit the repair, then re-review. Use the branch diff range in the review brief.

In strict mode, review the appended repair step in the new plan revision before dispatching it. Use the branch review brief's recorded diff range and carry forward the open finding IDs. Use design evidence, source, and diffs for review. Record expected and observed behavior for any design deviation, along with its disposition.

## Verify and prepare the PR draft

Run the project's configured checks and record what ran, what failed, and what was skipped. In Vibe, dispatch a Verify Agent after the branch reviewer reports that no must-fix findings remain. The Verify Agent runs `vibe verify KEY` and reports missing project checks to the Lead. When a verification failure requires a code change, use `vibe fix` to add a repair step. In strict mode, obtain plan approval for that step before dispatching coding. Implement, check, and commit the repair. Obtain a current branch review before rerunning verification on a portable task.

Run browser acceptance, UI smoke checks, and any applicable screenshots only in this final verification phase. For UI work, check relevant routes and states, including empty responses and missing optional configuration when applicable. Keep browser evidence with the verification report. If browser access or test data is blocked, record the affected checks and the reason.

After verification passes, summarize the change and its verification evidence. In Vibe, `vibe pr KEY` generates the local draft. Publishing a branch or remote PR requires explicit user authorization. Use `vibe resume KEY` when resuming an interrupted Vibe task.

## Progress checklist

- [ ] Task context and project rules gathered
- [ ] Plan reviewed and material questions resolved
- [ ] Every step checked and committed
- [ ] Independent branch review passed for the current code
- [ ] Task verification passed and coverage recorded
- [ ] Local PR draft prepared
