# master-bar

A Claude Code mod that adds one bar above the prompt box:

```
◑ context 42%   ◕ 5h 64%   ● 7d 91%   ◆ cache warm 37m   [ Master prompt ]
```

- **Rings** for how full the context window is and how much of the 5-hour and 7-day
  usage limits is used. Green under 60%, amber from 60%, red from 85%. In the Desktop
  app they are drawn as real ring charts; hover one for when the window resets.
- **Prompt cache**: `cache warm Nm` with the minutes until it expires, or `cache cold`.
  The countdown comes from Claude Code's own cache expiry (one hour after the last
  request on the 1-hour cache) and ticks down between turns.
- **Master prompt**: rewrites the draft in your prompt box into a stronger, more
  ambitious prompt and puts it back in the box for you to read before sending.
  **Undo** puts your original draft back. If you edit the draft while it is being
  rewritten, your edit wins and nothing is overwritten.

The bar only reads Claude Code's own numbers (`session.measure` and
`$.session.usage()`, both free, local reads). It never calls the model. Only a press
of Master prompt does, with one call.

## Install

Unzip `master-bar.plugin` into a folder you keep, for example `~/claude-mods/master-bar`
(it is a zip file; rename it to `.zip` if your unzipper wants that). Then, in a
terminal Claude Code session:

```
/plugin marketplace add ~/claude-mods/master-bar
/plugin install master-bar@master-bar
```

Pick the **user** scope so it loads in every session. Or from a shell:

```
claude plugin marketplace add ~/claude-mods/master-bar
claude plugin install master-bar@master-bar
```

**Desktop app:** a mod installed at the user scope from the terminal also loads in the
Desktop app's Code tab. Start a new session there after installing.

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
