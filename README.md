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

## Workflow definitions

[Dual Loop](definitions/workflows/dual-loop/WORKFLOW.md) describes the planning and branch review loops. The [Delivery team](definitions/teams/delivery/roles.contract.md) defines who does the work. The packaged [skills](definitions/skills) provide instructions for those roles. Run `vibe skill` to print the complete [Vibe guide](definitions/skills/vibe/SKILL.md).

Each new portable run retains the selected workflow, team, and skill texts and hashes under `history/<runId>/` in its task directory. Briefs include the skills for the assigned role and step. The design-coverage skill is for review, and the final-verification skill is for verify. Existing runs can continue from their earlier state and snapshots. The definitions describe role instructions and skill assignment. The TypeScript workflow still enforces transitions, authorization, and evidence checks.

## Portable team workflow (M1 implementation)

[The Delivery team contract](definitions/teams/delivery/roles.contract.md) defines the versioned four-role contract and the host dispatch protocol. It binds to no agent product and needs no runtime setting: any host that can create a clean-context worker, report its ID, message it, wait for it and stop it can run it. Dispatch is host-mediated: `vibe dispatch` registers a worker the host created; it does not launch an agent process.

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

Keep per-step checks lightweight, such as lint on changed files or targeted type checking. When browser or visual acceptance applies, run it in final verification after branch review. Retain screenshots when needed and record checks that were blocked.

`vibe resume` reports the next missing gate. Stop a lost native worker before `vibe dispatch-cancel KEY --stopped`. No automatic cleanup removes unfinished code. The original commands without `start --issue` remain the legacy workflow: legacy briefs are Markdown-only, synthetic providers remain possible, and portable review gates do not apply. Legacy runs do not count toward M1 acceptance.

Validation uses the existing suite plus a portable lifecycle integration case. Live Jira and native sub-agent acceptance remains pending until a real task and target repository are supplied.

### Strict portable workflow

Use strict mode after configuring a host that can enforce separate worker identities, protect workflow state, and grant repository write access only to coding workers. The host holds an Ed25519 signing key outside agent access and signs results only after authenticating the worker and its assigned attempt. `--host-enforced` declares that this external setup is in place. The default shared Codex shell cannot provide these guarantees on its own. Give Vibe the host-provisioned public key at start.

```bash
vibe start PROJ-123 --strict --issue /absolute/issue.json \
  --lead-session <main-session-id> --host-enforced --host-public-key /absolute/host-public.pem \
  --skill /absolute/migration/SKILL.md \
  --verify-skill /absolute/browser-verification/SKILL.md
vibe context PROJ-123
vibe plan PROJ-123 --from /absolute/plan.json
vibe review PROJ-123
vibe brief PROJ-123 --role plan-review
```

`--skill` is optional and repeatable. Use it for files shared by the whole task. Use the optional, repeatable `--verify-skill` for BrowserSkill or other project instructions that only the verify worker needs. `vibe review` runs local plan checks. Coding is gated on the independent `plan-review` worker result.

Register the reviewer with `vibe dispatch` as usual. Once the host signs the exact bytes of the worker's result JSON, import it with `vibe result PROJ-123 --from /absolute/result.json --signature /absolute/result.sig`. Reuse that reviewer session for later plan reviews and all rounds of `branch-review`. Register separate workers for coding and verification. If the reviewer is gone, stop it before recording a replacement with `vibe reviewer-replace PROJ-123 --session <new-reviewer-id> --reason "<reason>" --stopped`.

All repository changes, including design-gap TODOs, go through coding dispatch. Use `vibe fix` to queue a follow-up within scope and `vibe extend` for a scope change. In strict mode, both reopen plan review for the new revision. The task directory retains versioned plans, review results, deviations, and checks. See the [strict mode contract](definitions/teams/delivery/roles.contract.md#strict-mode) for artifact paths, result fields, and host requirements.
