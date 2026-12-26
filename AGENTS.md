# me-agents

Public repository of an AI agent setup, published as a plugin marketplace.

## Read First

- **A hook, a mod, or a plugin's support for Codex, Antigravity or OpenCode:** read `docs/hooks-and-mods.md` before
  adding or changing it.
- **A tool, an app setting or an app plugin for the user's machine:** it goes into the lists in `kur.mjs` or a settings
  template in `kit/`, never onto one machine by hand. Read `docs/kur.md` first, and before any other change to
  `kur.mjs`. To only use the script, run `node kur.mjs --help`.
- **The user's global agent instructions**, such as `~/.claude/CLAUDE.md`: read `docs/global-instructions.md` before
  changing them, as several apps share one text.

## Layout

- `plugins/<plugin>/` holds every plugin, mods included: the manifest in `.claude-plugin/plugin.json`, the skill in
  `skills/<skill>/` and the skill's tests in its `tests/*.test.mjs`, run by `node --test`. Each plugin has an entry in
  `.claude-plugin/marketplace.json`.
- `kit/` holds the setup's own helper scripts and settings templates, grouped by topic. It is linked to `~/.agents/kit`,
  the path that skills and project files call its scripts by, so moving a script breaks them.
- `.reference/` holds git-ignored shallow clones of the upstream repositories the mods build on; read them for an
  integration's real behaviour before guessing.

## Where a New Skill Goes

- **Global, user or workspace-scoped (default):** a plugin under `plugins/<skill>/`, listed in the marketplace. The user
  installs it in CC Switch once it is pushed.
- **Project-scoped:** `.agents/skills/`.
- **Private:** a plugin under `~/.agents/private-plugins/<skill>/`, laid out like the ones in `plugins/`, with its skill
  folder linked into `~/.cc-switch/skills/`. The user imports it in CC Switch once and turns it on for each app there.
  Nothing in this repository names it.

## Writing Skills

- Write and edit skill content with the `writing-for-agents` and `skill-creator` skills.
- Skill content is in English and names no chat language: the agent follows the user's language on its own.
- A skill runs in any agent harness: a harness-specific tool or path appears only as one option beside the neutral way,
  and the skill folder works on its own where hooks or plugins are not supported.
- `SKILL.md` frontmatter lists `Skill` in `allowed-tools`, added to any list the skill already has.
- Scripts are Node ES modules (`.mjs`), so they run on Windows, macOS and Linux alike.
- Data a skill keeps between runs goes to `~/.agents/data/<skill>/`, as CC Switch reinstalls the skill's own folder on
  every update.
- Agent instruction files are one family: `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md` and `CLAUDE.local.md`, in any
  letter case. Code or text that reads or writes one of them covers the whole family. Claude Code loads both `CLAUDE.md`
  and `AGENTS.md`, the latter through its built-in `cc-plugin-agents-md` plugin, set up in `kit/claude/settings.json`.
- Claude Code means its desktop app first and the CLI second: design, test and document for the app.

## Committing and Releasing

- A commit that changes any file of a plugin bumps the plugin's `version` in that same commit, by semver: a fix the
  patch, a feature the minor, a breaking change the major. An unpushed bump covers the commits after it: keep the
  version until the push, unless a commit calls for a larger step than the one already made. Installs elsewhere, and
  Codex on this machine, update only when it changes. The bump goes into all of the plugin's manifests at once; the
  marketplace entry carries no `version`.
- A skill edit reaches the user's apps only after a push and an update in CC Switch, which installs from the pushed
  state. An installed plugin's hook or mod is read from this folder in Claude Code and goes live after
  `/reload-plugins`.
- Run `claude plugin validate .` from the root after changing a manifest or the marketplace.
- When the pre-commit hook stages `kit/cc-switch/skills.json`, keep it in that commit even if it seems unrelated, also
  when amending.
- A folder with its own `LICENSE` keeps it; changes to derived work are recorded in that folder's `NOTICE`.
