---
name: software-architecture
description: Plan and review changes to software boundaries, shared contracts, data ownership, or migration paths when a consequential design decision needs to be recorded.
---

# Software architecture

Use this guidance when a task changes an interface used by multiple callers, moves behavior or state across boundaries, introduces a new dependency, or needs a staged migration. For a local, reversible edit, apply existing project conventions and keep the normal plan.

## Planning

1. Read the project instructions first. Trace the existing entry points, callers, and dependency direction in the code. Identify which module owns the data or side effect and which behaviors callers rely on. Separate observed facts from assumptions.
2. Evaluate the smallest design that meets the requirements. Prefer the project's existing contracts and patterns where they fit. Compare another option only when a real trade-off affects compatibility, ownership, operations, or the ability to reverse the change.
3. Capture the decision in the task plan. One short page is usually enough. Include the current constraint, affected modules and interfaces, the chosen design and reason, compatibility or migration steps, and focused verification. Describe failure, retries, and concurrent updates when the change affects them. Use an ADR only when the project already uses ADRs or the decision needs a durable record beyond this task.

## Review

- During plan review, check that the proposal names the owners and callers, fits the current project, and accounts for each material compatibility and verification risk. Record any unresolved decisions with the evidence needed to resolve them.
- During branch review, trace the changed entry points against the accepted design. Check for contract drift, unclear ownership, dependencies added without a clear reason, and missing compatibility or failure handling. Tie findings to the affected file or interface and describe the smallest correction. Use the existing review result format.

For React changes involving component boundaries, state ownership, or hook extraction, see [React architecture](references/react.md). Project conventions take priority.

When a frontend change needs a shared contract before a page integration, use the [Lead to Dev dispatch example](references/frontend-dispatch-example.md) to map acceptance criteria, owner boundaries, and handoffs to the existing Vibe workflow.
