---
name: final-verification
description: Verify the reviewed branch and collect optional browser and visual acceptance evidence.
---

# Final verification

Use the commands and branch version in the verify brief. Run the configured task checks and report any failed or omitted command. Record the branch revision, relevant outputs and blocked checks.

For UI work, check the affected paths, important states and applicable design details after the branch review passes. Use BrowserSkill or another project-approved browser integration when the host and task provide it. If the brief includes a project-specific verification skill, apply it here. Capture screenshots when the task calls for them and store evidence under the task's local attempt directory or reference its approved storage location in the final report.

Record the environment, checks actually performed, deviations, and any blocker such as missing login or test data. Return findings to lead. Any change to repository files goes through coding and branch re-review before verification is repeated.
