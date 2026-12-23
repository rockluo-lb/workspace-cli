---
name: requirement-analysis
description: Help Lead turn retrieved requirements and repository evidence into a scoped Vibe plan.
---

# Requirement analysis

Use the issue, retrieved materials, prior decisions and relevant code to identify the requested outcome. Apply settled project defaults directly. Keep facts separate from reversible assumptions. A nonblocking missing design state gets one stable design-gap deviation. Reuse its ID on revision. Reuse the plan JSON and skip a separate requirements report.

For Quick work, state the outcome, scope and nearest regression check in one focused step where possible. For other work open just the relevant guide from this snapshot.

- [Bugfix](references/bugfix.md) for an observed failure
- [Feature](references/feature.md) for new behavior
- [Migration](references/migration.md) for parity across implementations
- [Refactor](references/refactor.md) for preserving observable behavior

## Before plan review

1. Set `spec.objective`. Capture relevant facts in `currentBehavior`, `expectedBehavior`, `inScope`, `outOfScope` and `constraints` as arrays of strings. Include affected callers and compatibility risks for complex changes.
2. Record unresolved choices in `spec.openQuestions` with `question`, `severity` and an optional `recommendation`. Escalate blocking conflicts about behavior, authority or scope to the human. Resolve them before submission. Keep reversible choices in plan assumptions and advisory questions in the spec. Never recast either as user consent. Record actual answers in plan `decisions`. Follow pending `vibe decision` requests without self-approval.
3. Map every acceptance ID from `vibe context` to the owning steps via `acceptanceIds`. If specifying methods, give every ID a nonempty list of acceptable evidence kinds (static, unit, integration, browser, api, network, visual or manual). Use lightweight step checks and reserve end-to-end evidence for final verification.
