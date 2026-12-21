### Coding and checked commit

Each step may specify `dev`. Use `business` by default for pages, integration and interactions. Use `infra` for shared components, common capabilities and compatibility analysis. For large tasks, use stable module names such as `business:email` or `business:history`. Keep one resumable session per responsibility or module. Commit shared contracts before integrating them. Allow only one active writer per worktree.

Give a small change one Dev and one approved step. For larger work, split by deliverable, scope, and dependency. A shared contract can go to one Dev and its page integration to another after the contract commit. Assign one Dev per step and keep one worker active in the shared worktree. Reuse a coding session across steps of the same responsibility, including fixes.

Read Dev Session on resume. For RESUME, retain the existing native session. For CREATE or REPLACE, prepare a waiting worker. Run `vibe dispatch KEY --role coding --step N --session WORKER_ID`. After registration, message the worker with `briefHash`, `resultTemplate` and the input path. Use `deltaPath` only if the worker retains `previousAttemptId`. Apply changed fields, sources and handoffs and drop removed entries. Start with `focusPath` and `recoveryPath` after context loss. Use `jsonPath` for source lookups and omitted detail. Read required sources, and request only relevant design nodes or file sections. If a worker is unavailable, out of context or repeatedly failing, confirm it stopped, cancel any active dispatch and register a replacement for the same responsibility. Record the reason and task instructions with `--note`. Never ask the user for session IDs. Reuse unchanged sources by hash.

Dev edits only the approved files and runs `vibe code KEY --step N --handoff "<change and remaining work>"`. On `VERIFY_FAILED`, fix the issue or return the blocker. Use changed-file lint, targeted type checking, or another lightweight check from the brief. Passing checks write a local handoff. Dev returns JSON such as `{"attemptId":"<assigned ID>","verdict":"pass","summary":"Changed …"}`. Vibe retains the raw result and generates the report. Never edit a worker result. Request corrections from the worker. Lead runs `vibe finish KEY --from /absolute/result.json` before dispatching the next step.

### Sub-agent model selection

Before each dispatch, Lead chooses the smallest available model and lowest reasoning effort that can reliably handle that assignment. Judge the worker's actual scope even when the overall task is Complex. Respect host capabilities, role isolation and reviewer requirements.

- Prefer a fast, low-cost model with Low effort for routine Verify (run predefined checks and report unambiguous results), simple context collection and small copy or style edits.
- Use standard effort for behavior checks that need interpretation. Escalate for ambiguous failures, conflicting evidence, permissions or cross-module risks. A failing test alone is a result to report.
- Keep every required check and evidence item. Pass only relevant context and summarize outcomes with artifact paths instead of repeating full logs.

Reasoning effort never goes above High. Respect host limits and explicit user preferences.

For a small correction after committed steps, register explicit tracked files before editing with `vibe fix KEY --message TEXT --file PATH`. Queue related fixes while clean. Follow the returned action. For a local FIX ID, Lead or the existing Dev corrects only the named files. Reproduce the issue, check the relevant behavior and inspect the diff. Lead runs `vibe fix KEY --finish FIX-001 --note "CHINESE EVIDENCE"` using the actual ID. The command checks and commits the repair. Retry the same ID after interruption. Preserve unrelated work. No separate dispatch, handoff or result is needed. Resume for branch review and verification once at delivery.

Only a failed defined acceptance criterion requires the standard repair loop. Use `--failed-acceptance ID` for a confirmed failure missing from current receipts. A linked criterion, finding, TODO or external blocker alone does not establish failure. Fix uncommitted steps in place. Amend the plan for changed requirements or new scope.
