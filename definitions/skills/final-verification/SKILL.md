---
name: final-verification
description: Verify the reviewed branch and collect optional browser and visual acceptance evidence.
---

# Final verification

Use the commands and branch version in the verify brief. Run the configured task checks and report any failed or omitted command. Record the branch revision, relevant outputs and blocked checks.

After a repair, inspect the verify command output before browser checks. When reuseCandidates are present, recheck recheckIds and any candidate whose environment, data, permissions, design or evidence changed or is uncertain. Return unchanged candidate IDs in reuseAcceptanceIds and omit them from fresh acceptance. The CLI retains their original screenshots.

For UI work, check the affected paths, important states and applicable design details after the branch review passes. Prefer Tencent BrowserSkill via bsk browsers --json and an authorized connected browser profile for visual checks. Follow the verifier brief for session selection. Fall back to external desktop Google Chrome only when authorized. Never use the agent's built-in browser. If the brief includes a project-specific verification skill, apply it here. Capture screenshots when the task calls for them and store evidence under the task's local attempt directory or reference its approved storage location in the final report.

Record the environment, checks actually performed, deviations, and any blocker such as missing login or test data. Return findings to lead. Any change to repository files goes through coding and branch re-review before verification is repeated.

For a fresh passed criterion with evidence, optionally capture a reusable project-specific check in `reusableMethod` on the acceptance row. Use single-line Chinese fields: title (48 characters), scenario (120, prerequisites and role), rule (600, navigation, action, expected outcome and when to recheck), comparison (200, difference from the existing approach). Skip generic checks, copied evidence, credentials, user data, commands and local paths. On recall, confirm the current route, permissions, fixtures and environment before applying a method. Never substitute past results for current evidence.
