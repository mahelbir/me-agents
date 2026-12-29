## Before writing a hook

Read the hook docs of each app it runs in:

- [Claude Code](https://code.claude.com/docs/en/hooks.md)
- [Codex](https://learn.chatgpt.com/docs/hooks.md)
- Antigravity: `~/.gemini/antigravity/builtin/skills/agy-customizations/docs/hooks.md`, with each tool's argument names
  in [its docs](https://antigravity.google/docs/hooks.md)
- [OpenCode server hooks](https://opencode.ai/docs/build/plugins/server#hooks) run inside the server plugin.

# Hooks

- For hooks that start a Node process on each match, choose the narrowest event and `matcher`.
  Add an `if` condition where the app honours it.
- The hook's script decides by itself whether a call concerns it, because the apps differ: Codex ignores a handler's
  `if`, and Antigravity has a hook system of its own, whose plugin install converts `hooks/hooks.json` but not the
  script. The script's tests feed it the input of each app.
- Claude Code, Codex and Antigravity load a plugin's bundled skill along with its hooks.
  Keep that skill off in CC Switch for those apps to avoid duplicates.
- OpenCode [discovers skills](https://opencode.ai/docs/skills/#discovery) separately from hooks.
  Enable the skill in CC Switch for OpenCode unless the server plugin already
  [registers it](https://opencode.ai/docs/build/plugins/server#skills).
- What a plugin shares between apps goes to `~/.agents/data/<plugin>/`, as each app gives it a data folder of its own.
- The first private plugin that ships hooks turns `~/.agents/private-plugins/` into a local marketplace to install it
  from.

# Mods

A **mod** is a plugin whose `hooks/hooks.json` names a hooks module in `modules`, which only Claude Code loads.

- The hooks module lives under `hooks/`, in the format Claude Code loads, and its tests under `tests/`. Run
  `claude plugin test plugins/<mod>` after a change.
- A Node process the mod spawns is tested in `tests/*.test.mjs`, which `claude plugin test` skips: run those with
  `node --test`.
- Listen in the background with `$.http.stream` or `$.process.spawn`: Claude Code holds back the user's next message
  while a `$.http.fetch` or `$.process.run` is open.

## A mod in other apps

An installed plugin sees only its own files, so a mod that serves several apps stays in its one folder and gives each
app its own manifest:

| App         | Manifest                                                                                          |
|-------------|---------------------------------------------------------------------------------------------------|
| Codex       | `.codex-plugin/plugin.json`, with its hooks file beside it                                        |
| Antigravity | `.antigravity-plugin/plugin.json`, with its hooks in the root `hooks.json`                        |
| OpenCode    | the root `package.json`, whose exports name the server part and the desktop label's `plugin.toml` |

Keep `plugin.json` out of the mod's root: Codex reads it first and refuses the schema Antigravity needs.

OpenCode's API is in its [plugin docs](https://opencode.ai/docs/build/plugins). A plugin there runs inside OpenCode's
own process, on Bun:

- An error it lets through stops the user's prompt.
- `process.execPath` isn't Node.
- The desktop part can't import a file outside its folder.

# Releasing

- The version bump covers `.claude-plugin/plugin.json`, the manifests for other apps, `package.json` and the OpenCode
  label's `plugin.toml`.
- After an update, Codex skips the plugin's hook until the user approves it again, and OpenCode asks the user to enable
  the label again. Tell the user.
