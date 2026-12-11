# Frontend Lead to Dev dispatch example

Use this example when a frontend task crosses a shared contract and a feature boundary. Lead owns scope, interface decisions, and dispatch. Dev means the existing `coding` role. A local copy change in `src/routes/orders/OrdersList.tsx` can be one approved step with one Dev. Split a larger change where the deliverables have separate file scopes and a clear prerequisite.

## Worked example

The plan and receipts below use an existing strict run with acceptance tracing.

A task adds a status filter to an orders list. The existing `FilterSelect` is also used by the invoices list, and its `onChange` signature already accepts `undefined`. Lead inspects both callers and chooses an additive reset option that keeps the callback signature. Orders owns the selected status and applies it to the list. The control receives the current value and emits changes through its existing callback. The invoices caller keeps its current behavior when it omits the new option.

Use the IDs emitted by `vibe context KEY` for the actual ticket. The example uses the IDs for the following exact criteria.

- `AC-affd6eb560ca` The orders list can be filtered by status and cleared to show all orders.
- `AC-32878353050c` A status with no matching orders shows the existing empty state.
- `AC-ebfc5cca3480` The invoices list keeps its current filter behavior when the new reset option is omitted.

### Lead's plan

Lead saves a plan like the one below and imports it with `vibe plan PROJ-123 --from /absolute/plan.json`. Step 1 owns the shared interface and step 2 owns the page integration. The dependency is recorded in step 2's description and enforced operationally by dispatching it after step 1 is committed. Adapt the example paths and commands to the project.

```json
{
	"summary": "Add a status filter to the orders list and preserve invoice filter behavior.",
	"decisions": [
		{
			"question": "Where should reset behavior and selected status live?",
			"answer": "The shared control exposes an optional reset label and uses its existing change callback. Orders owns the status value and filtering.",
			"source": "lead"
		}
	],
	"steps": [
		{
			"title": "Add the optional reset affordance to FilterSelect",
			"description": "In FilterSelect, add an optional resetLabel string. Render the reset action only when resetLabel is provided. On activation, emit undefined through the existing onChange callback. Inspect the invoices caller without editing it.",
			"acceptanceIds": ["AC-affd6eb560ca", "AC-ebfc5cca3480"],
			"expectedFiles": ["src/components/filters/FilterSelect.tsx"],
			"verifyCommands": ["pnpm exec eslint {files}"],
			"commitMessage": "add an optional reset action to FilterSelect"
		},
		{
			"title": "Wire OrdersList to the status filter",
			"description": "After step 1 is committed, use FilterSelect with the reset label in OrdersList. Keep the selected status in OrdersList, derive visible rows from it, and use the existing empty state for zero matches. When the callback emits undefined, show all orders.",
			"acceptanceIds": ["AC-affd6eb560ca", "AC-32878353050c"],
			"expectedFiles": ["src/routes/orders/OrdersList.tsx"],
			"verifyCommands": ["pnpm exec eslint {files}"],
			"commitMessage": "filter orders by status"
		}
	],
	"sharedImpacts": [
		{
			"id": "filter-select-reset",
			"interface": "FilterSelect resetLabel option and existing onChange callback",
			"owner": "src/components/filters/FilterSelect.tsx",
			"affectedCallers": ["src/routes/orders/OrdersList.tsx", "src/routes/invoices/InvoiceList.tsx"],
			"compatibility": "The new label is optional and the callback signature stays the same. Invoices sees its existing control with the option omitted.",
			"checks": [
				"Inspect the omitted-option path in branch review.",
				"Verify existing invoice filtering in final verification."
			],
			"rollback": "Remove the OrdersList usage first, then remove the optional affordance if no caller uses it.",
			"acceptanceIds": ["AC-affd6eb560ca", "AC-ebfc5cca3480"],
			"stepIds": [1, 2]
		}
	]
}
```

Requests that change an approved requirement or shared interface go back to lead. When applicable, lead records the source and decision in `requirementRevisions` or adds a record describing the change to `sharedImpacts`. Link the affected criteria and steps, apply it with `vibe plan KEY --amend --from /absolute/changes.json`, and send the revised plan to the same reviewer.

### Lead's message to Dev

After the independent plan review passes, build `vibe brief PROJ-123 --role coding --step 1`. The host starts a waiting Dev, lead registers it with `vibe dispatch PROJ-123 --attempt ATTEMPT_ID --session DEV_1_ID`, and then sends the message. The brief supplies the canonical scope and snapshots. This is an example message for the second Dev, sent after lead accepts and commits the first step and registers the new session for step 2.

```text
Implement step 2 for PROJ-123. Read the generated brief at <jsonPath>.
Use the attempt ID and briefHash from the vibe brief output. Use the session ID registered for the current dispatch.

Outcome and scope
- Wire the status filter in src/routes/orders/OrdersList.tsx.
- Own AC-affd6eb560ca and AC-32878353050c as listed in acceptanceTrace.
- Read the shared control from the committed step 1. It accepts an optional resetLabel and emits undefined on reset through the existing callback.
- Keep selected status in OrdersList, derive the visible rows, and use the existing empty state. Edit only the file in step.expectedFiles.

Checks and return
- Run vibe code PROJ-123 --step 2 for the lightweight checks in the brief.
- After it passes, run vibe handoff PROJ-123 --step 2 --text "Wired OrdersList to FilterSelect. Reset restores all rows. Empty results use the existing empty state."
- Write the report at the brief's reportPath. Return the coding result with the check and handoff information from the CLI.
- If the committed contract differs or the work requires files outside scope, send lead the concrete mismatch and your open question before changing scope.
- Lead handles the commit. Browser and visual acceptance happen in final Verify.
```

An example Dev result follows. Substitute the actual dispatch values, report and handoff paths, and exact command and exit code returned by `vibe code`.

```json
{
	"contractVersion": "1.0.0",
	"runId": "<runId from brief>",
	"attemptId": "<attemptId from brief>",
	"jiraKey": "PROJ-123",
	"sessionId": "<registered Dev session>",
	"briefHash": "<briefHash from vibe brief>",
	"role": "coding",
	"step": 2,
	"verdict": "pass",
	"changedFiles": ["src/routes/orders/OrdersList.tsx"],
	"checks": [
		{
			"command": "pnpm exec eslint 'src/routes/orders/OrdersList.tsx'",
			"code": 0
		}
	],
	"reportPath": "<reportPath from brief>",
	"handoffPath": "<logPath from vibe handoff>",
	"openQuestions": []
}
```

### Close the review and verification loops

1. Use the same independent reviewer for plan review, branch review, and re-review. In plan review, confirm the order, scope, and check for each criterion. In branch review, inspect the shared contract, both callers, and the clear and empty-state paths. If the reviewer finds a regression, lead routes the repair through a coding step and reuses the same reviewer for the renewed plan and branch reviews.
2. After branch review passes, final Verify checks the orders path with matching rows, no matching rows, and a reset back to all rows. It also checks invoice filtering with the new option omitted. Browser checks and any applicable screenshots belong here. Record the expected and observed outcomes for each acceptance ID and retain evidence or report the specific blocker.

## Further reading

- Decide which component owns each piece of state. [React · Thinking in React](https://react.dev/learn/thinking-in-react)
- Review shared component APIs and composition. [Vercel · Composition Patterns](https://github.com/vercel-labs/agent-skills/blob/main/skills/composition-patterns/SKILL.md)
- Give an implementer the task, dependencies, and expected return. [Superpowers · Implementer prompt](https://github.com/obra/superpowers/blob/main/skills/subagent-driven-development/implementer-prompt.md)
- Describe file scope and dependency order. [GitHub Spec Kit · Task template](https://github.com/github/spec-kit/blob/main/templates/tasks-template.md)
