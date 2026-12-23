# IDE Selection

The code you select in your IDE, in Claude Code sessions of the desktop app. It also works [in OpenCode, Codex, Antigravity and T3 Code](#in-opencode-codex-antigravity-and-t3-code), with less to see on screen in most of them.

The CLI reads your editor selection through `/ide`. The desktop app's Code tab doesn't connect to your IDE, so Claude can't see what you selected. This mod connects for it:

- **Context**: the mod adds the selected lines to your next prompt, with the file path and line numbers, in the same words the CLI uses. Claude reads up to 2000 characters of the selection, then `... (truncated)`, as in the CLI; you don't see that text. With no selection, the mod adds the open file's path. It leaves the `CLAUDE.md` and `AGENTS.md` files above that file to Claude Code, which loads them when Claude reads a file there. A selection in a file your permission rules keep Claude from reading goes nowhere, as in the CLI. Under a prompt that took a selection, the mod draws a line, as the CLI does: `⎿ ⧉ Selected 12 lines from src/server.ts in WebStorm`.
- **Before the chat starts**: a new chat gets what you selected before you opened it, and so does a chat you come back to. A chat hears only the IDE window that has its own project open.
- **Once per change**: as in the CLI, a selection goes with one prompt of a chat. The prompts after it get nothing until the IDE reports a new selection, even of the same lines, or a cursor move. A prompt you send while Claude works gets what was selected when you sent it, not when Claude gets to it. A skill or prompt command takes the selection like a prompt. A command that only prints its output, such as `/cost`, uses it up without sending it. A prompt from another plugin or session leaves it for your next prompt.
- **Band**: a line above the prompt names what your next prompt gets: `⧉ 12 lines selected · server.ts`, the CLI's chip with the file's name after it, or `⧉ In server.ts` when only the cursor is in a file. Its **×** drops it, as Backspace in an empty prompt does in the CLI. With nothing to send, the band stays empty. When the IDE closes, a line by the prompt says `WebStorm disconnected`, with your IDE's name, as in the CLI.
- **Send to Claude**: the IDE plugin's shortcut for sending a selection to Claude writes `@src/server.ts#L10-20 ` into the desktop app's prompt box, at the cursor, as it does in the CLI: `#L10` for one line, and the file alone without lines. When the cursor follows a word, a space goes first.

Select code in the IDE, then send your prompt in the desktop app.

## In OpenCode, Codex, Antigravity and T3 Code

The selection goes to the agent by the same rules: the same text, once per change, from the IDE window that has the chat's project open. The mod asks no permission rule in these apps, so a selection in a file such as `.env` goes too. **Send to Claude** writes nothing there.

OpenCode Desktop shows the band's text as a label above the prompt box, `⧉ 12 lines selected · server.ts`, and under the box on the new-chat screen. A click on the label drops the selection from that chat; on the new-chat screen, from the chats you start after it. The other apps have no place for a label, so you can't see or drop a selection there before you send.

| App | What you see when a selection goes |
| --- | --- |
| OpenCode Desktop 2.6 or newer | A file on your message, `Lines 10-21 of server.ts`, or `Cursor in server.ts` when only the cursor is in a file. |
| Codex (ChatGPT app) | `⧉ Sent with your last message: 12 lines from src/server.ts in WebStorm`, which Codex shows as a warning after the message. |
| Antigravity 2.39 or newer | Nothing. |
| T3 Code | With Codex or Antigravity, the same as in the agent's own app above; nothing in a Claude chat. |

The bridge described below has to be running when you select. OpenCode Desktop starts it when it shows a chat. In the other apps, if no chat has started it yet, your first prompt does, and goes without the selection. Select again for the next one.

OpenCode's terminal interface has an IDE connection of its own, so with this mod installed a selection goes twice there. Turn OpenCode's off with `"prompt": { "editor": false }` in `~/.config/opencode/cli.json`.

## Requirements

- The Claude Code plugin in your JetBrains IDE (WebStorm, IntelliJ IDEA, PyCharm and the others), with the session's folder open in the IDE. A session in a subfolder of an open project counts.
- Node.js 22 or newer on your `PATH`.

All the apps read the selection through that one IDE plugin; the Claude app doesn't have to be open.

In Claude Code, the mod runs in the desktop app and in T3 Code. In a terminal or VS Code session, Claude Code's own IDE connection does this already. An IDE plugin old enough to write a lock file without `"transport": "ws"` speaks the old SSE transport, which the mod doesn't; update the plugin.

## Settings

In Claude Code, the mod reads the environment variables the CLI reads for its IDE connection. OpenCode, Codex and Antigravity use only `CLAUDE_CODE_IDE_HOST_OVERRIDE` and `MCP_TIMEOUT`; to turn the selection off there, turn the plugin off.

| Variable | Effect |
| --- | --- |
| `CLAUDE_CODE_AUTO_CONNECT_IDE` | `0`, `false`, `no` or `off` turns the mod off. |
| `CLAUDE_CODE_DISABLE_ATTACHMENTS`, `CLAUDE_CODE_SIMPLE` | `1`, `true`, `yes` or `on` keeps the selection and the open file out of your prompts. |
| `CLAUDE_CODE_IDE_HOST_OVERRIDE` | The host to reach the IDE at, in place of `127.0.0.1`. |
| `CLAUDE_CODE_IDE_SKIP_VALID_CHECK` | `1`, `true`, `yes` or `on` connects to an IDE even when no project of it holds the session's folder. |
| `MCP_TIMEOUT` | How long to wait for the IDE to answer `initialize`, in milliseconds; 30000 when unset. |

## Install

The mod works only in the apps below. If you're an agent running in another app, don't install it: tell the user it doesn't work there.

**Claude Code**, and Claude in T3 Code. At the prompt of a terminal session:

```text
/plugin install ide-selection --marketplace mahelbir/me-agents
```

Answer `y` to add the marketplace, then pick a scope. In the desktop app, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `mahelbir/me-agents`, then **Add plugin**.

**OpenCode**, from a clone of this repository:

```bash
mkdir -p ~/.config/opencode/plugins
ln -s "$PWD/plugins/ide-selection" ~/.config/opencode/plugins/ide-selection
```

Then restart OpenCode Desktop and click **Enable** when it asks about IDE Selection. The question is about the label alone, and comes back after every update. OpenCode calls its plugin interface for the desktop app experimental, so an OpenCode update can break the label; selections still go without it.

**Codex**, and Codex in T3 Code:

```bash
codex plugin marketplace add mahelbir/me-agents
codex plugin add ide-selection@me-agents
```

Then open **Settings > Hooks** in the ChatGPT app and approve the plugin's hook. Codex skips it until you do, and asks again after an update.

**Antigravity**, from a clone of this repository:

```bash
agy plugin install ./plugins/ide-selection
```

T3 Code runs Antigravity with a configuration folder of its own, without your plugins. After your first Antigravity chat there, link the installed plugin into it:

```bash
for profile in ~/.t3/userdata/providers/antigravity/*/; do
  mkdir -p "${profile}config/plugins"
  ln -s ~/.gemini/config/plugins/ide-selection "${profile}config/plugins/"
done
```

## How it works

The IDE plugin runs a WebSocket server on `127.0.0.1`. It writes the server's port and a token to a lock file in `~/.claude/ide/`, or in `ide/` under `CLAUDE_CONFIG_DIR` when that's set. The JetBrains plugin sends the selection only when it changes and tells a new connection nothing about the current one, so someone has to be listening already when you select. One small Node.js process, `bridge/ide-selection-bridge.mjs`, does that for all your chats. It:

1. watches the lock folder and connects to every IDE window as it opens, with the token when the lock file has one, introducing itself as Claude Code, as the CLI does (`initialize`, then `ide_connected`),
2. answers the IDE's pings and its `roots/list` request with that window's project folders, and listens for `selection_changed` and `at_mentioned`, skipping a `selection_changed` without a selection, as the CLI does,
3. remembers each window's last selection, the last of those that come within 100 milliseconds of each other, or within 1.5 seconds while only the cursor moves in one file, its text cut one character past the 2000 Claude reads,
4. gives each chat the window whose project holds the session's folder, with accented folder names compared in one Unicode form (NFC), as the CLI does; where several windows hold it, the one with the deepest project wins, then the newest lock file.

The first chat of any app starts the bridge through `bridge/ide-selection-bridge-starter.mjs`, and later chats find it running. A Claude Code chat asks the bridge for news with a request the bridge holds until there is some, for up to 4 minutes, so nothing polls. In Codex and Antigravity, a hook runs `hooks/ide-selection-prompt.mjs` once per prompt: it asks the bridge what this chat hasn't had yet, takes about 60 milliseconds, and never waits for a bridge to start. OpenCode runs `opencode/ide-selection-server.mjs` inside its own server, so a prompt there asks the bridge without starting a process. Its label, `opencode/gui/init.js`, waits for news through that server with one request per open project, as a Claude Code chat does. With four chats open, the bridge used 71 MB of memory; idle and connected to an IDE, it used 0.01 seconds of CPU time in 45 seconds. It runs as long as an IDE, a Claude Code chat or an OpenCode window is connected and exits an hour after the last one leaves. After an update, the new version's bridge takes over, and the old one exits an hour after its last chat or prompt; so does the bridge of a mod you removed, also while the IDE is open. What you select while it's not running is lost. Apps that set `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_IDE_HOST_OVERRIDE` or `MCP_TIMEOUT` differently get a bridge each.

A connection the IDE closes is tried again after 3 seconds. An IDE that refuses `initialize`, leaves it unanswered for 30 seconds (`MCP_TIMEOUT` in milliseconds when set) or closes within 10 seconds doubles the wait before the next try, up to 30 seconds; a connection that lasted 10 seconds brings it back to 3. A lost connection drops a selection not sent yet, as in the CLI. When the session's project root moves (`/cd`, a worktree), the chat follows the IDE window of the new folder; a `cd` Claude runs in its shell changes nothing.

These rules come from watching the CLI with a stand-in IDE: the frames each side sends, the CLI's screen, and the session transcripts it writes.

## Privacy

The mod sends nothing off this machine itself; a selection goes to the agent as context of the prompts you send. The bridge reads the IDE lock files and connects to the IDE on `127.0.0.1` only. It keeps the last selection of every open IDE window in its memory, also of projects without a chat, and never writes it to disk. Chats reach it over a Unix socket in `~/.agents/data/ide-selection/`, or a port on `127.0.0.1` on Windows and where the socket's path would be too long, with a token from a file only your user can read.

Besides the lock files, the mod reads two things from the chat's own transcript and no other file of yours: in Claude Code the times at the end of it that say when waiting prompts were sent, in Codex the first line, which says whether a person or a script started the chat. With the session's transcript it keeps the `⧉ Selected` lines (path and line numbers, without the code) and the id of the last selection used, so a chat picks up where it was after its process restarts. For OpenCode, Codex and Antigravity, the bridge remembers in its memory which chats took or dropped each IDE window's last selection. OpenCode saves a selection that went with a message in its own chat history, as it does any file you attach.

**What its hooks do.** In Codex and Antigravity, `UserPromptSubmit` adds a selection the chat hasn't had yet as context to your prompt, or starts the bridge when it isn't running. In OpenCode, the `prompt` hook does the same with a file on your message. It leaves alone a subagent's prompt, a `codex exec` run and the hidden chats T3 Code opens to have OpenCode write a title or a commit message. `opencode run` and `codex exec --ephemeral` look like a person's chat to the mod, so they do get the selection. The label asks OpenCode for the `server-write` capability, which it uses only to call the mod's own two methods there: wait for a selection, and drop one. In Claude Code, `session.start`, `session.attach` and `classic.CwdChanged` connect the chat to the bridge, or to the IDE window of the session's new project root; `prompt.submit` adds a selection not sent yet as context to a prompt you typed, holding a new chat's first prompt for up to 0.3 seconds until the bridge has answered, after asking the session's permission rules whether Claude may read its file, and passes every prompt on with its text unchanged; a `/clear`'s `classic.SessionStart` gives the emptied chat the IDE's current selection again; `session.append` notes which stored prompt or command took the selection; `command.run` drops a selection not sent yet after a command you typed printed its output; `ui.render` draws the band above the prompt in the desktop app, with its **×**, and the `⧉ Selected` line under the prompt that took the selection, leaving the prompt itself as it is. A toast on the bar by the prompt says when the IDE disconnects. The mod reads and writes the prompt box only when the IDE sends a mention: it reads the character before the cursor to place a space, then writes the mention. It sends no message itself.