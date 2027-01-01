# Personal agents

Run `node setup.mjs --links --agents` from the repository root.
Setup links the shared kit and installs roles for the Claude Code, Codex
and Antigravity clients it finds. Start a new chat after setup.

## Shared roles

For a shared role, put the display name in the first heading of
`agents/<id>/agent.md`, followed by a one-paragraph description and
the instructions. The folder name is the stable agent ID.

## Private roles

For a private role kept in another checkout, create
`agents/<id>.local.json` on each machine. Git ignores this file.
For example, `agents/sample.local.json` could use the following paths.

```json
{
  "root": "../../external-project",
  "instructions": ".agents/roles/sample/agent.md",
  "mcp": ".mcp.json",
  "command": "tool.mjs"
}
```

Setup resolves `root` from the local file's directory and other paths
from that root. The instructions default to `agent.md`.
The role reads its source in place while working in the caller's project.
Use only trusted checkouts. Keep both checkouts available.
Keep project-specific code and tests in the referenced checkout.

## Commands, MCP and data

- Omit `command` to skip the launcher. Otherwise setup installs an executable
  named after the ID in `~/.local/bin`. On Unix the source script must already
  be executable. Setup leaves external checkouts unchanged. On Windows, reopen the terminal
  after setup. On other systems, include this directory in PATH.
- Set `mcp` in the private role reference to load named HTTPS endpoints
  from the selected JSON file's `mcpServers` object. Setup adds these
  endpoints to the Claude and Antigravity agent files. Omit `mcp` to skip
  extra servers. Codex inherits the session's servers.
- Keep runtime data in `~/.agents/data/agents/<id>/` and credentials in
  the OS credential store. A role's resource directory is separate from
  the skill catalog and subject to the client's filesystem permissions.

## Update or remove agents

Rerun `node setup.mjs --agents` after changing the name, description
or paths. Setup preserves manually edited entries.

With the kit linked, `setup-project-mcp` refreshes installed Claude and
Antigravity roles that reference the MCP file it edits. Open a new chat
to pick up changes. This works for plain HTTPS endpoints only.
After a manual edit, ask `setup-project-mcp` to sync that file or rerun
`node setup.mjs --agents`. No background process watches the files.

`node setup.mjs --remove-agents yes` removes unchanged managed files
and launchers while keeping personal data and source files.
