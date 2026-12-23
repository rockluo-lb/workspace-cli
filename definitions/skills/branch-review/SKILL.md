---
name: branch-review
description: Independently review the committed task changes and close or carry forward prior findings.
---

# Branch review

Review the committed diff endpoints in the brief against the plan, acceptance criteria and project rules. Trace changes through their real entry points and check lifecycle, data and error cases that the diff could affect. Review shared abstractions for a concrete need and identify unrelated scope.

Keep feedback on redundant comments advisory. Reserve code comments for critical constraints or deviations that need explanation.

Write actionable must-fix findings with the affected file, owning step, observed problem and suggested correction. During re-review, use the previous receipt when available. Retest prior findings against the new diff and explicitly resolve their IDs or carry them forward. Check other behavior affected by the repairs.

Return the review to lead. Coding workers implement any repair. Run the final browser or visual acceptance in verification.

Use the assigned diffRange. For an incremental repair review inspect the previous receipt, verify every open finding against the current files and check affected callers and regressions. Report checked evidence and unreviewed scope even on failure. A linked repair is not proof of resolution. If context is incomplete, widen inspection to the full branch before passing.
