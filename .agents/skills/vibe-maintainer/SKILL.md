---
name: vibe-maintainer
description: Maintain or review the Vibe Flow CLI repository itself. Use for workflow regressions, task persistence, memory retrieval, data contracts, and shipped agent guidance in workspace-cli. For delivery in a consuming project, use its Vibe workflow guide instead.
---

# Maintain Vibe Flow CLI

Follow the repository [AGENTS.md](../../../AGENTS.md). Reply in Simplified Chinese. Choose the relevant path below and keep unrelated modules out of scope.

## Locate the decision

- **Unexpected pause or repeated question.** Trace `src/cli/commands/resume.ts` through `src/core/orchestrator/task-recovery.ts`, `src/core/approval/decision.ts` and `src/core/portable/next-action.ts`. Compare the actual next action, blocker, user question and worker assignment. Historical handoff questions alone cannot block a task.
- **State mismatch.** Compare the same project, task, run and commit. Inspect `src/core/state/task-store.ts`, then `src/application/queries/{activity,status,acceptance}.ts` and `src/cli/context/task.ts`. Compare the read-only summary with the acceptance section. Check live write eligibility separately. Exercise another checkout, a moved task branch and a pending fix when relevant.
- **Interrupted commit or repeated verification.** Follow `src/core/orchestrator/{step-commit,local-fix}.ts` and `src/core/portable/{checked-commit,repair,workflow}.ts`. Check the parent, tree, message, plan version, affected files and acceptance IDs before reusing evidence. Reproduce retries in a disposable Git repository.
- **Missing rules or lessons.** Start with `src/core/repo/project-rules.ts`. Follow `src/core/memory/{project-guidance,sqlite,search-index,retrieval,brief-memory}.ts`. Distinguish project guidance from approved lessons. Check project identity, active version, provenance, paused records, task exclusion and token budget. For migrations verify repeated opens, integrity, isolation and operation without FTS5 on a copy.
- **Workflow instructions.** Root `skill.md` is the host entry. `src/cli/skill-text.ts` loads `definitions/skills/vibe/SKILL.md` and stage references. Role behavior lives in `definitions/teams/delivery/roles.contract.md`. Keep repository maintenance instructions local to this repository. Check existing pinned definitions before diagnosing changes in an older run.

## Choose verification by impact

Use existing scripts from the repository root. Keep checks proportional to the change.

- Use `pnpm exec eslint <changed-source-files> --max-warnings 0` for a read-only lint pass. The package lint script applies fixes.
- Use `pnpm typecheck` for both TypeScript projects. Run `pnpm build:cli` before checking the linked CLI and `pnpm build` for changes affecting both builds.
- Run relevant existing suites with `VIBE_STATE_ROOT=$(mktemp -d) pnpm test <test-path>`. Omit the path for a full regression run. Keep the test process isolated and capture its exit status.
- For stored plan changes, compare the raw document with the hydrated TaskStore result. Model completed steps with commit records in fixtures. Preserve approval and receipt versions for equivalent inputs.
- For guide changes, compare `pnpm exec tsx src/cli/index.ts skill` with the shipped guide. Confirm that project guidance discovery finds this skill only in the maintenance checkout.
- Review `git diff --cached --check` and the staged file list before committing. Report the commit, checks and any unresolved discrepancy in Chinese.
