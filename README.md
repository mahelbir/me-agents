# me-agents

My AI agent setup in one repository. It's also a plugin marketplace.

See [Personal agents](docs/personal-agents.md) to set up agents across projects.

## Install

There are three ways. Replace `<plugin-name>` with the name of a folder in [`plugins/`](plugins). A plugin that doesn't
work in every app says so in its own README.

### 1. Ask your agent

Paste this into Claude Code, Codex, Antigravity or OpenCode:

```text
Install the <plugin-name> plugin from https://github.com/mahelbir/me-agents for the app you're running in.
If I didn't name a plugin, list the ones in the repository and ask me which I want.
Read the repository's README first, then the plugin's own README if it has one.
If the plugin doesn't work in this app, don't install it and tell me so.
When you're done, tell me what I still have to do myself.
```

The agent follows the steps for its app from the ways below.

### 2. Add the marketplace

**Claude Code:**

```bash
claude plugin marketplace add mahelbir/me-agents
claude plugin install <plugin-name>@me-agents
```

A chat that was already open gets the plugin after you type `/reload-plugins` in it.

**Codex:**

```bash
codex plugin marketplace add mahelbir/me-agents
codex plugin add <plugin-name>@me-agents
```

If the plugin has a hook, open **Settings > Hooks** in the ChatGPT app and approve it.

**Antigravity** installs a plugin from its folder, so clone the repository first:

```bash
git clone https://github.com/mahelbir/me-agents
agy plugin install ./me-agents/plugins/<plugin-name>
```

**OpenCode** doesn't read the marketplace. For a skill, use CC Switch; for any other plugin, follow its own README.

### 3. Use [CC Switch](https://github.com/farion1231/cc-switch)

**As plugins**, in Claude Code and Codex: add `mahelbir/me-agents` as a marketplace on the **Plugins** page, then
install the plugins you want.

**As skills**, in Claude Code, Codex, Antigravity and OpenCode: add `https://github.com/mahelbir/me-agents` as a skill
repository on the **Skills** page, then install the skills you want. A plugin without a skill isn't listed there.

Pick one of the two per app: a skill installed both ways shows up twice.

## My toolbox

[`kit/cc-switch/skills.json`](kit/cc-switch/skills.json) lists the skills I have installed in CC Switch from this
repository and others, with a link to each one's source and the apps it's turned on for.

My [AI bookmarks on Raindrop](https://mahelbir.raindrop.page/ai-76674826) also cover plugins, tools and models.
