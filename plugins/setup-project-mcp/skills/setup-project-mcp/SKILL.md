---
name: setup-project-mcp
description: Add, update or remove project MCP servers for Claude Code, Codex, Antigravity and OpenCode. Use for project MCP setup, moving keys to the OS credential store, or syncing a manually edited project MCP file to personal agents. Excludes global server setup.
argument-hint: "[server name, URL or docs link]"
allowed-tools: Skill
---

# Project MCP servers

If the user only wants personal agents refreshed after a manual edit,
go directly to [step 7](#7-refresh-personal-agents) with the named file.
Use the project's `.mcp.json` when that is the only source in question.
Leave project files and credentials untouched in this case.

Add each server to every app's own project file by editing the file, so the setup travels with the repository. The files hold **key references** such as `{key:context7}`; each machine resolves a reference from its own credential store when an app connects.

| App | Project file | Before the server runs | OAuth sign-in |
| --- | --- | --- | --- |
| Claude Code | `.mcp.json` | approve the server when a new session asks | `/mcp` |
| Codex | `.codex/config.toml` | trust the project | `codex mcp login <server>` |
| Antigravity | `.agents/mcp_config.json` | trust the workspace | `/mcp`, or **Plugins > Installed** in the app |
| OpenCode | `opencode.json`, or the `opencode.jsonc` / `.opencode/` file the project already uses | nothing | `opencode mcp auth <server>` |

Ask first which apps to set up, unless the request names them. Use the question tool where there is one, in two steps, as Claude Code's takes at most four options:

1. "All four (recommended)" or "Let me choose".
2. Only after "Let me choose": Claude Code, Codex, Antigravity and OpenCode as four separate options, several answers allowed.

From here on, "every file" means the files of the chosen apps.

## 1. Learn the server

Read the project files that exist. When they hold servers the request doesn't mention that a chosen app lacks, offer to add those too, and wait for a yes.

Take the server's definition from its official documentation: the URL, or the package and command, and the exact header or environment variable that carries the key. The authentication the user named, or the one the project's entry already uses, stays. Otherwise take the first that fits:

1. **OAuth**, when the documentation offers it, sometimes at a URL of its own. The files hold only the URL, and each app signs in and keeps its token outside the project. An unauthenticated `initialize` POST that answers 401 with `resource_metadata` in its `WWW-Authenticate` header also shows it.
2. **Key**, when the server needs one.
3. **None.**

### Name the server

In a file, one name leads to one address: a second entry under it replaces the first. The name in a snippet the user pastes is the product's default, the same for every installation of it, so settle the name yourself before you write:

- **The product runs at an address of the user's own**, such as a self-hosted panel: put the installation's name after the product's from the start (`grafana-staging`). Use what the project calls that machine or environment, else the part of the host that tells installations apart. A second installation then fits beside it.
- **The name is taken, by the same address:** it is the same server. Add it only to the files that lack it.
- **The name is taken, by another address**, in the project files or by another server in the same request: these are two servers. Keep both, each with its installation's name (`grafana-staging`, `grafana-production`), and say so instead of asking. Replace the first only when the user says it moved.

A rename costs the user a new approval and OAuth sign-in in each app, as those are kept per name: tell them which server it concerns. Search the project for the old name as well, `mcp__<old name>__` in permission rules included, and update what points at the server.

### Name the key

Give each key a name. One the user can use in every project takes the server's name (`context7`). One that opens only this project's data, such as its database or its client's account, also takes the project's name (`acme-supabase`): names are shared across the machine, so two projects using `supabase` would overwrite each other's key.

### Check the user's global setup

When Codex is among the apps, look for each name you will write in the user's global Codex setup: `codex mcp get <server>` from the home folder, with its output discarded, exits 0 when the name is taken. Codex merges a global and a project entry of the same name field by field, so a global key is sent in place of the project's, and a global local server next to a project URL stops Codex from starting in the project. On a match, tell the user their Codex already has this server in every project, and ask whether the project still needs it for others; if so, put the project folder's name in front (`acme-context7`) in every file, an entry that was already there included. The key keeps its name.

Global MCP files often hold keys as plain text, and the apps' own `mcp list` and `mcp get` print the ones in arguments, some in `env` too. Ask them only what an exit code or a single filtered line can answer, and leave the files themselves unread.

Done when each server has a free name, a transport, an address or command, and one of the three.

## 2. Put the key script on the machine

Only for a server with a key. One script, `~/.agents/kit/mcp/mcp-key.mjs`, serves every project on the machine. Use it when it is there. When it is missing, this creates its folder and downloads it from this skill's repository:

```bash
node -e "fetch('https://raw.githubusercontent.com/mahelbir/me-agents/main/kit/mcp/mcp-key.mjs').then(r=>r.ok?r.text():Promise.reject(r.status)).then(t=>{const d=os.homedir()+'/.agents/kit/mcp';fs.mkdirSync(d,{recursive:true});fs.writeFileSync(d+'/mcp-key.mjs',t)})"
```

The script needs Node 18 or later, and on Linux `secret-tool` as well. Its `--help` lists its commands; when one that this skill uses is absent, download it again.

A project may still hold its own copy, `.agents/mcp/mcp-key.mjs`. Change every call to that copy, in the MCP files and the README, to the ones below, then delete it.

## 3. Write the entries

Keep what the files already hold, comments included, and use one server name in all of them.

Each app reaches the key its own way. Claude Code and Codex run a command for their headers. Antigravity sends a `${VAR}` in a header as literal text, and OpenCode reads only environment variables, which an app opened from the Dock or Start menu may lack; both therefore connect through `mcp-remote`, which runs the same command. `--header-command` needs its version 0.19 or later.

The files load the script with `node -e "import(…)"`, which finds the home folder on every system: `~` and `$HOME` stay literal text in an argument list and in the shell Windows apps use.

Pin every npm package that receives a key, `mcp-remote` included, to the version `npm view <package> version` prints, so that a later release can't reach the key unseen.

### Remote server with a key

`.mcp.json`

```json
{
  "mcpServers": {
    "context7": {
      "type": "http",
      "url": "https://mcp.context7.com/mcp",
      "headersHelper": "node -e \"import('file:///'+os.homedir()+'/.agents/kit/mcp/mcp-key.mjs')\" headers \"Authorization: Bearer {key:context7}\""
    }
  }
}
```

`.codex/config.toml`

```toml
[mcp_servers.context7]
url = "https://mcp.context7.com/mcp"
http_headers_helper = '''node -e "import('file:///'+os.homedir()+'/.agents/kit/mcp/mcp-key.mjs')" headers "Authorization: Bearer {key:context7}"'''
```

`.agents/mcp_config.json`

```json
{
  "mcpServers": {
    "context7": {
      "command": "npx",
      "args": [
        "-y", "mcp-remote@<version>", "https://mcp.context7.com/mcp", "--no-oauth",
        "--header-command", "node -e \"import('file:///'+os.homedir()+'/.agents/kit/mcp/mcp-key.mjs')\" headers \"Authorization: Bearer {key:context7}\""
      ]
    }
  }
}
```

`opencode.json`

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "context7": {
        "type": "local",
        "command": [
          "npx", "-y", "mcp-remote@<version>", "https://mcp.context7.com/mcp", "--no-oauth",
          "--header-command", "node -e \"import('file:///'+os.homedir()+'/.agents/kit/mcp/mcp-key.mjs')\" headers \"Authorization: Bearer {key:context7}\""
        ]
      }
    }
  }
}
```

Write the header the server documents, such as `"X-Api-Key: {key:some}"`; several headers are several quoted arguments. OpenCode 1.x (`opencode --version`) has no `servers` level: server names go directly under `mcp`.

### Remote server with OAuth or no authentication

Claude Code and Codex keep the entry above without its helper line. The other two connect directly:

- Antigravity: `"context7": { "serverUrl": "https://mcp.context7.com/mcp" }`
- OpenCode: `"context7": { "type": "remote", "url": "https://mcp.context7.com/mcp" }`

### Local server

When the server needs a key, the script starts it with the key in its environment. In `.mcp.json` and `.agents/mcp_config.json`:

```json
"brave-search": {
  "command": "node",
  "args": [
    "-e", "import('file:///'+os.homedir()+'/.agents/kit/mcp/mcp-key.mjs')",
    "run", "BRAVE_API_KEY={key:brave-search}", "--",
    "npx", "-y", "@brave/brave-search-mcp-server@<version>"
  ]
}
```

- Codex takes the same `command` and `args` under `[mcp_servers.brave-search]`.
- OpenCode takes `"type": "local"` and a single `command` array, `"node"` first.

Without a key, write the server's own command in place of the script. Settings that aren't secret stay readable in the file: `env` in Claude Code, Codex and Antigravity, `environment` in OpenCode.

## 4. Check what the repository gets

**Ignored files.** Run `git check-ignore -v` on every project file you wrote. AI-agent folders are often ignored on purpose, so show the user the matching rule and ask before changing it. Say what staying ignored means: the file exists on this machine only. Git can't bring back a file inside an ignored folder, so on a yes the folder rule becomes a content rule with exceptions:

```gitignore
.agents/*
!.agents/mcp_config.json
.codex/*
!.codex/config.toml
```

Confirm with `git status --short -uall`, which now lists every file; `check-ignore -v` keeps matching, on the exception.

**Literal keys.** Replace a key you find written out in a project MCP file with a reference, keeping the header it was sent in; this needs no question. If `git log --oneline -- <file>` shows the file was committed with it, tell the user to revoke that key and create a new one, since the history still holds it. Refer to a key by its name, never by its value.

## 5. Leave a note for the next machine

Only for a project with a key; OAuth servers ask for their sign-in by themselves. The script and the credential store don't travel with the repository, so a fresh clone has the servers and lacks both. Add this to the README's setup section, with the download command of step 2 written out, or give it to the user when there is no README. The last sentence is for projects that have an OAuth server.

````markdown
MCP keys: run these once on each machine, in this folder. The first gets the key script, the second asks for the keys this project needs. Both need Node.

```bash
<download command of step 2>
node "$HOME/.agents/kit/mcp/mcp-key.mjs" set
```

Servers with OAuth ask for a sign-in in each app.
````

## 6. Check that each app reads its file

This needs no key yet, so a server that fails to connect is fine here; one that is absent is not. From the project root:

1. With a key: `node "$HOME/.agents/kit/mcp/mcp-key.mjs" check` names every key you referenced. It exits 1 until the keys are stored, and 4 when it can't read the credential store.
2. `claude mcp get <server>`, filtered to its `Scope` line, gives the project. Local scope means a private entry of that name on this machine hides the project's: show the user `claude mcp remove <server> --scope local` and let them decide.
3. `codex -c 'projects={"<absolute project path>"={trust_level="trusted"}}' mcp get <server>` prints the address or command you wrote. The option trusts the project for this one command; without trust Codex leaves project servers out and says nothing. It hides the helper's text, so compare that with `.mcp.json` yourself.
4. `opencode mcp list` shows the server. It answers `No MCP servers configured` while OpenCode still loads the project, so repeat it every few seconds, up to half a minute, until the server appears. It leaves a background `opencode-cli serve` running.
5. Antigravity has no such command for project files, and its CLI opens a sign-in page when no one is signed in. Parse its JSON yourself and leave the rest to the user.

## 7. Refresh personal agents

After checking the project files, run this step yourself once for all
changed MCP JSON files, including renames and removals of server entries.
Run it even if sign-in or key storage is pending.
For a change to `.mcp.json`, run the following from the project root.

```bash
node "$HOME/.agents/kit/agents/install.mjs" .mcp.json
```

Replace the argument with the actual changed paths, quoting each separately.
Use the absolute path to the same helper when the shell lacks `$HOME`.
Skip this step if the helper is absent or no MCP JSON file changed, except
that an explicit sync request always needs the helper and the selected file.
If the helper is missing for an explicit sync, report that the linked kit
is required. Never run full setup or install agents on the user's behalf here.

Only previously installed Claude and Antigravity roles pointing to that
exact file can change. Codex inherits the current session's servers.
Report updated roles from the output. A successful silent run means no
role needed an update. If the helper fails, report the project and agent
results separately. Preserve manual edits, authentication and transport
settings. The agent installer accepts plain HTTPS endpoints only.
Never strip a helper, key reference or command to force a sync.
For a sync-only request, stop here and suggest a new chat for updated roles.

## 8. Hand over to the user

Everything left needs them. Give them, in this order, leaving out 1 and 3 when no server has a key:

1. The page where each key is created, and the command that stores the keys, run in the project folder. The script asks for each one in their own terminal without showing it:

   ```bash
   node "$HOME/.agents/kit/mcp/mcp-key.mjs" set
   ```

2. A new session in each app, opened at the project root, where the apps look for their files. There they approve or trust the project, and sign in to each OAuth server the way the first table says, a renamed one included.
3. A password manager as the home of the keys, since a new computer asks for them again. One with a command line can fill the store itself, one name at a time: `<command that prints the key> | node "$HOME/.agents/kit/mcp/mcp-key.mjs" set context7`.

Keys stay out of the chat, and so does the output of `headers`, which prints them. When the user is back, `check` reports every key as `ok`, and `claude mcp list` and `opencode mcp list`, filtered to the project's servers, connect. Report which servers you saw connect and which apps only the user can confirm.
