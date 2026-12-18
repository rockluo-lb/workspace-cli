### Branch review sub-agent and repair

After all steps are committed, reuse the independent plan reviewer with `vibe dispatch KEY --role branch-review --session REVIEWER_ID`. Review the actual diff, affected callers, acceptance evidence, and project conventions. Keep stable finding IDs, evidence, and design deviations in the review record.

In the **branch review → fix → branch review** loop, lead queues an in-scope repair with `vibe fix` or a scope change with `vibe extend`. Use `vibe plan KEY --amend --from /absolute/changes.json` when recording revised requirements or shared interface impacts. Send the revised plan back to the same reviewer, dispatch the approved repair to Dev, then obtain a fresh branch review on the new revision.

### Final verification and PR draft

After branch review passes, dispatch a separate verify sub-agent with `vibe dispatch KEY --role verify --session VERIFY_ID`. It runs `vibe verify KEY` on the reviewed revision, reports acceptance outcomes, and records evidence or blockers. Browser checks, UI smoke, and applicable screenshots happen in this final phase. Import the result before running `vibe pr KEY` for the local draft. At final delivery include the optional human code review suggestions from the draft. Never pause for a separate human code review. If the user identifies a defect, return to `vibe fix`, repeat the applicable review and verification loops, and regenerate the draft. Publishing the branch or opening a PR requires user authorization.
