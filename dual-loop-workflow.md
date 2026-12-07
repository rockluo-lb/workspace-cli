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

For Vibe CLI tasks, start with [the main guide](skill.md). When applying this workflow without the CLI, use the same sequence and record the evidence manually. If no independent reviewer is available, record the outstanding review and resume when one is available.

```mermaid
flowchart TD
    context["Gather task and project context"] --> plan["Draft or revise the plan"]
    plan --> planReview{"Plan approved?"}
    planReview -->|"Clarify and revise"| plan
    planReview -->|"Approved"| step["Implement, check, and commit each step"]
    step -->|"All steps committed"| branchReview{"Independent branch review passes?"}
    branchReview -->|"Must-fix findings"| repair["Add a repair step"]
    repair --> step
    branchReview -->|"Pass"| verify{"Task verification passes?"}
    verify -->|"Code change needed"| verifyRepair["Implement, check, and commit a verification fix"]
    verifyRepair --> verify
    verify -->|"Pass"| draft["Prepare a local PR draft"]
```

## Prepare the context

Collect the task goal, acceptance criteria, relevant existing code, and project rules. Record unresolved differences between requirements, designs, or target environments so they can be addressed in plan review. In Vibe, use `vibe start` and `vibe context`.

## Loop 1 · Plan, review, revise

1. Draft the smallest set of steps that can be checked and committed individually. Give each step a goal, an expected file scope, verification commands, and a commit intent. Record assumptions, risks, and decisions.
2. Review for unclear requirements, missing evidence, conflicts across environments, broad file scope, and gaps in verification. In Vibe, run `vibe plan` and `vibe review`.
3. Resolve material questions with the user, record the decisions in the plan, and review again. Begin coding after plan review approves the plan. If Vibe force-approves at its iteration limit, follow the review report and confirm the remaining questions with the user before coding.

## Implement, check, and commit each step

1. Give the Coding Agent the approved step, relevant rules, expected files, and check commands. In Vibe, generate the input with `vibe brief KEY --role coding --step N`.
2. Implement only that step. Run the step checks and fix failures until they pass. In Vibe, use `vibe code KEY --step N` and record the handoff with `vibe handoff KEY --step N --text "…"`.
3. The Lead validates the result and commits only the checked step. In Vibe, run `vibe commit KEY --step N` after the step check passes. Repeat for the remaining steps.

Step checks cover the current change. Independent code review takes place in the next phase. If the task needs a broader scope, return to planning and confirm the revised scope before implementing it.

## Loop 2 · Branch review, repair, re-review

After all steps are committed, give an independent reviewer the task, the plan, the applicable project rules, and the committed diff range. In Vibe, generate the brief with `vibe brief KEY --role branch-review`. The reviewer reports findings and leaves repairs to the implementation phase.

Review the actual diff for:

- **Correctness and integration.** Check acceptance criteria, edge cases, and interactions across steps.
- **Scope and conventions.** Check that changes belong to the approved task and follow project rules.
- **Complexity and dependencies.** Flag speculative abstractions, unused extension points, disproportionate rewrites, and dependencies that existing code can cover.

For each must-fix finding, record the file, related step, problem, and suggested change. Use `vibe fix` for repairs within the approved scope. Implement, check, and commit the repair, then re-review. Use the branch diff range in the review brief, from the parent of the first task step commit to the current HEAD.

## Verify and prepare the PR draft

Run the project's configured checks and record what ran, what failed, and what was skipped. In Vibe, dispatch a Verify Agent after the branch reviewer reports that no must-fix findings remain. The Verify Agent runs `vibe verify KEY` and reports missing project checks to the Lead. When a verification failure requires a code change, use `vibe fix` to add a repair step, implement, check, and commit it, then rerun verification.

After verification passes, summarize the change and its verification evidence. In Vibe, `vibe pr KEY` generates the local draft. Publishing a branch or remote PR requires explicit user authorization. Use `vibe resume KEY` when resuming an interrupted Vibe task.

## Progress checklist

- [ ] Task context and project rules gathered
- [ ] Plan reviewed and material questions resolved
- [ ] Every step checked and committed
- [ ] Independent branch review passed for the current code
- [ ] Task verification passed and coverage recorded
- [ ] Local PR draft prepared
