---
name: vibe
description: Guide a Vibe CLI delivery task from Jira intake through local PR draft.
---

# Vibe-CLI Skill Guide for AI Agents

Always reply in Simplified Chinese. Write human-readable records directly in Simplified Chinese. Preserve technical identifiers, raw evidence and exact replies. Never translate records in a second pass.

## Entry and planning

Run `vibe skill` once per context, then `vibe resume KEY --json` in the target project. On an explicit workflow update reload the guide before dispatch. Check Workflow Guide on resume and refresh changed stages once per revision. Use `--json` for workflow commands. Only on TASK_NOT_INITIALIZED, start immediately with `vibe start KEY --issue -` with the real snapshot on stdin. Include a user-specified base with `--base BRANCH`, confirmed migration options and requested skills. Use `--lead-session` only if host detection fails. Otherwise follow the current run. Never restart without explicit authorization.

For workflow JSON, `-` reads stdin and Vibe stores the draft locally. When a file is needed, use only the absolute intake path or `planDraftPath`, `amendmentPath`, `materialPath` and active `resultDraftPath` returned by the CLI. Never derive paths from host names, session IDs, private agent stores, temporary folders or the repository. Use the resume result first. When lead.requiresUser is true, ask the current Resume Task questions in Simplified Chinese with the relevant scope, risk and recommendation. Never reopen historical questions from Task Continuity. After the reply, run the indicated command yourself. Only when needed, read a compact summary with `vibe show KEY --json` or a single section with `vibe show KEY --section requirement|plan|progress|acceptance|todos --json`. Read canonical task files from resume or show --files. During normal execution, never write plan.json, result-template.json, receipts or reports yourself. Host identity is optional metadata via `--host NAME`.

Snapshot version 1.0.0 contains source (provider, browse url, UTC fetchedAt), issue (key, summary, description, nonempty acceptanceCriteria, labels, links) and materials (reference/content). Write issue prose in Chinese and preserve original evidence. Do not invent input. Ask for a missing base in chat and run `vibe base KEY --base BRANCH` yourself.

Read local task files and retained planning skills as needed. Treat memory as evidence only. Never inspect Vibe data using a browser, screenshots or web APIs. Resolve material questions, map acceptance IDs to steps and submit `vibe plan KEY --from -`. Treat Optional step checks as advice. Keep checks lightweight and preserve existing commands if using `vibe scope KEY --step N --verify ...` because it replaces the entire list. Use the plan → review → plan loop until independent review passes.

## Multi-Agent Roles

After compaction or a host change, use the Task Continuity in resume and the current lead action. Do not replay accepted work. Send the assigned worker its resultTemplate via templatePath with the brief. Include recoveryPath for a new or replacement worker. Treat prior outcomes as history, never as new evidence. For INVALID_RESULT, have the same worker correct the JSON for the current attempt. Never edit retained reports or bypass workflow checks. For an incompatible task format, follow `vibe skill --stage recovery` and repair the affected task yourself under the current contract.

Lead runs all CLI coordination. Follow `lead.state`, `lead.action` and `lead.worker`. Continue authorized work now. For ASK_USER, ask a real question with choices and a recommendation using the host question tool or chat. For approvals run `vibe decision KEY` first, then `vibe decision KEY --approve ID --reply "EXACT ANSWER"` only after explicit consent. Never infer approval from silence or a generic request to continue. Never delegate commands to the user.

Use native host availability before registration when known. A session ID is a hint, not proof of continuity. If a previous worker is confirmed stopped and unavailable, use a fresh worker for the same role. For a lost reviewer add `--replace-stopped-reviewer OLD_ID` to the review dispatch. Never register work against a known missing session. If an active dispatch exists, follow recovery before replacing it. Create or resume the indicated worker. Register it before messaging. Send briefHash, templatePath and focusPath. Use deltaPath instead only with retained previousAttemptId. Load jsonPath on demand for original sources or omitted detail. Wait for results yourself. Pass the exact returned worker JSON to the CLI on stdin or save it at resultDraftPath.

For planned edits and lightweight fixes, keep code comments concise. Comment only to explain a non-obvious critical constraint or why the implementation deviates from the expected behavior. Skip comments that restate the code.

- Dev owns planned step edits. Reuse one session per business or infra responsibility. Run `vibe code KEY --step N --handoff "SUMMARY"`. Resolve VERIFY_FAILED before passing. Lead runs `vibe finish KEY --from -` once per step.
- Lead imports all other roles with `vibe result KEY --from -`. Branch review sub-agent reuses the plan reviewer. Use `vibe fix KEY --message TEXT --file PATH` for small bugs or styling after committed steps. For a failed branch review, repeat `--finding ID` for each current finding the repair addresses. Add `--todo TOKEN` separately when applicable. Use `--acceptance ID` for traceability. Only a confirmed failure of a defined criterion warrants `--failed-acceptance ID` and the standard repair loop. Current matching failures route automatically.
- For FIX-001 or another local repair, Lead edits directly or resumes the existing Dev. No new worker or plan step. Self-review, run a focused check, then `vibe fix KEY --finish FIX-001 --note "CHINESE EVIDENCE"`. Follow the first pending repair. Report completed fixes in Simplified Chinese. Review and verify the batch once at delivery. Never close a TODO merely because a fix was queued. Use `vibe extend` or a plan amendment for changed scope.
- A separate verify sub-agent runs `vibe verify KEY` for final checks and visual evidence. Report outstanding TODOs and acceptance evidence with the local `vibe pr KEY` draft. Publishing requires authorization. After an external blocker clears, resume the indicated independent verifier with a fresh dispatch. Use `vibe verify KEY --resume-checks` only when the command environment and dependencies are unchanged. Otherwise run full checks. For explicit verify reuseCandidates after repairs, or when checks are reused after a blocker, list previously passed IDs in optional reuseAcceptanceIds only after confirming unchanged environment, data, permissions, design and evidence. Omit those IDs from acceptance. Submit fresh acceptance evidence for everything else.

Use external desktop Google Chrome for visual checks. Never use the agent’s built-in browser. Pass this preference to the verifier on dispatch and resume. For final visual checks, follow the screenshot guidance in references/review.md. Capture and inspect the final state, retain it with `vibe screenshot KEY --from FILE --name STATE [--mock]`, and attach its returned reference to applicable acceptance items. Include the verified image and local link at delivery.

Before planning or reviewing, read the project guidance index and relevant sources. Apply settled conventions directly. Record genuine deviations and missing designs with stable IDs, kind, expected, observed and disposition in spec.deviations or worker deviations. Resolve blocking items before delivery. Use the combined approval option only for explicit consent to both scopes. Archive verified resolutions with `vibe todo KEY --done TOKEN --note "EVIDENCE"`. Confirm behavior choices with the user. Preserve unfinished work, inspect `vibe recover KEY --json` after interruption and never replay an accepted result. Stop only on delivery, explicit stop or a concrete unresolved blocker.

### Sub-agent model selection

Use the smallest capable model within host limits. Reasoning effort never goes above High.

During a retrospective or autonomous learning, distill only reusable differences. Read the target in full and choose replace, append or rewrite per candidate as specified in the recovery reference. Never write project files during learning. Never wait for knowledge review to finish delivery.

## Optional detail

Use `vibe skill --stage NAME` only when needed. Choose planning, decisions, development, review, recovery or usage. Batch actual unsynced Lead calls via `vibe usage` at stage boundaries. Never log arguments, secrets or worker calls.
