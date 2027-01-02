## Read First

- Before adding or changing a personal agent, read [Personal agents](docs/personal-agents.md).
- **A hook, a mod, or a plugin's support:** read `.agents/docs/hooks-and-mods.md` before
  adding or changing it.
- **A tool, an app setting or an app plugin for the user's machine:** it goes into the lists in `setup.mjs` or a settings
  template in `kit/`, never onto one machine by hand. Read `.agents/docs/setup.md` first, and before any other change to
  `setup.mjs`. To only use the script, run `node setup.mjs --help`.
- **CC Switch:** Read the [CLI README](https://raw.githubusercontent.com/SaladDay/cc-switch-cli/refs/heads/main/README.md) first.
  Use the installed CLI if it supports the requested operation and the desktop app's database schema.
  Otherwise, provide manual instructions. Never downgrade the database.
- **The user's global agent instructions**, such as `~/.claude/CLAUDE.md`: read `.agents/docs/global-instructions.md` before
  changing them, as several apps share one text.

## Layout

- Write scripts as Node ES modules (`.mjs`) that run on Windows, macOS and Linux.
  Use Node built-ins and local modules so scripts run without installing npm dependencies.
  A single `.mjs` file may hold the entire implementation, regardless of size (God class 😄).
- `plugins/<plugin>/` holds each plugin, including mods. A skill lives in `skills/<skill>/` with its tests in
  `tests/*.test.mjs`, run by `node --test`.
- Include only the manifests and marketplace entries required by the apps and installation methods a plugin supports.
- `kit/` holds the setup's own helper scripts and settings templates, grouped by topic. It is linked to `~/.agents/kit`,
  the path that skills and project files call its scripts by, so moving a script breaks them.
- `.reference/` holds git-ignored shallow clones of the upstream repositories the mods build on; read them for an
  integration's real behaviour before guessing.

## Where a New Skill Goes

- **Global, user or workspace-scoped (default):** a plugin under `plugins/<skill>/`. The user installs it in CC Switch
  once it is pushed.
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
- Data a skill keeps between runs goes to `~/.agents/data/<skill>/`, as CC Switch reinstalls the skill's own folder on
  every update.
- Agent instruction files are one family: `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md` and `CLAUDE.local.md`, in any
  letter case. Code or text that reads or writes one of them covers the whole family. Claude Code loads both `CLAUDE.md`
  and `AGENTS.md`, the latter through its built-in `cc-plugin-agents-md` plugin, set up in `kit/harness/claude/settings.json`.
- For agents such as Claude Code (`cc`), design, test and document for the desktop app first and the CLI second.

## Committing and Releasing

- A commit that changes any file of a plugin bumps the plugin's `version` in that same commit, by semver: a fix the
  patch, a feature the minor, a breaking change the major. An unpushed bump covers the commits after it: keep the
  version until the push, unless a commit calls for a larger step than the one already made. Installs elsewhere, and
  Codex on this machine, update only when it changes. Bump every manifest the plugin ships in the same commit.
  Omit `version` from marketplace entries.
- A skill edit reaches the user's apps only after a push and an update in CC Switch, which installs from the pushed
  state. An installed plugin's hook or mod is read from this folder in Claude Code and goes live after
  `/reload-plugins`.
- Run `claude plugin validate .` from the root after changing a manifest or the marketplace.
- When the pre-commit hook stages `kit/cc-switch/skills.json`, keep it in that commit even if it seems unrelated, also
  when amending.
- A folder with its own `LICENSE` keeps it; changes to derived work are recorded in that folder's `NOTICE`.
