---
name: vibe
description: Guide a Vibe CLI delivery task from Jira intake through local PR draft.
---

# Vibe-CLI Skill Guide for AI Agents

Run `vibe skill` as lead before starting a task. The command prints this guide. If you are a dispatched worker, follow your brief and its required sources. Follow the role and stage sources identified by the brief. Reuse a retained source while its content hash stays the same.

## Portable tasks

For tasks started with `vibe start --issue`, follow the [Delivery team contract](../../teams/delivery/roles.contract.md) instead of the legacy role-reuse instructions below. It is host-neutral: any agent host that can create a clean-context worker, give lead its ID, message it, wait for it and stop it can run it, with no platform setting. Portable roles use registered dispatch, JSON plus Markdown briefs and accepted results; branch review is incremental, and a coding worker may be reused only for retries of the same step. The remainder of this guide describes legacy tasks unless otherwise noted.

### Strict portable tasks

For `vibe start --strict`, follow the strict mode section in the [Delivery team contract](../../teams/delivery/roles.contract.md#strict-mode). Confirm that the host can enforce role permissions and sign results for authenticated workers before starting. Lead records user decisions and dispatches one independent reviewer for `plan-review`, `branch-review`, and all re-reviews. Lead dispatches all repository edits, including minor fixes and design-gap TODOs, to coding workers. Resume the reviewer with the new brief path, attempt, and changed evidence. A worker reads the retained rule and skill sources supplied by its brief. A returning worker can reuse rules it has already read by matching their content hashes.

A small change can stay in one approved step with one coding worker. Split larger work by deliverable and dependency, such as shared infrastructure, business logic, and integration. Define the file scope and checks for each step, then dispatch one primary coding worker per approved step in dependency order. Keep one active dispatch in the shared worktree. Reuse a coding session only to retry its assigned step.

For UI migration, include each interaction and state in the plan. The reviewer can inspect design evidence, source code, and diffs during both review loops. Record missing designs, deviations, and their disposition. Run browser acceptance, UI smoke checks, and screenshots when applicable only in final verification after branch review. Retain the evidence and any blocked checks in the verification record.

## Overview

`vibe-cli` is a Jira-driven step-based vibe coding workflow CLI. It orchestrates the full lifecycle of a development task: from Jira issue analysis, through planning and execution, to PR generation. As an AI agent, you use vibe-cli to manage structured, auditable, and incremental code changes tied to Jira tickets.

**Binary:** `vibe` (run from the project root directory). If interrupted, use `vibe resume <JIRA_KEY>` for the next action.

---

## Workflow Lifecycle

```mermaid
flowchart TD
    Start[start] --> Context[context] --> Plan[plan] --> PlanReview[plan review]
    PlanReview -->|not approved| Plan
    PlanReview -->|approved| Code[code]
    Code --> Check[simple check] --> Commit[commit]
    Commit -->|next step| Code
    Commit -->|all steps committed| BranchReview[branch review]
    BranchReview -->|must-fix items| Fix[fix]
    Fix -->|strict portable| PlanReview
    Fix -->|other tasks| Code
    BranchReview -->|no must-fix items| Verify[verify]
    Verify --> PR[PR draft only]
```

This workflow has **two enforced loops**:

- **plan → review → plan** (before any code): drives uncertainty down until the plan is `plan_approved`. Prevention layer.
- **branch review → fix → branch review** (after all steps are committed): one review of the whole branch diff, repeated until it returns no must-fix items. Detection layer — this is where over-engineering is caught, because only a real diff reveals unnecessary abstraction.

Each step in between runs only a lightweight check with `vibe code` before commit. Use changed-file lint, targeted type checks, or other simple existing checks where applicable. There is no per-step review. Browser and visual acceptance belong to final verification after branch review.

| Phase            | Command                                          | Description                                                                                                                |
| ---------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| 0. Prerequisite  | `vibe skill`                                     | Print this guide. Read it before every other command                                                                       |
| 1. Initialize    | `vibe start <JIRA_KEY>`                          | Create branch, fetch Jira issue, save context                                                                              |
| 2. Context       | `vibe context <JIRA_KEY>`                        | Resolve Figma/Confluence links, analyze repo and project conventions                                                       |
| 3. Plan          | `vibe plan <JIRA_KEY>`                           | Generate step-by-step execution plan                                                                                       |
| 4. Plan Review   | `vibe review <JIRA_KEY>`                         | Score plan uncertainty, surface open questions; loops back to plan until approved                                          |
| 5a. Brief        | `vibe brief <JIRA_KEY> --role <role> --step <N>` | Lead writes the brief the next sub-agent reads instead of the full skill and context                                       |
| 5. Code          | `vibe code <JIRA_KEY> --step <N>`                | Coding sub-agent implements the step and lints the changed files                                                           |
| 6. Commit        | `vibe commit <JIRA_KEY> --step <N>`              | Lead commits the step once `vibe code` has passed. No per-step review                                                      |
| 7. Branch Review | `vibe brief <JIRA_KEY> --role branch-review`     | After the last step, one review sub-agent reviews the whole branch; must-fix items go through `vibe fix` until none remain |
| 8. Verify        | `vibe verify <JIRA_KEY>`                         | Verify sub-agent runs task-level verification (lint, typecheck, test)                                                      |
| 9. PR            | `vibe pr <JIRA_KEY>`                             | Lead agent generates a PR **draft** report only — never auto-pushes or opens a PR                                          |

---

## Multi-Agent Roles

vibe work is done by one lead agent and several sub-agents. Preparation sub-agents run `vibe skill` first. Coding and branch review sub-agents do not: the lead runs `vibe brief` for each of them, and the brief carries the role rules, the step, the user's decisions, and the matching project rules. The verify sub-agent needs only the lead's prompt.

### Lead agent

The agent that receives the user's first message is the lead for the whole task. It owns the conversation with the user and the task state:

- runs `vibe start`, `vibe brief`, `vibe commit`, `vibe fix`, `vibe extend`, `vibe tweak`, `vibe sync`, `vibe pr`, `vibe estimate`, `vibe close`, `vibe report`, `vibe resume`, `vibe scope`, and `vibe abort`
- asks the user for the two estimates once the plan is approved and before the first coding step, and for actual hours when the task is done. Hours are the engineer's judgment: never fill them in from agent timings, never guess them, and record `na` when the user cannot say
- when one ticket touches several repositories, starts every one of them with the same `--group <id>` (usually the Jira key), or joins already started tasks with `vibe group <JIRA_KEY> --join <id>`. The ticket is then estimated once, decisions answered in one repository are not asked again in another, and the ticket is reported once
- decides when to dispatch sub-agents, picks each sub-agent's model and reasoning effort by task complexity, never above its own model and reasoning effort, and writes their prompts
- is the only agent that asks the user questions. Sub-agents return open questions to the lead instead of guessing
- reads each sub-agent's result and the reports under `reports/` before moving to the next phase
- does not write feature code and does not review its own diff. The one exception is `vibe tweak`: a change of at most 3 files and 40 lines (a padding, a copy string, a class name) that the lead edits, the CLI checks and commits as a step

Dispatch one sub-agent at a time. Sub-agents share one worktree and one task state, so two of them must never run vibe commands or edit files at the same time.

### Sub-agent reuse by role

For legacy tasks, reuse sub-agents within a coherent scope. A resumed agent retains the rules, conventions, and code it has already read. The lead can assign separate coding workers to distinct areas of a larger task.

| Role                                     | Reused for                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| coding                                   | related plan steps in the same scope, their `VERIFY_FAILED` retries, and related follow-up fixes |
| branch review                            | the branch review and its reruns after fixes                                                     |
| verify                                   | every `vibe verify` run                                                                          |
| preparation (context, plan, plan review) | the same preparation work; usually the lead does it itself                                       |

How to reuse:

- Record each agent's ID and model when it first returns. Resume it with the Task tool's `resume` parameter and that ID
- A resumed prompt is short: the new `vibe brief` path and what changed. Tell the agent to read only the brief's Step, Decisions already made, and Lead notes sections, plus any rule file it has not read yet
- For a fix step in a worker's scope, resume that worker with the new brief path and findings. Assign a suitable worker when the fix has a separate scope
- The lead still commits every step itself with `vibe commit` and checks `git status --short` before dispatching the next step
- Coding and review are always different agents. Never resume the coding agent to review, and never resume a review agent to write code

One coding worker can cover a small task. For a larger task, group related steps into coherent scopes, such as shared infrastructure and business behavior. Pick each worker's model and reasoning effort for the most complex step it owns (see [Sub-agent model selection](#sub-agent-model-selection)). A resumed worker keeps its original model.

Start and record a coding worker for each new scope. Replace an existing worker and record the replacement when:

- the resume call fails, for example because the agent ID is no longer available in this session
- the agent returned a wrong or incomplete result twice in a row; the new agent is one tier higher, capped at the lead's model and reasoning effort (see [Sub-agent model selection](#sub-agent-model-selection))
- a `vibe fix` step needs a higher tier than the current agent's model

A new coding agent gets the full brief for its first step, plus a `--note` summarizing what earlier steps already built.

### Preparation phase: lead decides

The lead may run `vibe context`, `vibe plan`, and `vibe review` itself, or dispatch a sub-agent for any of them. Dispatch a sub-agent when the work is large enough to crowd the lead's context, for example:

- many Figma frames, Confluence pages, or a reference repository to read for `vibe context`
- a plan spanning several modules or apps
- a review with many open questions that need code research before they reach the user

A preparation sub-agent returns a short summary, the report path, and any open questions. The plan → review → plan loop and its user questions still go through the lead.

### Coding phase: coding sub-agent per step, simple check only

For every step N the lead dispatches one primary coding worker. Resume a worker who owns the step's scope, or assign one to a new scope (see [Sub-agent reuse by role](#sub-agent-reuse-by-role)). Never use `vibe done` here, because it adds a per-step code review.

Before each dispatch, the lead runs `vibe brief <JIRA_KEY> --role coding --step N` and passes the returned `reportPath` in the prompt. Add anything the brief cannot know, such as branch review findings for a fix step, with `--note`.

1. **Coding sub-agent**
    - reads only its brief; it opens `context.md` or an on-demand rule only when the brief says the step needs it
    - makes the code changes for step N only
    - runs `vibe code <JIRA_KEY> --step N` for the configured lightweight checks, typically lint on files changed by this step. On `VERIFY_FAILED`, fixes the code and runs it again
    - after the check passes, runs `vibe handoff <JIRA_KEY> --step N --text "<what changed, key files, anything left>"`. The note is appended under the task's `logs/handoff.md` in the workspace state directory and is never a git commit
    - leaves full task checks, browser acceptance, UI smoke checks, and screenshots to final verification
    - does not run `vibe commit` or `vibe learn`
    - returns the changed files, the verify result, and the handoff path
2. **Lead commit**
    - once `vibe code` has passed, the lead runs `vibe commit <JIRA_KEY> --step N` and moves to step N+1

No review of any kind runs during the coding phase, whatever the step's tier: no review sub-agent and no `vibe code-review`. Reading the diff against conventions happens once, in the branch review phase.

### Branch review sub-agent: required after coding

After all steps are committed and before verification, the lead runs `vibe brief <JIRA_KEY> --role branch-review` and dispatches one review sub-agent for the whole branch:

- reads its brief, which lists every step, the rules matching all changed files, and the exact diff range (from the parent of the first step commit to `HEAD`)
- reads that diff against the rules in the brief, covering every step
- applies the over-engineering and convention rules from the code review loop, including the single-file split rule
- does not edit files
- returns its must-fix items, each with the file, the problem, and the step it belongs to

If the list is not empty, the lead runs `vibe fix <JIRA_KEY> --message <text> --file <path>` for the fixes, runs that fix step through the coding phase, and resumes the branch review sub-agent to review again. Move on to verification only when the must-fix list is empty.

### Verification phase: verify sub-agent, required

After all steps are committed and branch review passes, the lead MUST dispatch a verify sub-agent:

- runs `vibe verify <JIRA_KEY>`
- when applicable, runs browser acceptance and UI smoke checks in the final verification environment. Records results and any required screenshots, and names blocked checks and their reasons
- does not edit files
- compares the commands that actually ran against the `scripts` in `package.json`. When the project has lint, typecheck, or test scripts that `verify.taskCommands` skipped, it lists them as missing, so the lead can add them to the config or run them separately
- returns each command with its exit code, the failing output, the missing scripts, and the path to `verify-report.md`

A verify run that skipped an existing `test` script does not count as a pass until the lead has run the tests.

If verification fails, the lead runs `vibe fix <JIRA_KEY> --message <text> --file <path>` to append a fix step, then runs that step through the coding phase: coding sub-agent, lead commit. Then it resumes the verify sub-agent to run `vibe verify` again. Only after a verify sub-agent reports a pass does the lead run `vibe pr`.

### Sub-agent model selection

The lead picks a model and a reasoning effort for every sub-agent based on how complex that sub-agent's task is. Do not use one setting for everything. Rate each coding worker by the most complex step in its assigned scope.

**Hard ceiling:** no sub-agent may exceed the lead's model or reasoning effort, including replacements and escalations.

| Complexity | Typical tasks                                                                                                                                                                                                  | Model                                                | Reasoning effort                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------- |
| Low        | `vibe verify`; a step that touches 1–2 files with no new logic (copy, config, styles, types); `vibe context` with few links                                                                                    | Fast, low-cost model                                 | Low                             |
| Medium     | a normal feature step within one module; code review of a small diff; `vibe plan` for a single module                                                                                                          | Default model, if it is not stronger than the lead's | Medium, capped at the lead's    |
| High       | cross-module or cross-app plans; work that ports code from a reference repository; plan review with many open questions; steps with state, permissions, data flow, or concurrency; code review of a large diff | The lead's own model                                 | The lead's own reasoning effort |

Rules:

- When unsure whether a model is stronger, omit the `model` parameter to inherit the lead's model
- A model slug that encodes a reasoning level (for example `-high` or `-medium`) counts as that reasoning effort; a slug whose level is above the lead's is not allowed
- Reasoning effort never goes above High, and never above the lead's, even when escalating. Do not use extra-high, max, or similar levels
- The branch review sub-agent's model and reasoning effort are never weaker than the strongest coding sub-agent used in the task
- Replace an agent after two consecutive wrong or incomplete results as described under [Sub-agent reuse by role](#sub-agent-reuse-by-role). At the lead's level, split the step or ask the user instead
- A `vibe fix` step is rated by the failure it fixes, not by its size. It stays with the current coding agent unless it needs a higher tier
- When the user names a model, use it if it is within the ceiling. If it is stronger than the lead's model or effort, tell the user it exceeds the lead's level and ask before using it

### Sub-agent prompt contract

Each sub-agent prompt from the lead includes:

- the Jira key, the step number (if any), and the role: context, plan, review, coding, code review, or verify
- the chosen model, reasoning effort, and complexity tier
- for coding, review, and branch review: the brief's `reportPath`, and the instruction to read it instead of running `vibe skill`. The brief already lists the allowed commands, the result format, the user's decisions, and the project rules, so the prompt does not repeat them
- for other roles: the exact vibe commands the sub-agent may run and must not run, the user's answers so far that affect this work, and the result format to return

When resuming an agent, send only what changed: the new brief path and the sections to read, or the review findings for a fix round.

Keep the prompt short. Do not paste rule files or `context.md` into it; put task-specific instructions in the brief with `--note`. User answers that change the plan belong in the plan's `decisions`, which every brief includes.

---

## Agent Loop Model: plan → review → plan

This workflow enforces a deliberate loop to drive down uncertainty before any code is executed:

1. **Plan**: `vibe plan <JIRA_KEY>` generates a step-by-step plan (with assumptions and risks).
2. **Review**: `vibe review <JIRA_KEY>` evaluates the plan and produces:
    - an `uncertaintyScore` (0–1) compared against `review.uncertaintyThreshold` (default `0.2`)
    - a list of `openQuestions` covering divergence/scope/design/verification/context gaps
    - an `approved` verdict
3. **Decision**:
    - If **not approved** (score above threshold), the task returns to `planned`. You MUST:
        - Take the `openQuestions` and **ask the user** to resolve divergence and uncertainty (see next section).
        - Incorporate the answers into the plan file: record each answer in `decisions` (with the question text copied verbatim from `review.md`), update the steps, then rerun `vibe plan <JIRA_KEY> --from <file>`.
        - Run `vibe review` again. Repeat until approved (or until `review.maxIterations` is reached).
    - If **approved** (uncertainty low enough), the task moves to `plan_approved` and the lead may dispatch the first coding sub-agent.

**Hard rule:** `vibe code` will fail with `PLAN_NOT_APPROVED` if the plan has not been reviewed and approved. Never skip the review loop.

### Handling divergence & uncertainty — ask the user

Whenever the review surfaces open questions, or you otherwise encounter divergence (e.g. differences between target apps or environments, ambiguous acceptance criteria, missing Figma context, unclear file scope), you MUST pause and ask the user to clarify before continuing the loop. Do not guess or silently pick a direction on decisions that materially change the plan. Fold the user's answers back into the next `vibe plan` iteration.

---

## Implementation and Branch Review

Follow the coding and branch review roles above. `vibe commit` fails with `STEP_NOT_CHECKED` until `vibe code` passes. Do not bypass this gate with manual git commands or `--dry-run`.

`vibe code-review` remains an optional CLI heuristic for humans and `vibe done`; it is not part of the agent workflow.

### Avoiding over-engineering (what the branch review checks)

Apply YAGNI ruthlessly. The coding sub-agent checks its own diff against these rules, and the branch review enforces them:

- **No speculative abstraction.** Do not add interfaces, factories, managers, wrappers, strategy/adapter layers, or "base" classes for a single concrete use case. Inline it until a second real caller exists.
- **No unused extension points.** No config flags, hooks, or generic parameters that nothing currently uses.
- **Minimal diff.** Prefer modifying existing files over creating new ones. Prefer deleting code over adding parallel code paths.
- **No new dependency** unless nothing existing can do the job; justify it explicitly if the diff touches `package.json`.
- **Scope discipline.** Only touch what the step's `expectedFiles` implies.

The branch review also checks a step for more than `codeReview.maxInsertions` (default 1000) inserted code lines, abstraction-smell filenames (`*-factory`, `*-manager`, `*-wrapper`, `utils`), dependency manifest changes, and missing tests for large source changes.

**Single-file size rule.** A code file that the branch creates or grows past `codeReview.maxFileLines` (default 300 lines) is checked for splitting. Files that were already over the limit before the task are not flagged. The branch review sub-agent reads the file and decides:

- if it has a clear split boundary (a self-contained sub-component, hook, utility, type group, or constant table), splitting is a must-fix item
- if it has no clear boundary, the file stays as is, and the branch review sub-agent states why in its result

The line-count and single-file rules only count code. Tests (`*.test.*`, `*.spec.*`, `test/`, `tests/`, `__tests__/`) and docs (`*.md`, `*.mdx`, `*.mdc`, `doc/`, `docs/`, `spec/`, `specs/`) are left out of them, so a docs-only or test-heavy step is not flagged for size.

### Reviewing against project conventions and current best practices

Before you review (and before you fix findings), gather both kinds of standards:

1. **Project conventions (authoritative).** Sub-agents get them from their `vibe brief`: `AGENTS.md` and the `.cursor/rules` files that apply to the step are included in full, the rest are listed for on-demand reading. Project rules always win over generic advice.
2. **Latest external standards (reference).** Look them up only when the change uses a library API the repo does not use yet, or involves a non-trivial design decision:
    - use **context7** to fetch the latest docs for that library
    - use **WebSearch** for current design pattern / best practice guidance on that decision
      Then apply what you learned only where it does not conflict with project conventions, and only where it simplifies the code. Never introduce a pattern just because it is modern — that is itself over-engineering.

---

## Command Reference

### `vibe skill`

Print this prerequisite guide. Coding and branch review sub-agents read their brief instead.

---

### `vibe start <JIRA_KEY>`

**Purpose:** Initialize a new task from a Jira issue.

**What it does:**

1. Validates the Jira key against `jira.allowedPrefixes` in the workspace config (empty by default, which accepts any `<PREFIX>-<NUMBER>` key)
2. Ensures git worktree is clean
3. Fetches the Jira issue, its links (Figma, Confluence), and comments
4. When the issue reads like a cross-repo port, stops until `--confirm-target` is passed. Optional `--source <path>` records a read-only reference repository
5. Creates a feature branch from `branchPattern` (default: `feat/<JIRA_KEY>`), cut from `--base` when given, otherwise from the current branch
6. Prints the write target, base branch, and feature branch, then saves issue data and links

**Usage:**

```bash
vibe start PROJ-123
vibe start PROJ-123 --base origin/feat/PROJ-100          # cut from a branch the user named
vibe start PROJ-123 --base origin/feat/PROJ-100 --group PROJ-123   # one ticket in several repositories
```

**`--base <branch>`:** pass the branch the user names as the base. It is checked on the remote before anything else, and fetched fresh, so a stale local tracking ref of a branch deleted on the remote is never used. When the branch is not on the remote, start fails with `BASE_NOT_FOUND` and lists similar remote branches (shared name parts, nearest ticket number). Ask the user which one to use; never pick one yourself. A branch that exists only locally is accepted with a warning that the PR has no remote target. The remote branch is recorded as the PR target.

**`--group <id>`:** see [`vibe group`](#vibe-group-jira_key---join-id).

---

### `vibe context <JIRA_KEY>`

**Purpose:** Build rich context from Jira, Figma, Confluence, and the local repo.

**What it does:**

1. Resolves Confluence page content from linked URLs
2. Resolves Figma design context (node info, text, components, layout hints)
3. Fetches GitHub repository metadata
4. Analyzes the local repo structure (package manager, apps, routes, UI framework)
5. Generates a `context.md` report in the task's reports directory

**Usage:**

```bash
vibe context PROJ-123
vibe context PROJ-123 --add-material /abs/figma-update.json   # portable tasks
```

`--add-material` adds material retrieved after start, for example a design delivered mid-task, to the imported issue before the context is rebuilt. The file holds one `{ "reference": "<URL or comment ID>", "content": "<retrieved text>" }` or an array of them; a URL reference that is not yet a task link is added as a link. Only portable tasks accept it.

**After this:** Run `vibe plan <JIRA_KEY>`

---

### `vibe plan <JIRA_KEY>`

**Purpose:** Generate a step-by-step execution plan.

Saves ordered steps in `plan.json` and renders `plan.md`. The default skeleton has 3–7 steps; import a concrete plan using the format below.

**Usage:**

```bash
vibe plan PROJ-123
vibe plan PROJ-123 --from plan-draft.json
```

Without `--from`, the generated steps are only a skeleton (generic titles, few or no `expectedFiles`). Use it to see the shape, then write the real plan in a JSON file and import it with `--from`. Do not edit `plan.json` in the state directory by hand.

`--from` file format. Only `steps[].title` is required:

```json
{
	"summary": "One-line goal of the task",
	"assumptions": ["Things the plan relies on that the user has not confirmed"],
	"risks": ["Known risks that still need an answer"],
	"decisions": [
		{
			"question": "Risk, assumption, or open-question text, copied verbatim",
			"answer": "What the user decided",
			"source": "user"
		},
		{ "question": "Another question the lead filled in", "answer": "The lead's default", "source": "lead" }
	],
	"steps": [
		{
			"title": "Add reporting API types",
			"description": "What this step changes and why",
			"expectedFiles": ["src/api/reporting.ts"],
			"verifyCommands": ["pnpm lint"],
			"commitMessage": "feat(PROJ-123): add reporting api types"
		}
	]
}
```

- Imported steps are kept as written: no padding to `planning.minSteps`, no truncation of `expectedFiles`. Step ids are assigned in order from 1
- `verifyCommands` defaults to `verify.stepCommands`; `commitMessage` is re-rendered with `commitPattern`
- Every `pnpm`/`npm`/`yarn <script>` in `verifyCommands` must exist in `package.json` (or as a binary in `node_modules/.bin`); otherwise the import fails with `PLAN_INVALID`. This catches typos, not missing arguments, so check that each command runs as written
- `decisions` records answers to the review's questions. A decision matches a risk, assumption, or open question whose text equals its `question`. Its `source` decides how much it counts:
    - `"source": "user"`: the user confirmed the answer. The question is closed and stops counting toward uncertainty
    - `"source": "lead"` (or no `source`): the lead picked a default. The question stays open at half weight and is listed under "Lead Defaults" in `review.md`, so the lead can ask the user to confirm them in one go. Never mark a decision `user` unless the user actually confirmed it
- Briefs show lead defaults as unconfirmed, so sub-agents report back when the code contradicts one
- When a later `vibe plan` (with or without `--from`) has no `decisions`, the previous plan's decisions are kept
- An invalid file fails with `PLAN_INVALID` and lists the bad fields

Fails with `STEP_ALREADY_COMMITTED` once any step is committed, because a new plan would reset those steps. Add later work with `vibe fix`.

**After this:** Run `vibe review <JIRA_KEY>` to evaluate the plan before executing.

---

### `vibe review <JIRA_KEY>`

**Purpose:** Review the current plan, score its uncertainty, and decide whether it is ready to execute. This is the gate of the plan → review → plan loop.

**What it does:**

1. Evaluates the plan against heuristics and computes an `uncertaintyScore` (0–1)
2. Produces `openQuestions` grouped by category: `divergence`, `scope`, `design`, `verification`, `context`
3. Compares the score to `review.uncertaintyThreshold`:
    - `score <= threshold` → task becomes `plan_approved`; execution is unlocked
    - `score > threshold` → task returns to `planned`; you must resolve open questions and re-plan
4. Saves a `review.md` report and returns a recommended `nextAction`
5. If `review.maxIterations` is reached, the plan is force-approved to avoid infinite loops (a signal is recorded)

**Usage:**

```bash
vibe review PROJ-123
```

**Agent behavior when not approved:**

- Read the `openQuestions` in the returned result / `review.md`
- Skip questions the user already answered earlier in the conversation: add them to `decisions` instead of asking again
- **Ask the user** to resolve the remaining divergence and uncertainty
- Rerun `vibe plan <JIRA_KEY> --from <file>` with the answers in `decisions`, then `vibe review <JIRA_KEY>` again

**After this (when approved):** For each step, starting from step 1, the lead dispatches a coding sub-agent (`vibe code`), then runs `vibe commit`. After the last step, one branch review sub-agent reviews the whole branch.

---

### `vibe brief <JIRA_KEY> --role <role> [--step <N>] [--note <text>]`

**Purpose:** Run by the lead before dispatching a coding or branch review sub-agent. Writes one brief the sub-agent reads instead of `vibe skill`, `vibe show`, `context.md`, and the rule files.

**Usage:**

```bash
vibe brief PROJ-123 --role coding --step 2
vibe brief PROJ-123 --role coding --step 2 --note "Fix the review finding in list.vue first"
vibe brief PROJ-123 --role branch-review
```

**What the brief contains:**

- the role card: what the sub-agent does, which commands it may run, and what it returns. The branch review role also gets the over-engineering and single-file split checklist
- the issue summary and acceptance criteria
- the step (or, for `branch-review`, every step and the exact diff range)
- the plan's `decisions` and the lead's `--note` lines
- project rules: `AGENTS.md`, every `alwaysApply: true` rule, and every rule whose `globs` match the step's `expectedFiles` (all steps' files for `branch-review`), in full. Other rules are listed by name and description only, to be opened on demand
- lint tools, package manager, and links to `context.md`, Figma, and Confluence for details

**Key behaviors:**

- `--role` is `coding` (default) or `branch-review`; `coding` needs `--step`, otherwise it fails with `STEP_NOT_FOUND`
- Saves `step-<N>-<role>-brief.md` or `branch-review-brief.md` under `reports/` and returns its `reportPath` and the applied rule files
- Includes this task's handoff notes and up to 8 approved lessons visible to this repo (global conventions plus this workspace's lessons). Pending lessons are left out

---

### `vibe handoff <JIRA_KEY> --step <N> --text <text>`

**Purpose:** Run by the coding sub-agent after `vibe code` passes. Appends the note to `<state dir>/tasks/<JIRA_KEY>/logs/handoff.md`.

The file is outside the repository. Do not `git add` it.

---

### `vibe learn <JIRA_KEY>`

**Purpose:** Run by the lead only after `vibe verify` has passed (`pr_ready`). Suggests lessons from plan decisions and handoff notes, not committed-file lists, and stores them in `~/.vibe/lessons.json` with status `pending`. This file is shared by every repo, not kept inside one workspace directory.

Fails with `TASK_NOT_VERIFIED` before that. A repeated run merges evidence into an existing lesson instead of adding a duplicate. A rejected lesson stays rejected.

### `vibe memory`

Lists every lesson with its scope. Task decisions are scoped `global` and, once approved, apply to later briefs in every repo; handoff-derived lessons are scoped to the workspace they came from and only appear in that repo's briefs. `vibe memory approve --id <id>` approves a lesson; `vibe memory reject --id <id>` keeps it out. A decision recorded on the current task, and a project rule, win when they conflict with a shared convention. Leave suggested lessons pending for user review; do not approve them inside the coding loop.

Rerun `vibe brief` after `vibe scope`, `vibe plan --from`, `vibe handoff`, or an approved lesson, so the brief matches the current step.

---

### `vibe code <JIRA_KEY> --step <N>`

**Purpose:** Run by the coding sub-agent after it edits the code for step N. Records the step execution and runs the step verify commands.

**Usage:**

```bash
vibe code PROJ-123 --step 1
```

**Key behaviors:**

- Fails with `PLAN_NOT_APPROVED` before the plan is approved
- Keep `verify.stepCommands` and per-step `verifyCommands` lightweight. Reserve browser and visual checks for final verification
- In a step verify command, `{files}` is replaced with the JS/TS files this step changed (deleted files excluded). A command with `{files}` is skipped when no such file changed. When the config is first created for a repo that uses eslint, `verify.stepCommands` defaults to `<pm> exec eslint {files}` (`npx eslint` for npm, `yarn eslint` for yarn), so each step only lints its own files; typecheck, tests, and build run once in `vibe verify`
- If a step verify command exits non-zero, stops with `VERIFY_FAILED`. Fix the code and run it again
- `--dry-run` only previews: it runs no check and does not change the step status, so it never unlocks `vibe commit`. If a check command itself is wrong, fix it with `vibe scope --verify` and rerun `vibe code`

---

### `vibe code-review <JIRA_KEY> --step <N>`

**Purpose:** Optional heuristic check of the current uncommitted diff for a step. Agents following the multi-agent roles do not run it; `vibe commit` does not require it. It is kept for humans and for `vibe done`.

**What it does:**

1. Reads the current changed files and their diff stats (insertions/deletions, including untracked files)
2. Runs the scope check and heuristics over the diff, computing a `riskScore` (0–1) compared against `codeReview.riskThreshold`
3. Produces `findings` grouped by category: `over-engineering`, `convention`, `complexity`, `dependency`, `scope`
4. Saves a `step-<N>-code-review.md` report

**Usage:**

```bash
vibe code-review PROJ-123 --step 1
```

---

### `vibe commit <JIRA_KEY> --step <N>`

**Purpose:** Run by the lead after `vibe code` has passed for the step. Checks scope, then stages the changed files and commits with the step's commit message (`feat`, `refactor`, `fix`, or `style`). Nothing is staged when the scope check fails.

**Usage:**

```bash
vibe commit PROJ-123 --step 1
```

**Key behaviors:**

- Fails with `STEP_NOT_CHECKED` until `vibe code` has passed for the step
- Scope rules:
    - files in or next to the step's `expectedFiles` pass
    - files in another step's scope pass with a warning, so shared files such as `types.ts` do not block the commit
    - files outside the whole plan fail with `DIFF_OUT_OF_SCOPE`; the error prints a ready-to-run `vibe scope <JIRA_KEY> --step <N> --file ...` command for them. Run it only when the files really belong to this step
    - many more code files than the step expected is reported as a warning in the commit result, not a failure; tests and docs are not counted. Mention a large step in the PR draft instead of splitting files out of the worktree
- Stages every changed file that git reports, including files under dot directories such as `.cursor/rules/`. Only the legacy `.vibe/` directory and gitignored files are skipped

**After every commit, the lead runs `git status --short` and expects empty output.** If files are still listed:

1. If they belong to work that is not committed yet, add them to the next pending step with `vibe scope <JIRA_KEY> --step <N+1> --file <path>` so they go in with that step's commit
2. If the step was the last one, add them with `vibe fix <JIRA_KEY> --message <text> --file <path>` and run the fix step through the coding phase
3. If they do not belong to the task, ask the user before discarding them

Never repair a commit with `git commit --amend`, never pass `--no-verify`, and never edit the SHAs in `progress.json` by hand. Each of these skips the git hooks or desynchronizes the vibe state from the branch.

---

### `vibe done <JIRA_KEY> --step <N>`

Human-only shortcut chaining `code` → `code-review` → `commit`. It stops without committing on `VERIFY_FAILED` or `CODE_REVIEW_NOT_PASSED`; `--dry-run` only previews.

Agents must not use it: the agent workflow uses a simple check per step and one branch review after all commits.

---

### `vibe verify <JIRA_KEY>`

**Purpose:** Run task-level verification commands across all changes.

**What it does:**

1. Runs `verify.taskCommands` from the workspace config. In a task command, `{files}` is replaced with the JS/TS files changed on the whole branch (from the parent of the first step commit to `HEAD`, deleted files excluded); a `{files}` command is skipped when there are none. Use it to keep heavy checks to the branch, for example `pnpm exec eslint {files}`, while type checks and builds run once in full
    - **Unit tests run only the test files added or modified on the branch.** Any test command in the list (`vitest`, `jest`, `<pm> test`, `<pm> run test`) is replaced by one run of those files, for example `pnpm exec vitest run 'src/a.test.ts'`. When the branch changes no test file, the test command is dropped instead of running the whole suite. Step checks (`vibe code`) apply the same rule to the step's changed test files
    - When the config file is first created, the commands are inferred from the repo's package scripts, in this order when present: `lint:ts`, `lint:js:check`, `lint:css:check`, `typecheck`, `specs:check`, `test`, `build`. With eslint installed, `lint:js:check` becomes `<runner> eslint {files}`; with vitest installed, `test` becomes `<runner> vitest run`
    - Each command runs in the platform's default shell at lowered process priority, with a 15-minute limit. A command that times out is retried once; a second timeout fails with exit code 124 and says so in its output
2. If any command fails with exit code 127 (command not found), provides a hint to update the vibe config
3. If all pass, transitions task to `pr_ready` status

Fails with `STEPS_NOT_COMMITTED` while any plan step is uncommitted. 4. If any fail, transitions task to `failed` status

**Usage:**

```bash
vibe verify PROJ-123
```

**Note:** If verify commands don't match your project's actual scripts (for example `test` is missing), update `config.json` in the workspace state directory (see [State Management](#state-management)):

```json
{
	"verify": {
		"taskCommands": ["<pm> lint", "<pm> typecheck", "<pm> test"],
		"stepCommands": ["<pm> exec eslint {files}"]
	}
}
```

**After this:** Run `vibe pr <JIRA_KEY>` (or skip if PR creation is not needed)

---

### `vibe pr <JIRA_KEY>`

**Purpose:** Generate a PR **draft** report. This command NEVER pushes the branch or opens a PR.

**What it does:**

1. Gathers issue context, links, plan, and progress
2. Fetches GitHub PR context (existing related PRs, compare URL)
3. Generates a PR description with AI disclosure (reviewers are left to the repository's own rules, such as CODEOWNERS)
4. Saves the draft as `pr.md` in the task's reports directory

**Usage:**

```bash
vibe pr PROJ-123
```

Fails with `STEPS_NOT_COMMITTED` while any step is uncommitted, and with `TASK_NOT_VERIFIED` unless the task is `pr_ready`.

**Hard rule — do NOT auto-push or auto-create PRs:** After all steps are done and verified, generating the draft is the last automatic action. `git push` and PR creation are manual actions that require the user to review first. Do not run `git push`, `gh pr create`, or any push/PR command on your own. Present the `pr.md` draft to the user and wait for them to explicitly approve; only then perform push / PR creation.

---

### `vibe show <JIRA_KEY>`

**Purpose:** Display the current stored state for a task (issue, plan, progress).

---

### `vibe resume <JIRA_KEY>`

**Purpose:** Show the next recommended action for a task. Useful when you need to continue a previously started task.

---

### `vibe scope <JIRA_KEY> --step <N> [--file <path|glob>] [--files-from <list>] [--from-diff] [--verify <command>]`

**Purpose:** Before commit, add relative paths to a step's `expectedFiles`, or replace the step's check commands. Repeat `--file` or `--verify` for more than one value; pass at least one source.

```bash
vibe scope PROJ-123 --step 5 --file src/routes.ts --file 'src/features/report/**'
vibe scope PROJ-123 --step 5 --files-from /abs/scope.txt   # one path or glob per line
vibe scope PROJ-123 --step 5 --from-diff                    # every file changed in the worktree
vibe scope PROJ-123 --step 7 --verify "pnpm specs:check" --verify "pnpm exec eslint {files}"
```

- Globs expand against existing files and fail when they match nothing. Prefer `--files-from` or a glob over long `--file` lists: a long command line can break before vibe sees it

- `--verify` replaces the whole list, logs the old and new commands in `logs/step-<N>.log`, and rejects scripts that do not exist in `package.json`. Use it when a check command in the plan is wrong (for example a missing argument), then rerun `vibe code`. Never work around a broken check with `--dry-run`

### `vibe fix <JIRA_KEY> --message <text> [--type fix|refactor|style] <scope>`

**Purpose:** Run by the lead to append a follow-up step inside the approved scope after every plan step is committed, for example when `vibe verify` fails or the user asks for changes after review. The scope takes the same `--file <path|glob>`, `--files-from <list>` and `--from-diff` sources as `vibe scope`.

```bash
vibe fix PROJ-123 --message "restore lint" --file src/components/list.tsx
vibe fix PROJ-123 --type refactor --message "extract shared fee module" --file 'src/view/fees/**'
```

**Key behaviors:**

- Fails while any plan step is still uncommitted. Fix the problem inside that step instead
- The new step uses the next step number and the commit message `<type>(<JIRA_KEY>): <text>` (default `fix`). Pick the type that describes the change; a refactor is not a fix
- The task returns to `plan_approved`. Run the new step through `vibe code` and `vibe commit`, then resume the branch review or `vibe verify` that found the problem
- New behaviour, a new page or anything the plan did not cover is not a fix: use `vibe extend`

### `vibe extend <JIRA_KEY> --message <text> [--type feat] <scope>`

**Purpose:** Append a step that widens the task scope, for example when the user asks to add a sibling page mid-task. Takes the same options as `vibe fix`, with `feat` as the default type.

- The task returns to `planned`. Run `vibe review` again; ask the user the open questions, then code the step once the plan is approved

### `vibe tweak <JIRA_KEY> --message <text> [--type fix|style|refactor|feat]`

**Purpose:** Let the lead commit a small change it made itself, such as a padding, a copy string or a class name, without dispatching a coding sub-agent.

- Requires every step to be committed and an approved plan. Commits every file changed in the worktree, at most 3 files and 40 changed lines; anything larger fails and needs `vibe fix` plus a coding step
- Runs the step check commands on the changed files (test commands narrowed to changed test files) and commits only when they pass. The change is recorded as a committed step
- Reopens branch review and verification: run them again before `vibe pr`

### `vibe sync <JIRA_KEY>`

**Purpose:** Record commits that landed on the task branch outside vibe, for example while addressing PR comments by hand, so task state matches the branch.

- Adds each unknown commit as a committed step, reports recorded commits that are no longer in the history (after an amend or rebase), and reopens branch review and verification
- Run it before `vibe resume` whenever the branch may have moved without vibe

---

### `vibe estimate <JIRA_KEY> --without-ai <h> --with-ai <h> --confidence low|medium|high [--role dev|qa] [--assumption <text>]`

**Purpose:** Record the engineer's two estimates for a role: working without AI and working with AI, plus confidence and assumptions. Ask the user for them after the plan is approved and before the first coding step.

- The first estimate per role is the original and is never overwritten. When the scope changes (for example after `vibe extend`), record a revision with `--revise --reason <why>`
- An original recorded after implementation started is kept but marked, and the task does not count toward team saving rates
- The command reports the estimated saving (without AI minus with AI). It is an expectation, not a measured saving

### `vibe close <JIRA_KEY> --actual <hours|na> [--role dev|qa] [--variance <reason>] [--note <text>] [--skill <name>] [--mode none|assisted|agent-led] [--agent-minutes <n>]`

**Purpose:** Record the actual human working hours for a role when the task is done (usually after `vibe pr`), then write the productivity record.

- `--actual na` records that the user cannot give reliable hours. Never reconstruct hours from memory or from agent timings
- When actual hours differ from the latest AI-assisted estimate by more than 20%, at least one `--variance` reason is required: `requirement-change`, `technical-complexity`, `legacy-code`, `ai-output-quality`, `integration-environment`, `rework-defects`, `estimation-error`, `other` (needs `--note`)
- `--skill` lists the AI skills used besides vibe-workflow. `--agent-minutes` is only for hosts that do not record worker timings; portable tasks compute agent time from dispatch to acceptance

### `vibe report [<JIRA_KEY>] [--all]`

**Purpose:** Write the productivity record as JSON and CSV: `reports/productivity-record.{json,csv}` for one task, or `reports/productivity-records.{json,csv}` in the workspace state directory for every task with `--all`.

- CSV columns follow the engineering framework's effort record: Jira key, phase, role, both estimates, actual hours, AI usage mode, skills, confidence, variance reason, plus elapsed phase time, agent execution hours and data completeness
- Phase elapsed time comes from the task's status changes. It is wall-clock time, not working hours
- Agent execution time is reported separately and never counted as human hours
- Data completeness is `complete` (every estimated role has actual hours), `partial` or `missing`. Only complete records with an original estimate made before implementation are marked `eligibleForSavingRate`
- Rework signals: follow-up `fix` steps, tweaks, scope extensions, commits recorded by `vibe sync`, plan review rounds, failed verifications and (portable tasks) branch review rounds
- A grouped ticket is reported once, with a `Repository` column naming each member; see [`vibe group`](#vibe-group-jira_key---join-id)

### `vibe group <JIRA_KEY> [--join <id>]`

**Purpose:** Keep one ticket consistent across the repositories it touches. Each repository still has its own vibe task, branch, plan, steps, review and PR; the group shares what belongs to the ticket.

- `--join <id>` puts an already started task into the group (created on first use; one group covers one Jira key). Its own estimate moves to the group, or is dropped with a warning when the group already has one, so the ticket is never estimated twice
- Without `--join`, it exchanges decisions with the group and lists every member repository with its branch, base, status and commit count. Run it before planning in a repository that joined later, and before `vibe review` when another repository answered new questions
- `vibe plan` in a grouped task does the same exchange automatically: decisions recorded in this plan are added to the group, and the group's answers fill questions this plan has not answered. When this plan answers a question differently, the plan keeps its answer and the result warns about the conflict. Ask the user which answer is right for the ticket instead of picking one
- `vibe estimate` in a grouped task records the ticket's estimate on the group. A second original estimate from another repository is refused; record a change with `--revise --reason <why>`
- `vibe close` records each repository's own actual hours. The variance check compares the sum across the group with the estimate once every repository has reported
- `vibe report` in any member writes the ticket-level record (the group's estimate against the summed hours, every repository's phases); `vibe report --all` lists a grouped ticket once and warns about tickets started in other workspaces without a group

### `vibe adopt <JIRA_KEY>`

**Purpose:** Rebuild task state from commits already on `feat/<JIRA_KEY>` when the local task directory is missing. Check out that branch first. Does not overwrite an active task; run `vibe resume` instead.

### `vibe abort <JIRA_KEY>`

Abort a task. It can be restarted with `vibe start`.

---

### `vibe clean`

Clear this workspace's local vibe state only when requested. Source files, branches, and remotes are unaffected.

---

## State Management

Vibe-cli keeps all state outside the repository. The user state directory is `~/.vibe/` on every platform. Shared conventions live at `~/.vibe/lessons.json`. Each repository has its own directory under that:

`~/.vibe/workspaces/<repo>-<hash>/`

- `<repo>` is the lowercased repository folder name; `<hash>` is the first 12 hex characters of the SHA-1 of the repository's absolute path
- Setting `VIBE_STATE_ROOT` replaces `~/.vibe` with that directory
- If `~/.vibe` does not exist yet and the previous platform directory does, vibe keeps using that previous directory. Create `~/.vibe` (or move the old directory there) to switch. The previous directories are `~/Library/Application Support/vibe-cli` on macOS, `${XDG_STATE_HOME:-~/.local/state}/vibe-cli` on Linux, and `%APPDATA%\vibe-cli` on Windows
- The fastest way to find a task: every `vibe context`, `vibe plan`, `vibe review`, and `vibe code-review` result prints a `reportPath` inside `<state dir>/tasks/<JIRA_KEY>/`
- A `.vibe/` directory inside a repository is legacy and no longer used. It is not `~/.vibe`

The workspace config is `<state dir>/config.json`. Each task lives in `<state dir>/tasks/<JIRA_KEY>/`:

| File                | Content                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `issue.json`        | Jira issue data                                                                                    |
| `links.json`        | External links (Figma, Confluence)                                                                 |
| `repo-context.json` | Local repo analysis                                                                                |
| `plan.json`         | Execution plan with step statuses                                                                  |
| `progress.json`     | Task progress, commits, current step, plan/code review iterations & last scores                    |
| `reports/`          | Generated reports (context.md, plan.md, review.md, step-N-code-review.md, verify-report.md, pr.md) |
| `logs/`             | Operation logs                                                                                     |

### Step Status Lifecycle

```
pending → coded / verified → committed
   ↑________↓
 (step check failed: fix and rerun vibe code)
```

- `pending`: Step not yet started
- `coded`: `vibe code` ran and no check command applied (for example a docs-only step with a `{files}` lint); committing is unlocked
- `verified`: `vibe code` ran and the step check passed; committing is unlocked
- `reviewed`: The optional `vibe code-review` passed; committing is unlocked
- `committed`: Changes committed to git
- `failed`: Step failed (can be retried)

### Task Status Lifecycle

```
initialized → context_ready → planned ⇄ reviewing → plan_approved → coding ⇄ code_review → verifying → pr_ready
                                  ↑__________________|
                          (loop back when uncertainty is too high)
```

- `planned`: A plan exists but has not been approved by review
- `reviewing`: Plan is being reviewed; transitions to `plan_approved` (low uncertainty) or back to `planned` (needs refinement)
- `plan_approved`: Uncertainty is low enough; execution (`vibe code`) is unlocked. `vibe fix` also returns a `failed`, `verifying`, or `pr_ready` task here
- `coding`: A step is being implemented, or a step passed code review and is ready to commit
- `code_review`: A step's diff is awaiting/undergoing code review; committing is blocked until it passes

---

## Configuration

Vibe-cli config is stored in `<state dir>/config.json` (see [State Management](#state-management)). It is created on first run. Key settings:

```json
{
	"branchPattern": "feat/{jiraKey}",
	"commitPattern": "feat({jiraKey}): {message}",
	"baseBranch": "main",
	"jira": {
		"provider": "auto",
		"allowedPrefixes": ["PROJ"]
	},
	"figma": {
		"provider": "figma-mcp"
	},
	"github": {
		"provider": "github-mcp",
		"repository": "owner/repo"
	},
	"planning": {
		"minSteps": 3,
		"maxSteps": 7,
		"maxFilesPerStep": 12
	},
	"verify": {
		"stepCommands": ["<pm> exec eslint {files}"],
		"taskCommands": ["<pm> lint", "<pm> typecheck", "<pm> test"]
	},
	"review": {
		"uncertaintyThreshold": 0.2,
		"maxIterations": 3
	},
	"codeReview": {
		"riskThreshold": 0.25,
		"maxIterations": 3,
		"maxInsertions": 1000,
		"maxFileLines": 300
	}
}
```

**Plan review settings (`review`):**

- `uncertaintyThreshold`: The plan is approved when `uncertaintyScore <= threshold`. Lower it to demand a more certain plan (more loop iterations); raise it to be more permissive.
- `maxIterations`: Safety cap on the plan → review loop. When reached, the plan is force-approved so the workflow cannot loop forever.

**Code review settings (`codeReview`):**

- `riskThreshold`: The diff passes when `riskScore <= threshold`. Lower it to be stricter about over-engineering.
- `maxIterations`: Safety cap on repeated `vibe code-review` runs. When reached, the review is force-passed.
- These settings drive the optional `vibe code-review`; the branch review sub-agent applies the same limits.
- `maxInsertions`: Total inserted code lines above this is flagged as too large a step.
- `maxFileLines`: A code file that this step creates or grows past this many lines must be split when it has a clear split boundary (see the single-file size rule above).
- Tests and docs are not counted by `maxInsertions` or `maxFileLines`. The number of new files in a step is not limited.

---

## Error Handling

| Error Code               | Meaning                                                                                                                                                      | Resolution                                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `INVALID_JIRA_KEY`       | Jira key doesn't match `jira.allowedPrefixes`                                                                                                                | Use `<PREFIX>-<NUMBER>` from config, or add the prefix there                                                     |
| `TARGET_NOT_CONFIRMED`   | Cross-repo issue started without confirming the write repo                                                                                                   | Re-run `vibe start <KEY> --confirm-target` and pass `--source` for the reference repo                            |
| `GIT_DIRTY_WORKTREE`     | Uncommitted changes exist                                                                                                                                    | Commit or stash changes first                                                                                    |
| `BRANCH_ALREADY_EXISTS`  | Feature branch already exists                                                                                                                                | Use `vibe resume` or delete the branch                                                                           |
| `PLAN_NOT_FOUND`         | No plan exists for the task                                                                                                                                  | Run `vibe plan` first                                                                                            |
| `PLAN_INVALID`           | The `vibe plan --from` file does not match the plan format, or a check command in it (or in `vibe scope --verify`) runs a package script that does not exist | Fix the fields or commands listed in the error and rerun                                                         |
| `STEP_NOT_FOUND`         | Step number not in plan                                                                                                                                      | Check plan with `vibe show`                                                                                      |
| `STEP_ALREADY_COMMITTED` | Step was already committed, or `vibe plan` ran after a commit                                                                                                | Move to the next step; add later work with `vibe fix`                                                            |
| `STEPS_NOT_COMMITTED`    | `vibe verify` or `vibe pr` ran with uncommitted steps                                                                                                        | Finish each open step through `vibe code` and `vibe commit`                                                      |
| `TASK_NOT_VERIFIED`      | `vibe pr` ran before the task reached `pr_ready`                                                                                                             | Run `vibe verify` until it passes                                                                                |
| `DIFF_OUT_OF_SCOPE`      | Changed files outside the whole plan's scope, or too many code files                                                                                         | Run the `vibe scope` command printed in the error if the files belong to the step; otherwise revert them         |
| `PLAN_NOT_APPROVED`      | Tried to execute before the plan was approved                                                                                                                | Run `vibe review`, resolve open questions, re-plan until approved                                                |
| `STEP_NOT_CHECKED`       | Tried to commit a step before `vibe code` passed for it                                                                                                      | Run `vibe code <JIRA_KEY> --step <N>` and fix until it passes                                                    |
| `CODE_REVIEW_NOT_PASSED` | `vibe done` stopped because its code review did not pass                                                                                                     | Fix the findings in `step-<N>-code-review.md`, then rerun `vibe done`                                            |
| `VERIFY_FAILED`          | Verification commands failed                                                                                                                                 | During a step, fix the code and rerun `vibe code`. After all steps are committed, add a fix step with `vibe fix` |
| `STATE_CORRUPTED`        | Internal state inconsistency                                                                                                                                 | Check logs, may need `vibe clean` + restart                                                                      |
| `JIRA_FETCH_FAILED`      | Cannot fetch Jira issue                                                                                                                                      | Check Jira connectivity and permissions                                                                          |
