# `/honey stats`: what Honey saved in this Hermes session

## Why

The only way to tell whether Honey pays for itself has been a paid trial in a sandbox. Hermes already tells plugins the real token counts of every model call. Honey can therefore report what it did in the session in use, at no extra cost, and every later Honey feature can be judged from day-to-day use.

## What the owner sees

```
/honey stats
Honey, this session (41 model calls):
  Terminal output cut: 3 outputs, 61,200 → 4,100 chars (≈14,300 tokens out)
  Kept out of 38 later calls: ≈512,000 input tokens (19 % of this session's input)
  Honey's own rules: ≈560 tokens × 41 calls = ≈23,000 input tokens
  Net: ≈489,000 input tokens fewer. Shorter replies are not counted: the longer reply was never written.
```

## Goals

- Count only what can be measured in the session:
  - Terminal output Honey shortened, counted only up to the size Hermes would have kept anyway. Hermes cuts long output to its own limit after Honey's hook runs.
  - How many later model calls carried the shorter text.
  - Honey's own cost: the section added to every call.
- Give the session's share as a percentage of its real input tokens, taken from Hermes' usage numbers.
- Work in the main session and in subagents. Each has its own session id, and `/honey stats` reports the session it is typed in.

## Non-goals

- No USD figure. Hermes' `/usage` already shows cost, and on a subscription the cost is "included".
- No estimate of shorter replies. The counterfactual reply does not exist, and a guessed number would be a made-up result.
- No panel or widget. The command answers in chat.

## Anti-goals (failure even if it works)

- A number larger than the truth. Every assumption must lean toward a smaller saving.
- A hook that can break or slow a model call. All counting is fail-open, in memory, and constant time per call.

## Approach

Three options were considered:

1. **In-process counters in the Hermes plugin (chosen).** A `post_api_request` hook records input tokens per call, the GC hook records each cut, and `post_compaction` resets the "still in context" amount. This needs no new files, uses no Hermes internals beyond the hook payloads, and adds no cost.
2. Rebuild the numbers afterwards from `state.db` and the CCR stash. This is fragile: the stash does not record which session it belongs to, and the transcript does not show what Honey removed.
3. Ask the model to estimate. Rejected: that is a guess, and it is billed.

## How the count works

- **One cut.** `saved = min(len(original), cap) − min(len(new), cap)`, where `cap` is Hermes' terminal output limit (`tools.tool_output_limits.get_max_bytes`, read at cut time). If the cap cannot be read, the cut is still counted, at its full length, and the report marks the number as an upper bound.
- **Tokens.** Characters ÷ 4, shown with "≈".
- **Carried forward.** On every model call after a cut, the cut's tokens are added to "kept out", because without Honey the longer text would have been part of that call's input. A compaction ends this: Hermes would have summarized the long output too, so the running amount drops to zero.
- **Linking cuts to sessions.** Hermes binds the session id of the running tool call in a context variable (`tools.approval_context`), the same place its terminal hook reads the tool-call id from. The cut is filed under that session. The terminal hook's own `task_id` is a sandbox key (`"default"`, `"session:<key>"`), shared across sessions, so it is not used. A cut with no bound session, or a session with no record yet, is dropped from the count. Dropping errs toward a smaller number.
- **Honey's own cost.** Per call: the section length ÷ 4, plus the per-turn level line on the calls that carry it.
- **State.** One small record per session id, held in memory and capped at the 200 most recent sessions. A gateway restart clears it, and the report says "since Honey loaded" when the session began earlier.

## Left to the builder

- Exact wording of the reply.
- Where the per-session record lives in `.hermes/__init__.py`.
- Tests go in `tests/hermes_plugin_check.py`, using its stand-in context: a cut followed by two calls, a compaction reset, the cap, an unknown session, and `/honey stats` with no data.
