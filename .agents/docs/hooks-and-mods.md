# Before writing a hook

Read the hook docs of each app it runs in:

- [Claude Code](https://code.claude.com/docs/en/hooks.md)
- [Codex](https://learn.chatgpt.com/docs/hooks.md)
- [Antigravity](https://antigravity.google/docs/hooks.md):
  `~/.gemini/antigravity/builtin/skills/agy-customizations/docs/hooks.md`
- [OpenCode server hooks](https://opencode.ai/docs/build/plugins/server#hooks) run inside the server plugin.

# Hooks

- For hooks that start a Node process on each match, choose the narrowest event and `matcher`.
  Add an `if` condition where the app honours it.
- The hook's script decides by itself whether a call concerns it, because the apps differ: Codex ignores a handler's
  `if`, and Antigravity has a hook system of its own, whose plugin install converts `hooks/hooks.json` but not the
  script. The script's tests feed it the input of each app.
- When an app loads a skill through a plugin, keep that skill off for that app in CC Switch to avoid duplicates.
- OpenCode [discovers skills](https://opencode.ai/docs/skills/#discovery) separately from hooks.
  Enable the skill in CC Switch for OpenCode unless the server plugin already
  [registers it](https://opencode.ai/docs/build/plugins/server#skills).
- What a plugin shares between apps goes to `~/.agents/data/<plugin>/`, as each app gives it a data folder of its own.
- For private plugins that need a marketplace, use `~/.agents/private-plugins/` as the local marketplace.

# Mods

A **mod** is a plugin whose `hooks/hooks.json` names a hooks module in `modules`, which only Claude Code loads.

- The hooks module lives under `hooks/`, in the format Claude Code loads, and its tests under `tests/`. Run
  `claude plugin test plugins/<mod>` after a change.
- A Node process the mod spawns is tested in `tests/*.test.mjs`, which `claude plugin test` skips: run those with
  `node --test`.
- Listen in the background with `$.http.stream` or `$.process.spawn`: Claude Code holds back the user's next message
  while a `$.http.fetch` or `$.process.run` is open.

# Plugin manifests

Keep all supported apps' files in the same plugin folder. An installed plugin sees only its own files.
Use the rows that apply to this plugin.

| App         | Files in this repository                                                                                          | Installation       |
|-------------|-------------------------------------------------------------------------------------------------------------------|--------------------|
| Claude Code | `.claude-plugin/plugin.json` and, for hooks or mods, `hooks/hooks.json`                                           | Shared marketplace |
| Codex       | `.codex-plugin/plugin.json` and any hooks it declares                                                             | Shared marketplace |
| Antigravity | `.antigravity-plugin/plugin.json` and, for hooks, `hooks.json` at the plugin root                                 | Plugin folder      |
| OpenCode    | `package.json` exporting `./server`. A desktop label also exports `./gui-experimental` pointing to `plugin.toml`. | Linked folder      |

Claude Code and Codex share one entry per published plugin in `.claude-plugin/marketplace.json`.
An entry for Codex alone needs no Claude manifest. Folder installs need no catalog entry.
Keep Antigravity's manifest in its own directory because Codex reads a root `plugin.json` first.

OpenCode's API is in its [plugin docs](https://opencode.ai/docs/build/plugins). A plugin there runs inside OpenCode's
own process, on Bun:

- An error it lets through stops the user's prompt.
- `process.execPath` isn't Node.
- The desktop part can't import a file outside its folder.

# Releasing

- Keep the version in sync across the manifests the plugin ships, including `package.json` and the desktop label's
  `plugin.toml` when present.
- After an update, tell the user to approve any Codex hooks again and re-enable the OpenCode desktop label if the
  plugin has one.
