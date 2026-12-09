# IDE Selection

The code you select in your IDE, in Claude Code sessions of the desktop app.

The CLI reads your editor selection through `/ide`. The desktop app's Code tab doesn't connect to your IDE, so Claude can't see what you selected. This mod connects for it:

- **Context**: the mod adds the selected lines to your next prompt, with the file path and line numbers, in the same words the CLI uses. Claude reads up to 2000 characters of the selection, then `... (truncated)`, as in the CLI; you don't see that text. With no selection, the mod adds the open file's path and, as the CLI does, the `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md` files in the folders between the session's folder and that file, each once until a compaction or `/clear`. A selection in a file your permission rules keep Claude from reading goes nowhere, as in the CLI. Under a prompt that took a selection, the mod draws a line, as the CLI does: `⎿ ⧉ Selected 12 lines from src/server.ts in WebStorm`.
- **Once per change**: as in the CLI, a selection goes with one prompt. The prompts after it get nothing until the IDE reports a new selection, even of the same lines, or a cursor move. A skill or prompt command takes the selection like a prompt. A command that only prints its output, such as `/cost`, uses it up without sending it. A prompt from another plugin or session leaves it for your next prompt.
- **Band**: a line above the prompt names what your next prompt gets: `⧉ 12 lines selected · server.ts`, the CLI's chip with the file's name after it, or `⧉ In server.ts` when only the cursor is in a file. Its **×** drops it, as Backspace in an empty prompt does in the CLI. With nothing to send, the band stays empty. When the IDE closes, a line by the prompt says `WebStorm disconnected`, with your IDE's name, as in the CLI.
- **Send to Claude**: the IDE plugin's shortcut for sending a selection to Claude writes `@src/server.ts#L10-20 ` into the desktop app's prompt box, at the cursor, as it does in the CLI: `#L10` for one line, and the file alone without lines. When the cursor follows a word, a space goes first.

Select code in the IDE, then send your prompt in the desktop app.

## Requirements

- The Claude Code plugin in your JetBrains IDE (WebStorm, IntelliJ IDEA, PyCharm and the others), with the session's folder open in the IDE. A session in a subfolder of an open project counts.
- Node.js 22 or newer on your `PATH`.

The mod runs only in the desktop app. In a terminal or VS Code session, Claude Code's own IDE connection does this already. An IDE plugin old enough to write a lock file without `"transport": "ws"` speaks the old SSE transport, which the mod doesn't; update the plugin.

## Settings

The mod reads the environment variables the CLI reads for its IDE connection:

| Variable | Effect |
| --- | --- |
| `CLAUDE_CODE_AUTO_CONNECT_IDE` | `0`, `false`, `no` or `off` turns the mod off. |
| `CLAUDE_CODE_DISABLE_ATTACHMENTS`, `CLAUDE_CODE_SIMPLE` | `1`, `true`, `yes` or `on` keeps the selection and the open file out of your prompts. |
| `CLAUDE_CODE_IDE_HOST_OVERRIDE` | The host to reach the IDE at, in place of `127.0.0.1`. |
| `CLAUDE_CODE_IDE_SKIP_VALID_CHECK` | `1`, `true`, `yes` or `on` connects to an IDE even when no project of it holds the session's folder. |
| `MCP_TIMEOUT` | How long to wait for the IDE to answer `initialize`, in milliseconds; 30000 when unset. |

## Install

At the prompt of a terminal session:

```text
/plugin install ide-selection --marketplace mahelbir/me-agents
```

Answer `y` to add the marketplace, then pick a scope. In the desktop app, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `mahelbir/me-agents`, then **Add plugin**.

## How it works

The IDE plugin runs a WebSocket server on `127.0.0.1`. It writes the server's port and a token to a lock file in `~/.claude/ide/`, or in `ide/` under `CLAUDE_CONFIG_DIR` when that's set. The IDE sends the selection only when it changes, so the connection has to stay open. The mod starts a small Node.js process, `bridge/ide-selection-bridge.mjs`, that:

1. finds the lock file of the IDE window whose project holds the session's folder, with accented folder names compared in one Unicode form (NFC), as the CLI does; where several windows hold it, the one with the deepest project wins, then the newest lock file,
2. connects with the token, when the lock file has one, and introduces itself as Claude Code with the session's version, as the CLI does (`initialize`, then `ide_connected`),
3. answers the IDE's pings and its `roots/list` request with the session's folder, and listens for `selection_changed` and `at_mentioned`, skipping a `selection_changed` without a selection, as the CLI does,
4. writes each one to the mod, the last of the selection changes that come within 100 milliseconds of each other, its text cut one character past the 2000 Claude reads, and connects again 3 seconds after the IDE closes or restarts. A try that finds no IDE, an IDE that refuses `initialize` or leaves it unanswered for 30 seconds (`MCP_TIMEOUT` in milliseconds when set), or a connection that closes within 10 seconds doubles the wait before the next try, up to 30 seconds; a connection that lasted 10 seconds brings it back to 3.

The bridge stops with the session, on macOS, Linux and Windows alike, within 30 seconds when the app crashes or is force-quit, or when the session's project root moves (`/cd`, a worktree) and a new one starts for it; a `cd` Claude runs in its shell leaves the bridge alone. It also stops once the desktop app has been away from the session for 10 minutes, and starts again when the app comes back, without the selections made in between. The mod writes the session's memory only when what your next prompt gets changes, so a cursor moving inside one file redraws nothing. Where the CLI gives up after five tries, the bridge keeps trying, so a restarted IDE comes back by itself, within 30 seconds at most; while no IDE is open, it wakes at most twice a minute; a lost connection drops a selection not sent yet, as in the CLI.

These rules come from watching the CLI with a stand-in IDE: the frames each side sends, the CLI's screen, and the session transcripts it writes.

## Privacy

No data leaves this machine. The bridge reads the IDE lock files and connects to the IDE on `127.0.0.1` only. The selection stays in the session's memory, and goes to Claude only as context of the prompts you send. Besides the lock files, the mod reads only the instruction files above a file open in the IDE, as the session's permission rules allow, and keeps nothing between sessions: the `⧉ Selected` lines live in the session's memory, without the code, one per prompt, so a new line redraws only its own prompt. A resumed session starts without them.

**What its hooks do.** `session.start`, `session.attach` and `classic.CwdChanged` start the bridge, or move it to the session's new project root, and `session.detach` stops it once the desktop app has been away for 10 minutes; `prompt.submit` adds a selection not sent yet as context to a prompt you typed, after asking the session's permission rules whether Claude may read its file, adds the instruction files above an open file, and passes every prompt on with its text unchanged; `classic.InstructionsLoaded` notes the instruction files the session already holds, and `classic.PostCompact` and a `/clear`'s `classic.SessionStart` forget them; `session.append` notes which stored prompt took the selection; `command.run` drops a selection not sent yet after a command you typed printed its output; `ui.render` draws the band above the prompt in the desktop app, with its **×**, and the `⧉ Selected` line under the prompt that took the selection, leaving the prompt itself as it is. A toast on the bar by the prompt says when the IDE disconnects. The mod reads and writes the prompt box only when the IDE sends a mention: it reads the character before the cursor to place a space, then writes the mention. It sends no message itself.