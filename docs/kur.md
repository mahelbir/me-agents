# Changing `kur.mjs`

`kur.mjs` sets up a machine on any OS and stays safe to rerun.

## What goes where

- A tool, marketplace or plugin goes into its list in the script, a plugin into the list of each app it runs in.
- This repository's own plugins need no list entry: the script finds the ones with hooks, mods included, from their
  folders and manifests. A plugin with only a skill reaches the user through CC Switch instead.
- An app setting or plugin option goes into that app's settings template in `kit/`. A template holds nothing
  machine-specific, and a value that only one OS accepts goes into its `platformSettings`.

## Rules for a change

- Anything that installs, removes or overwrites a value already set asks Y/n first, once per kind of change, and each
  kind has a command-line option that answers it ahead. Agent Reach's channels are the exception: they follow the
  script's list without asking.
- Without a terminal, a question takes its default answer: yes, except for the repository's git hooks.
- The script never installs a language or toolchain, not even as a side effect of another install. It prints a manual
  step for it, and the tools that build on it install on a later run.
- What the script cannot do itself is printed as a manual step at the end.
- An app whose command is missing is skipped, not reported as a failure.

## App limits the script works around

- Codex has no update command for a single plugin. Upgrading a Git marketplace updates its plugins, while a plugin from
  a local marketplace is added again, which turns a disabled one back on, so the script leaves a disabled one as it is.
- OpenCode's CLI installs no local folder, so a mod is linked into its plugins folder.
- T3 Code's Antigravity profiles load no plugin of the user's, so the ones from this repository are linked into them.
- A command that a desktop app ships inside itself is linked to `~/.local/bin`, so it updates with its app.
