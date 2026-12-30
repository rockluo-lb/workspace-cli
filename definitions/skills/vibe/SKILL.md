---
name: vibe
description: Guide a Vibe CLI delivery task from Jira intake through local PR draft.
---

# Vibe-CLI Skill Guide for AI Agents

Reply and write human-facing records directly in Simplified Chinese. Preserve raw evidence, identifiers, commands and exact replies.

## Entry and planning

Run `vibe skill` once per context, then `vibe resume KEY --json` in the target project. Use JSON output. Reload after explicit updates and refresh changed stages once per Workflow Guide revision. Use `vibe skill --stage NAME` as needed: planning, decisions, development, review, recovery or usage.

- Follow `lead.state`, `lead.action` and `lead.worker`. Continue until delivery, explicit stop or a concrete blocker. After compaction or a host change, resume with Task Continuity. Hook hints are context only. Preserve edits and never replay accepted work.
- Only on TASK_NOT_INITIALIZED, use the planning reference and start immediately with the real snapshot via `vibe start KEY --issue -`. Include requested skills, confirmed migration options and any user-specified base. Use `--lead-session` only if detection fails. Ask for a missing base and run `vibe base KEY --base BRANCH`. Never restart without explicit authorization.
- For ASK_USER or lead.requiresUser, ask the current question via host tool or chat with choices, scope, risk and recommendation. Wait for the reply and run all commands yourself. For approvals inspect `vibe decision KEY` before asking and use question.options verbatim. Describe the proposal in the question, never in the option labels. For a displayed approval, start one read-only `vibe decision KEY --wait APPROVAL_ID --json` alongside the question when the host can receive both. Follow the decisions reference. Recheck `vibe resume KEY --json` before acting. Never repeat a recorded decision. Only after explicit chat consent for a still-pending ID run `vibe decision KEY --approve ID --reply "EXACT ANSWER"`. Combined approval requires both scopes. Silence and “continue” never authorize approval.
- Read local records only. Never inspect Vibe data via browser, screenshots or web APIs. Use `vibe show KEY --section requirement|plan|progress|acceptance|todos --json` on demand. Supply JSON on stdin with `-` or use CLI-assigned draft paths only. Never edit retained evidence or derive paths from host stores. On interruption inspect `vibe recover KEY --json`. For incompatible data follow the recovery reference and repair the task locally.
- Before planning or reviewing, check the guidance index, applicable rules and existing code. Treat memory as reference. Apply settled defaults. Record real deviations and design gaps with stable IDs per the decisions reference. Resolve material questions, map acceptance IDs to steps and submit `vibe plan KEY --from -`. Use the plan → review → plan loop until independent approval.

## Multi-Agent Roles

Only Lead handles lifecycle hooks and recovery. Workers execute their assigned brief and return results to Lead. Create or resume the indicated worker and register it before messaging. Confirm availability. For a lost worker follow recovery before replacing it. Send briefHash, templatePath and focusPath. Include recoveryPath for a replacement or lost context. Substitute deltaPath for focusPath only when the same worker retains previousAttemptId. Use jsonPath for omitted details. Wait for the result. Pass exact worker JSON on stdin or via resultDraftPath. For INVALID_RESULT ask the assigned worker to correct the current attempt.

- Dev owns planned edits. Reuse one session per business or infra responsibility. Keep comments for critical constraints or deviations. Use lightweight step checks. Dev runs `vibe code KEY --step N --handoff "SUMMARY"`. Resolve VERIFY_FAILED before passing. Lead runs `vibe finish KEY --from -` once per step.
- Lead imports other results via `vibe result KEY --from -`. Branch review sub-agent reuses the independent plan reviewer. Use `vibe fix KEY --message TEXT --file PATH` for scoped repairs. Repeat `--finding ID` for each addressed branch finding and add `--todo TOKEN` when applicable. Only confirmed criterion failure warrants `--failed-acceptance ID`. Current matching failures route automatically.
- For a local FIX ID follow development guidance. Lead or the existing Dev repairs, checks and finishes it without a new step or worker. Review and verify the batch once at delivery. Close only verified TODOs via `vibe todo KEY --done TOKEN --note "EVIDENCE"`. Amend or extend for changed scope.
- A separate verify sub-agent follows review guidance for final checks, eligible evidence reuse and screenshots. For local and test visual checks, default to external desktop Google Chrome with `--disable-web-security` and the verifier brief’s dedicated project `--user-data-dir`. Prefer Tencent BrowserSkill in that profile only. Keep normal security for production and cross-origin behavior tests. Never use the built-in browser. Retain inspected screenshots via `vibe screenshot`, cite them in acceptance evidence and share images and local links at delivery. Resolve blocking items. Report remaining TODOs and evidence with the local `vibe pr KEY` draft. Publishing requires authorization.

### Sub-agent model selection

Use the smallest capable model within host limits. Reasoning effort never goes above High.

Batch only uncollected Lead calls via `vibe usage`. Never log arguments, secrets or worker calls. At delivery, Lead uses `vibe memory learning --evidence KEY` when reusable evidence exists. Follow `vibe skill --stage recovery` to distill supported rules once per behavior. Skip unavailable libraries and one-off notes. Never write project files during learning or block delivery on knowledge review.
