# IDE Selection

The code you select in your IDE, in Claude Code sessions of the desktop app. It also works [in Codex, Antigravity and T3 Code](#in-codex-antigravity-and-t3-code), with less to see on screen.

The CLI reads your editor selection through `/ide`. The desktop app's Code tab doesn't connect to your IDE, so Claude can't see what you selected. This mod connects for it:

- **Context**: the mod adds the selected lines to your next prompt, with the file path and line numbers, in the same words the CLI uses. Claude reads up to 2000 characters of the selection, then `... (truncated)`, as in the CLI; you don't see that text. With no selection, the mod adds the open file's path. It leaves the `CLAUDE.md` and `AGENTS.md` files above that file to Claude Code, which loads them when Claude reads a file there. A selection in a file your permission rules keep Claude from reading goes nowhere, as in the CLI. Under a prompt that took a selection, the mod draws a line, as the CLI does: `⎿ ⧉ Selected 12 lines from src/server.ts in WebStorm`.
- **Before the chat starts**: a new chat gets what you selected before you opened it, and so does a chat you come back to. A chat hears only the IDE window that has its own project open.
- **Once per change**: as in the CLI, a selection goes with one prompt of a chat. The prompts after it get nothing until the IDE reports a new selection, even of the same lines, or a cursor move. A skill or prompt command takes the selection like a prompt. A command that only prints its output, such as `/cost`, uses it up without sending it. A prompt from another plugin or session leaves it for your next prompt.
- **Band**: a line above the prompt names what your next prompt gets: `⧉ 12 lines selected · server.ts`, the CLI's chip with the file's name after it, or `⧉ In server.ts` when only the cursor is in a file. Its **×** drops it, as Backspace in an empty prompt does in the CLI. With nothing to send, the band stays empty. When the IDE closes, a line by the prompt says `WebStorm disconnected`, with your IDE's name, as in the CLI.
- **Send to Claude**: the IDE plugin's shortcut for sending a selection to Claude writes `@src/server.ts#L10-20 ` into the desktop app's prompt box, at the cursor, as it does in the CLI: `#L10` for one line, and the file alone without lines. When the cursor follows a word, a space goes first.

Select code in the IDE, then send your prompt in the desktop app.

## In Codex, Antigravity and T3 Code

The selection goes to the agent by the same rules: the same text, once per change, from the IDE window that has the chat's project open. These apps have no place for the band, its **×** or **Send to Claude**, so you can't see or drop a selection before you send. They also have no permission rule to ask, so a selection in a file such as `.env` goes too.

| App | What you see when a selection goes |
| --- | --- |
| Codex (ChatGPT app) | `⧉ Sent with your last message: 12 lines from src/server.ts in WebStorm`, which Codex shows as a warning after the message. |
| Antigravity 2.39 or newer | Nothing. |
| T3 Code | The same as in the agent's own app above, and nothing in a Claude chat. |

The bridge described below has to be running when you select. If no chat has started it yet, your first prompt does, and goes without the selection. Select again for the next one.

## Requirements

- The Claude Code plugin in your JetBrains IDE (WebStorm, IntelliJ IDEA, PyCharm and the others), with the session's folder open in the IDE. A session in a subfolder of an open project counts.
- Node.js 22 or newer on your `PATH`.

All the apps read the selection through that one IDE plugin; the Claude app doesn't have to be open.

In Claude Code, the mod runs in the desktop app and in T3 Code. In a terminal or VS Code session, Claude Code's own IDE connection does this already. An IDE plugin old enough to write a lock file without `"transport": "ws"` speaks the old SSE transport, which the mod doesn't; update the plugin.

## Settings

In Claude Code, the mod reads the environment variables the CLI reads for its IDE connection. Codex and Antigravity use only `CLAUDE_CODE_IDE_HOST_OVERRIDE` and `MCP_TIMEOUT`; to turn the selection off there, turn the plugin off.

| Variable | Effect |
| --- | --- |
| `CLAUDE_CODE_AUTO_CONNECT_IDE` | `0`, `false`, `no` or `off` turns the mod off. |
| `CLAUDE_CODE_DISABLE_ATTACHMENTS`, `CLAUDE_CODE_SIMPLE` | `1`, `true`, `yes` or `on` keeps the selection and the open file out of your prompts. |
| `CLAUDE_CODE_IDE_HOST_OVERRIDE` | The host to reach the IDE at, in place of `127.0.0.1`. |
| `CLAUDE_CODE_IDE_SKIP_VALID_CHECK` | `1`, `true`, `yes` or `on` connects to an IDE even when no project of it holds the session's folder. |
| `MCP_TIMEOUT` | How long to wait for the IDE to answer `initialize`, in milliseconds; 30000 when unset. |

## Install

**Claude Code**, and Claude in T3 Code. At the prompt of a terminal session:

```text
/plugin install ide-selection --marketplace mahelbir/me-agents
```

Answer `y` to add the marketplace, then pick a scope. In the desktop app, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `mahelbir/me-agents`, then **Add plugin**.

**Codex**, and Codex in T3 Code:

```bash
codex plugin marketplace add mahelbir/me-agents
codex plugin add ide-selection@me-agents
```

Then open **Settings > Hooks** in the ChatGPT app and approve the plugin's hook. Codex skips it until you do, and asks again after an update.

**Antigravity**, from a clone of this repository:

```bash
agy plugin install ./mods/ide-selection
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
3. remembers each window's last selection, the last of those that come within 100 milliseconds of each other, its text cut one character past the 2000 Claude reads,
4. gives each chat the window whose project holds the session's folder, with accented folder names compared in one Unicode form (NFC), as the CLI does; where several windows hold it, the one with the deepest project wins, then the newest lock file.

The first chat of any app starts the bridge through `bridge/ide-selection-bridge-starter.mjs`, and later chats find it running. A Claude Code chat asks the bridge for news with a request the bridge holds until there is some, for up to 4 minutes, so nothing polls. In Codex and Antigravity, a hook runs `hooks/ide-selection-prompt.mjs` once per prompt: it asks the bridge what this chat hasn't had yet, takes about 60 milliseconds, and never waits for a bridge to start. With four chats open, the bridge used 71 MB of memory; idle and connected to an IDE, it used 0.01 seconds of CPU time in 45 seconds. It runs as long as an IDE or a Claude Code chat is connected and exits an hour after the last one leaves. After an update, the new version's bridge takes over, and the old one exits an hour after its last chat or prompt. What you select while it's not running is lost.

A connection the IDE closes is tried again after 3 seconds. An IDE that refuses `initialize`, leaves it unanswered for 30 seconds (`MCP_TIMEOUT` in milliseconds when set) or closes within 10 seconds doubles the wait before the next try, up to 30 seconds; a connection that lasted 10 seconds brings it back to 3. A lost connection drops a selection not sent yet, as in the CLI. When the session's project root moves (`/cd`, a worktree), the chat follows the IDE window of the new folder; a `cd` Claude runs in its shell changes nothing.

These rules come from watching the CLI with a stand-in IDE: the frames each side sends, the CLI's screen, and the session transcripts it writes.

## Privacy

The mod sends nothing off this machine itself; a selection goes to the agent as context of the prompts you send. The bridge reads the IDE lock files and connects to the IDE on `127.0.0.1` only. It keeps the last selection of every open IDE window in its memory, also of projects without a chat, and never writes it to disk. Chats reach it over a Unix socket in `~/.agents/data/ide-selection/`, or a port on `127.0.0.1` on Windows and where the socket's path would be too long, with a token from a file only your user can read.

Besides the lock files, the mod reads no file of yours. With the session's transcript it keeps the `⧉ Selected` lines (path and line numbers, without the code) and the id of the last selection used, so a chat picks up where it was after its process restarts. For Codex and Antigravity, the bridge remembers in its memory which selection each chat had last.

**What its hooks do.** In Codex and Antigravity, `UserPromptSubmit` adds a selection the chat hasn't had yet as context to your prompt, or starts the bridge when it isn't running. In Claude Code, `session.start`, `session.attach` and `classic.CwdChanged` connect the chat to the bridge, or to the IDE window of the session's new project root; `prompt.submit` adds a selection not sent yet as context to a prompt you typed, after asking the session's permission rules whether Claude may read its file, and passes every prompt on with its text unchanged; a `/clear`'s `classic.SessionStart` gives the emptied chat the IDE's current selection again; `session.append` notes which stored prompt or command took the selection; `command.run` drops a selection not sent yet after a command you typed printed its output; `ui.render` draws the band above the prompt in the desktop app, with its **×**, and the `⧉ Selected` line under the prompt that took the selection, leaving the prompt itself as it is. A toast on the bar by the prompt says when the IDE disconnects. The mod reads and writes the prompt box only when the IDE sends a mention: it reads the character before the cursor to place a space, then writes the mention. It sends no message itself.