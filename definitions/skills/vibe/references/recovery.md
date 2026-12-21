## Progress and recovery

- Find retained plans, decisions, reviews, deviations, check outputs, and acceptance evidence in the task directory reported by the CLI. Update decisions through commands and use the retained evidence for re-review.
- Follow the next action printed by `vibe result` or `vibe finish`. Optional `vibe learn KEY` includes the local retrospective.
- Use `vibe resume KEY` after interruption. Confirm a lost worker stopped before running `vibe dispatch-cancel KEY --stopped`. Use `vibe reviewer-replace` only for a lost reviewer and carry forward prior findings. Preserve unfinished edits and follow the recovery action Vibe reports.

## Preserve work during recovery

On branch, dispatch or commit mismatch, inspect `vibe recover KEY --json`. Do not reset HEAD, delete branches or files, bypass hooks, rewrite returned results or restart to repair a receipt. An existing checked commit may be reconciled by retrying `vibe commit KEY --step N` after inspecting the diagnosis. Ask before any destructive Git operation. Wait for active workers and recover their registered brief with `vibe resume KEY --json`.

After cancellation, inspect the diff and prior evidence. Use the suggested coding dispatch with `--takeover ATTEMPT` only for confirmed in-scope work. Ask if ownership is unclear. Rerun step checks. If finish accepted a result before commit failed, recover the commit only.

After rollback or a missing transcript, distinguish a stopped worker from a disconnected one. Never cancel solely on a timeout. If no active dispatch exists and the previous reviewer is confirmed stopped, dispatch the new review with `--replace-stopped-reviewer OLD_ID` instead of a separate replacement command. The transfer persists if brief creation fails. Resume before retrying. New Dev and verify sessions use normal dispatch and recoveryPath. Preserve existing edits and use the indicated takeover when needed.
