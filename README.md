# master-bar

A Claude Code mod that adds one bar above the prompt box.

Desktop app:
```
(17) 17% context    (58) 58% 5h        (91) 91% 7d ⚠  │  (🔥) cache warm 41m       ✨ Master prompt opus
     34k / 200k          resets 2h 10m       resets 3d 0h        prompt cache
```
Terminal:
```
context ▰▱▱▱▱ 17%  5h ▰▰▰▱▱ 58% ↻2h 10m  7d ▰▰▰▰▰ 91% ⚠ ↻3d 0h │ ◆ cache warm 41m ▰▰▰▱▱ │ [ Master prompt ] ctrl+x tab, then m
```

- **Rings** for how full the context window is (the same figure as Claude Code's Context
  panel, with tokens used out of the window) and how much of the 5-hour and 7-day usage
  limits is used, with when each resets. Green, then amber from 60%, red from 85%; at 90%
  a limit turns red with a ⚠ and a halo. Rings sweep in when a value changes; hover one
  for the full story. The terminal draws a five-cell meter instead.
- **Prompt cache**: `cache warm Nm` with the minutes until it expires (never more than its
  hour), or `cache cold`. Its ring drains as the time runs out and shifts orange → amber
  (under 15 min) → red "expiring soon" (under 5 min) → blue snowflake when cold.
- **✨ Master prompt**: rewrites your draft into a stronger, more ambitious prompt for you to
  read before anything is sent.
  - **Terminal:** press it with a draft in the prompt box; the rewrite replaces the draft in
    the box. **↶ Undo** puts your draft back, and the button becomes **Again**.
  - **Desktop app:** the app draws its own prompt box, which no plugin can read or fill, so
    the button opens a field in the bar: type or paste your draft, press **✨ Master it**, and
    the rewrite appears in the bar with **➤ Send** (sends it as your prompt), **✎ Edit**,
    **⧉ Copy** and **✕ Discard**.
  - **`/master <your draft>`** does the same from any surface; the rewrite waits in the bar.
  - A spinner shows while it works. A failed rewrite says why and keeps your draft.
- Narrow windows get a compact layout that keeps every number.

Usage updates after every API response (not only at the end of a turn) and is re-read every
5 seconds. The 5-hour and 7-day figures come from the API's replies, so they move when Claude
Code makes a request; nothing can see them sooner without spending usage.

The bar only reads Claude Code's own numbers (`session.measure` and
`$.session.usage()`, local reads; the context figure is /context's local estimate). It
never calls the model. Only a press of Master prompt does, with one call.

## Install

**Desktop app:** click **+** next to the prompt box → **Plugins** → **Add marketplace**,
enter `connermoore721-afk/master-bar`, then **Add plugin** next to master-bar. Start a new
local session in the Code tab.

**Terminal:**
```
/plugin install master-bar --marketplace connermoore721-afk/master-bar
```
Pick the **user** scope so it loads in every session. A private repository installs only
on a machine whose git is signed in to GitHub.

**Updating:** `/plugin` → Marketplaces → master-bar → Update (or `claude plugin update
master-bar@master-bar`), then start a new session.

## Use

- Terminal: click **Master prompt** (fullscreen mode), or press `ctrl+x` `tab` to focus
  the bar and then `m` (Master prompt) or `u` (Undo). `ctrl+x ctrl+a` collapses the bar.
- Desktop: click **Master prompt** / **Undo**.

The rings show `–` until Claude Code has a reading: context after the first reply,
usage limits after the first reply on a Claude subscription (API-key sessions have no
5-hour/7-day limits).

## Settings

`/plugin` → master-bar → configure, or `pluginConfigs.master-bar.model` in
`~/.claude/settings.json`: the model the Master prompt button uses, `opus` (default),
`sonnet` or `haiku`.

## Develop

```
claude plugin validate .
claude plugin test .
```
