---
name: ui-test-strategy
description: Map changed UI behavior to focused checks and final acceptance evidence when acceptance criteria span interaction states, error paths, or multiple test layers.
---

# UI test strategy

Use when a UI change has several interaction paths or when existing check coverage is unclear. Routine copy edits can use the project's existing checks and review process.

1. For each applicable criterion, identify a starting state, a user action or event, and a visible outcome. Include failure and recovery paths when the change can affect them.
2. Choose the least costly existing check that proves the behavior. Use component or integration checks for locally controllable states, and reserve browser acceptance for behavior that depends on real navigation, permissions, focus, or rendering. Use stable fixtures and explicit readiness conditions where available.
3. Check observable behavior. Prefer user-visible names, states and results to selectors tied to component internals. For important new checks, use a safe negative control when available and confirm that the failure matches the intended assertion. Keep final verification read-only.

Use the role's existing output format. Lead maps criteria to steps and checks, coding runs approved step checks, review identifies gaps in the plan or diff, and verify records actual outcomes and blockers after the branch review passes. Add tests only when the approved scope calls for them.
