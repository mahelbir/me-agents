# me-agents

My AI agent setup in one repository. It's also a plugin marketplace.

## Install

Two ways, pick one per app. A skill installed both ways shows up twice in Claude Code.

**As Claude Code plugins.** Add the marketplace, then install the plugins you want:

```bash
claude plugin marketplace add mahelbir/me-agents
claude plugin install code-me@me-agents
```

`/plugin` in Claude Code lists them all. You can also paste this repository's link into Claude Code and ask it to
install the plugins. It runs the same commands.

**As a skill repository in CC Switch.** Add `https://github.com/mahelbir/me-agents` as a skill repository in CC
Switch, then install the skills you want. CC Switch syncs them to Claude Code, Codex and the other apps it manages, and
its update button pulls new versions. CC Switch has no command for adding a repository, so you add it in the app
yourself.

## Skills I use

[`kit/cc-switch/skills.json`](kit/cc-switch/skills.json) lists the skills I have installed in CC Switch from this
repository and others, with a link to each one's source and the apps it's turned on for.
