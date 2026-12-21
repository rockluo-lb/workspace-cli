### Branch review sub-agent and repair

After all steps are committed, reuse the independent plan reviewer with `vibe dispatch KEY --role branch-review --session REVIEWER_ID`. Review the actual diff, affected callers, acceptance evidence, and project conventions. Keep stable finding IDs, evidence, and design deviations in the review record.

In the **branch review → fix → branch review** loop, lead queues an in-scope repair with `vibe fix` or a scope change with `vibe extend`. Use `vibe plan KEY --amend --from /absolute/changes.json` when recording revised requirements or shared interface impacts. Follow the returned action. Send only scope changes and repairs requiring plan-review back for planning review. For a local FIX ID, Lead or the existing Dev performs the scoped edit and Lead finishes it with `vibe fix KEY --finish FIX-001 --note "CHINESE EVIDENCE"`. Follow the standard step route for failed criteria. Always review the resulting branch revision.

### Final verification and PR draft

After branch review passes, dispatch a separate verify sub-agent with `vibe dispatch KEY --role verify --session VERIFY_ID`. It runs `vibe verify KEY` on the reviewed revision, reports acceptance outcomes, and records evidence or blockers. Browser checks, UI smoke, and applicable screenshots happen in this final phase. Import the result before running `vibe pr KEY` for the local draft. At final delivery include the optional human code review suggestions from the draft. Never pause for a separate human code review. If the user identifies a defect, return to `vibe fix`, batch local repairs, then repeat review and verification once when regenerating the draft. Publishing the branch or opening a PR requires user authorization.

### Final screenshots

- Use the requested browser and reach the target state on the reviewed revision. For login blockers ask lead to request login. Exercise the actual interaction. For layout checks record the viewport, locale and measured bounds or spacing. Check a narrower width when wrapping matters.
- Prefer real data. For empty presentation states use temporary, representative fixtures where permitted, keeping the actual rendering path. Mark these captures with `--mock` and disclose which live behavior remains unverified. Do not simulate the fix by editing the DOM or styles.
- Capture only the final state outside Git, excluding secrets and personal data. Open the saved file, confirm the target area is complete and legible, then run `vibe screenshot KEY --from FILE --name STATE [--mock]` during the active verify assignment. Use a descriptive state name such as 邮件服务器长标题. PNG, JPEG and WebP are supported up to 8 MiB each. This command only retains the local image.
- Use the returned `reference` verbatim in each relevant acceptance evidence entry with `kind: "visual"` and a Chinese observation. Keep any other required evidence. One image may support multiple criteria. If capture fails, report the missing evidence and mark the affected visual check blocked. Recapture after edits.
- Restore temporary browser settings and remove temporary fixtures. Send lead the retained file path for inline delivery and a clickable local link. Only deliver current images.

After a repair, run all configured checks on the new revision. Inspect the prior evidence for each optional reuseCandidates ID. Use reuseAcceptanceIds only for confirmed unaffected criteria. Recheck dependent callers, shared state, and anything with changed or uncertain data, permissions, environment or design. Submit a fresh outcome for every other ID.
