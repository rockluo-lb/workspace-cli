---
name: branch-review
description: Independently review the committed task changes and close or carry forward prior findings.
---

# Branch review

Review the committed diff endpoints in the brief against the plan, acceptance criteria and project rules. Trace changes through their real entry points and check lifecycle, data and error cases that the diff could affect. Review shared abstractions for a concrete need and identify unrelated scope.

Write actionable must-fix findings with the affected file, owning step, observed problem and suggested correction. During re-review, use the previous receipt when available. Retest prior findings against the new diff and explicitly resolve their IDs or carry them forward. Check other behavior affected by the repairs.

Return the review to lead. Coding workers implement any repair. Run the final browser or visual acceptance in verification.
