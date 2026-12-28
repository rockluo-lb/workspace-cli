## Lead tool usage

Only Lead reports usage. Skip calls covered by Codex PostToolUse or bound Claude Code main-session sync. Claude syncs on workflow writes or via `vibe usage KEY --claude`. Do not infer collection from a recovery hint.

Batch actual uncovered calls, including intake, at stage boundaries with `vibe usage KEY --event UNIQUE_BATCH_ID --skill NAME --mcp SERVER.TOOL --tool NAME`. Repeat a flag per call and reuse the event ID on retry. Never include arguments, paths, outputs, credentials, unused skills or worker calls.
