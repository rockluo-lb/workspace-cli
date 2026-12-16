# Legacy workflow notes

Use these notes for a task initialized without `--issue`. For portable runs, use the [Delivery team contract](../../../teams/delivery/roles.contract.md). For flags and operational commands, see the [command reference](command-reference.md).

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
        - Run `vibe review` again. At the review limit, run `vibe decision KEY` yourself and follow [Decisions in chat](../SKILL.md#decisions-in-chat).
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
