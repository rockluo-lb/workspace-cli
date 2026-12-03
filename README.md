# Vibe Flow CLI

Jira-driven, step-based vibe coding workflow CLI. Run commands from the repository you want to change. Task state is stored under `~/.vibe/`.

## Usage

Node.js `>= 22`. Build, then register `vibe` globally:

```bash
pnpm install
pnpm build
pnpm link --global
```

If the shell cannot find `vibe`, run `pnpm setup`, reopen the shell, and link again. Source changes only need another `pnpm build`. Remove the global command with `pnpm unlink --global`.

Without a global install:

```bash
pnpm dev -- start PROJ-123
```

In the target repository:

```bash
vibe start PROJ-123
vibe context PROJ-123
vibe plan PROJ-123
vibe review PROJ-123
vibe code PROJ-123 --step 1
vibe commit PROJ-123 --step 1
vibe verify PROJ-123
vibe pr PROJ-123
```

Other commands: `skill`, `adopt`, `show`, `brief`, `handoff`, `scope`, `code-review`, `done`, `fix`, `extend`, `tweak`, `sync`, `estimate`, `close`, `report`, `learn`, `memory`, `resume`, `abort`, `clean`.

## Productivity records

Each task can carry the data the engineering AI framework asks for: the engineer's with-AI and without-AI estimates (`vibe estimate`, original kept, revisions recorded with a reason), actual human hours and variance reasons (`vibe close`, `na` when unknown), and a JSON/CSV record (`vibe report`, or `vibe report --all` for the workspace). vibe adds what it already knows: phase timing from status changes, agent execution time kept apart from human hours, and rework counts. Estimated savings are labelled as expectations; records with partial or missing data are excluded from saving rates. Run `vibe --help` for options.

## Portable team workflow (M1 implementation)

[roles.contract.md](roles.contract.md) defines the versioned four-role contract and the host dispatch protocol. It binds to no agent product and needs no runtime setting: any host that can create a clean-context worker, report its ID, message it, wait for it and stop it can run it. Dispatch is host-mediated: `vibe dispatch` registers a worker the host created; it does not launch an agent process.

New portable tasks explicitly import retrieved Jira input:

```bash
vibe start PROJ-123 --issue /absolute/issue.json --lead-session <main-session-id>
vibe context PROJ-123
vibe plan PROJ-123 --from /absolute/plan.json
vibe review PROJ-123
vibe brief PROJ-123 --role coding --step 1
# Create a clean-context worker that waits for its brief; then register it and send the brief:
vibe dispatch PROJ-123 --attempt <attemptId> --session <worker-id>
# Worker implements, runs vibe code and vibe handoff, then returns a result:
vibe result PROJ-123 --from /absolute/result.json
vibe commit PROJ-123 --step 1
# After all steps: dispatch/accept branch-review, then dispatch/accept verify.
vibe pr PROJ-123
```

The import format is validated by `src/core/portable/issue-import.ts`:

```json
{
	"version": "1.0.0",
	"source": {
		"provider": "atlassian-mcp",
		"url": "https://YOUR-SITE.atlassian.net/browse/PROJ-123",
		"fetchedAt": "2026-11-30T00:00:00Z"
	},
	"issue": {
		"key": "PROJ-123",
		"summary": "Replace with the retrieved issue summary",
		"description": "Full retrieved description",
		"acceptanceCriteria": ["Actual acceptance criterion"],
		"labels": [],
		"links": []
	},
	"materials": []
}
```

This example describes the shape only; do not use it as real task input. Include retrieved comments and external context in `materials` as `{ "reference": "original URL or comment ID", "content": "retrieved text" }`. Figma and Confluence links need matching material references. The host is responsible for retrieving authentic input; the CLI validates its shape and provenance declarations, not the remote server's authenticity.

Portable tasks require agent-authored plans, emit JSON and Markdown briefs for lead/coding/branch-review/verify, and retain attempt sources and hashes outside the business repository. Coding results must match the command and exit code of the CLI's own checks before commit; workers do not echo command output. Branch review and verify results bind to the current plan, Git HEAD and worktree; repairs invalidate old results, and the next review covers only the changes since the last passing review. Verification includes existing `lint`, `typecheck` and `test` scripts even when omitted from task commands; unit tests run only the test files added or modified on the branch. Configure non-mutating checks for the read-only verify role.

Material retrieved after start, such as a design delivered mid-task, is added with `vibe context KEY --add-material /absolute/material.json`.

`vibe resume` reports the next missing gate. Stop a lost native worker before `vibe dispatch-cancel KEY --stopped`. No automatic cleanup removes unfinished code. The original commands without `start --issue` remain the legacy workflow: legacy briefs are Markdown-only, synthetic providers remain possible, and portable review gates do not apply. Legacy runs do not count toward M1 acceptance.

Validation uses the existing suite plus a portable lifecycle integration case. Live Jira and native sub-agent acceptance remains pending until a real task and target repository are supplied.
