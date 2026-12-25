# me-agents

Public repository of an AI agent setup, published as a plugin marketplace.

## Key Conventions

- All skill content is written in English and names no chat language: the agent follows the user's language on its
  own.
- Every skill's `SKILL.md` frontmatter lists `Skill` in `allowed-tools`, added to any list the skill already has.
- Skills run in any agent harness: a harness-specific tool or path appears only as one option beside the neutral way.
- Skill content is written for an agent: write and edit it with the `writing-for-agents` and `skill-creator` skills.
  `no-ai-slop` matches only text a person reads.
- Claude Code means its desktop app first and the CLI second: design, test and document for the app.
- A plugin works in Claude Code, Codex and Antigravity, its hooks included. A mod is a plugin whose `hooks/hooks.json`
  names a hooks module in `modules`, which only Claude Code loads. A mod that also serves other apps stays in its one
  folder, as an installed plugin sees only its own files, and gives each app its own manifest: `.codex-plugin/`
  and `.antigravity-plugin/`, each with its own hooks file, and for OpenCode the root `package.json`, whose exports
  name the server part and the desktop label's `plugin.toml`. Keep `plugin.json` out of the root:
  Codex reads it first and refuses the schema Antigravity needs. An OpenCode plugin runs inside OpenCode's
  own process, on Bun: an error it lets through stops the user's prompt, and `process.execPath` isn't Node there. Its
  API is in the [plugin docs](https://opencode.ai/docs/build/plugins); the desktop part can't import a file outside its
  folder. Before
  writing a hook, read the hook docs of [Claude Code](https://code.claude.com/docs/en/hooks.md) and
  [Codex](https://learn.chatgpt.com/docs/hooks.md), and for Antigravity its built-in `agy-customizations` skill,
  `~/.gemini/antigravity/builtin/skills/agy-customizations/docs/hooks.md`, with each tool's argument names in
  [its docs](https://antigravity.google/docs/hooks.md). Codex's hook system is similar to Claude Code's but ignores a
  handler's `if`; Antigravity's is its own, and its plugin install converts `hooks/hooks.json` but not the script. So a
  hook's script decides by itself whether a call concerns it, and its tests feed it the input of each app.
- A hook runs only when it is needed, as every match starts a Node process: give it the narrowest event and `matcher`,
  plus an `if` for the apps that honour it.
- A mod that listens in the background does it with `$.http.stream` or `$.process.spawn`: Claude Code holds back the
  user's next message while a `$.http.fetch` or `$.process.run` is open.
- Agent instruction files are one family: `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md` and `CLAUDE.local.md`, in any
  letter case. Code or text that reads or writes one of them covers the whole family. Claude Code loads both
  `CLAUDE.md` and `AGENTS.md`, the latter through its built-in `cc-plugin-agents-md` plugin.
- The user's global agent instructions are a shared prompt in CC Switch, written at the start of a file per app:
  `~/.claude/CLAUDE.md` for Claude Code, `~/.codex/AGENTS.md` for Codex, `~/.config/opencode/AGENTS.md` for OpenCode
  and `~/.gemini/config/AGENTS.md` for Antigravity. A change to the shared text goes between the `cc-switch:shared`
  marker lines of one of these files only; then ask the user to choose "Keep external changes" on CC Switch's Prompts
  page, which updates the others. Keep the marker lines as they are, since CC Switch stops writing to a file whose
  markers are damaged. A rule that names one app's own file, command or model goes into the `## <App> Rules` section
  below the markers of that app's file, and each other app that has its own way gets its counterpart there.
- Scripts are Node ES modules (`.mjs`), so they run on Windows, macOS and Linux alike; a mod's hooks module keeps the
  format Claude Code loads.
- CC Switch installs every plugin's skill from this repository's pushed state, so a skill edit reaches the user's apps
  only after a push and an update in CC Switch. A skill whose plugin ships hooks reaches Claude Code, Codex and
  Antigravity through that plugin and stays off for them in CC Switch.
- When the pre-commit hook stages `kit/cc-switch/skills.json`, keep it in the same commit even if it seems unrelated.
  Preserve those changes when amending the commit.
- A skill that keeps the user's data between runs stores it in `~/.agents/data/<skill>/`, outside its own folder,
  which CC Switch reinstalls on every update. What a plugin shares between apps goes to `~/.agents/data/<plugin>/`, as
  each app gives it a data folder of its own.
- The user's machine reads the marketplace from this folder, so an edit to an installed mod or plugin goes live after
  `/reload-plugins`; a new one goes live once installed with `claude plugin install <name>@me-agents --scope user`.
  Other installs, and Codex on this machine too, update only when its `version` changes: a commit that changes any file
  of a plugin or mod, whichever app that file serves, bumps its `version` in that same commit, by semver (a fix the
  patch, a feature the minor, a breaking change the major). A plugin has one version, the same in every app: the bump
  goes into all its manifests at once, `.claude-plugin/plugin.json`, those for other apps, `package.json` and the
  OpenCode label's `plugin.toml`, while the marketplace entry carries no `version`. After an update, Codex skips the
  plugin's hook until the user approves it again, and OpenCode asks the user to enable the label again.
- A folder with its own `LICENSE` keeps it; changes to derived work are recorded in that folder's `NOTICE`.

## Skill Creation Location

When the user requests a new skill, decide where to create it based on scope:

- **Global, user or workspace-scoped skill (default)** → create as a plugin under `./plugins/<skill-name>/` and list
  it in the marketplace; the user installs it in CC Switch once it is pushed.
- **Project-scoped skill** → create under `./.agents/skills/`.
- **Private skill** → create as a plugin under
  `~/.agents/private-plugins/<skill-name>/`, laid out like the ones in `./plugins/`, and link its skill folder into
  `~/.cc-switch/skills/`; the user imports it in CC Switch once and turns it on for each app there. Nothing in this
  repository names it. The first one that ships hooks turns `~/.agents/private-plugins/` into a local marketplace to
  install it from.

## Repository Layout

- `.claude-plugin/marketplace.json` lists every installable plugin; each entry's source is its folder in this
  repository.
- `.reference/` holds git-ignored shallow clones of the upstream repositories the mods build on; read them for an
  integration's real behaviour before guessing.
- `kit/` holds the setup's own helper scripts, notes and settings templates, grouped by topic.
- Plugins, mods included, live in `plugins/<plugin>/`: manifest in `.claude-plugin/plugin.json`, the skill in
  `skills/<skill>/` with its `tests/*.test.mjs` run by `node --test`, and the hooks in `hooks/hooks.json`. The skill
  folder holds only what any harness can load, so it works on its own where hooks or plugins are not supported.
- A mod keeps its hooks module under `hooks/` and its tests under `tests/`. Run `claude plugin test plugins/<mod>`
  after a change and `claude plugin validate .` from the root. A Node process a mod spawns is tested in
  `tests/*.test.mjs`, which `claude plugin test` skips: run those with `node --test`.
- `kur.mjs` (god file) sets up a machine on any OS and is safe to rerun: it links `kit/` to `~/.agents/kit` and each
  missing command that a desktop app ships inside itself to `~/.local/bin`, so the command updates with its app; merges
  each app's settings template in `kit/` into that app's settings file, leaving keys the template lacks alone and
  waiting while the app runs; installs each missing command-line tool that has an install command in its lists once that
  command's installer and the tool's prerequisites are on the machine, and prints a manual step last for every other
  missing tool, package manager, unfinished setup and desktop app; then installs the missing plugins and updates the
  installed ones, app by app. Claude Code, Codex
  and Antigravity each have their own catalog of plugins to install and retired plugins to uninstall, with the
  marketplaces those need, and an app whose command is missing is skipped; without `claude`, its settings template and
  the language servers are skipped too. Codex has no update command for a single plugin: upgrading a Git marketplace
  updates its plugins, while a plugin from a local marketplace is added again, which turns a disabled one back on, so
  the script leaves a disabled one as it is.
  Every mod goes into Claude Code's catalog, into Codex's or Antigravity's too when it has that app's manifest, and
  every other plugin that ships hooks into all of them, all found from the folders. The ones in Antigravity are also
  linked into T3 Code's Antigravity profiles, which load no plugin of the user's. A mod with an OpenCode manifest is
  linked into OpenCode's plugins folder, as its CLI installs no local folder. A tool, marketplace or plugin goes into
  its lists, a plugin into the list of each app it runs in, and an app setting or plugin option into
  its template, never onto one machine by hand; a template holds nothing machine-specific, and a value that only one OS
  accepts goes into the template's per-OS part. A language or toolchain is never installed by the script, not even as
  a side effect of another install: it is a manual step, and the tools that build on it install once it is there.
  Anything that installs, removes or overwrites a value already set asks Y/n first, once per kind of change; without a
  terminal to ask, the answer is yes. Agent Reach's channels follow the script's list without asking. Each kind of
  change has a command-line option that answers it ahead, listed by `node kur.mjs --help`: to use the script, run
  that rather than reading it.
