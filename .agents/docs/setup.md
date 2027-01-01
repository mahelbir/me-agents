# Changing `setup.mjs`

`setup.mjs` sets up a machine on any OS and stays safe to rerun.

## Choose what to run

Run `node setup.mjs` for the full setup with prompts.
With arguments, setup runs only the actions you name.
Each option accepts `yes` to run or `no` to skip.
Omitting the value uses the prompt default, `yes` except for `--repo-hooks` and `--remove-agents`.
Run `node setup.mjs --help` for the full list.

- `node setup.mjs --opencode-settings` applies only OpenCode preferences.
- `node setup.mjs --missing-plugins --installed-plugins` installs and updates plugins across installed apps.
- `node setup.mjs --links` links the kit and missing desktop commands.
- `node setup.mjs --agents` installs personal roles and their optional global commands.
- `node setup.mjs --remove-agents yes` removes unchanged managed entries and keeps user data.
- `node setup.mjs --agent-reach` links the skill and syncs channels, including removal of unlisted channels.

See [Personal agents](../../docs/personal-agents.md) for file locations and how setup resolves paths.

## Sync preferences

Settings flow from `kit/` to installed apps. Removing a key from a template leaves its local value intact.

- In full setup, declining to replace settings still adds missing values, except for CC Switch.
  An explicit `no` on the command line skips the entire app template.
- Codex reads and writes the user layer of `config.toml` through its app server.
  Its JSON template lists only the keys to update, so local tables and comments survive.

## What goes where

- A tool, marketplace or plugin goes into its list in the script, a plugin into the list of each app it runs in.
- Setup discovers this repository's plugins from [each app's files](hooks-and-mods.md#plugin-manifests).
  For Claude Code hooks and mods and for Codex plugins, the catalog entry must match the folder name and path.
  Antigravity and OpenCode use their own files even when the plugin has no Claude Code hooks.
- This repository's skill-only plugins reach the user through CC Switch.
- Prefer a plugin for third-party skills when the app includes the plugin name in skill calls.
  This keeps Matt Pocock's `mattpocock-skills:code-review` distinct from Claude Code's built-in `code-review`
  and other skills with the same name.
- In each app's template in `kit/`, include only settings you want to sync across devices, even if they match the
  app's defaults. Put OS-specific values in `platformSettings`. Leave out credentials, server definitions, trusted
  workspaces, permissions and local paths.

## Rules for a change

- Anything that installs, removes or overwrites a value already set asks Y/n first, once per kind of change, and each
  kind has a command-line option that answers it ahead. Agent Reach's channels follow the script's list without asking.
- The script never installs a language or toolchain, not even as a side effect of another install. It prints a manual
  step for it, and the tools that build on it install on a later run.
- What the script cannot do itself is printed as a manual step at the end.
- An app whose command is missing is skipped, not reported as a failure.

## App limits the script works around

- Codex has no update command for a single plugin. Upgrading a Git marketplace updates its plugins, while a plugin from
  a local marketplace is added again, which turns a disabled one back on, so the script leaves a disabled one as it is.
  For local updates, setup reads the version from the root `plugin.json`, then the Codex manifest, then the Claude
  manifest, using the first file it finds.
- OpenCode loads local plugins from links into this checkout. Keep the checkout in place.
- Restart OpenCode after plugin setup to load [opencode-plugin-bridge](https://github.com/tinesoft/opencode-plugin-bridge)
  at the version pinned in `setup.mjs`. It loads only skills from enabled Claude Code plugins.
  Leave those skills off in CC Switch for OpenCode.
- T3 Code's Antigravity profiles load no plugin of the user's, so the ones from this repository are linked into them.
- A command that a desktop app ships inside itself is linked to `~/.local/bin`, so it updates with its app.
