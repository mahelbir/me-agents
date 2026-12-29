# The user's global agent instructions

One shared prompt in CC Switch is written at the start of a file per app:

| App         | File                           |
|-------------|--------------------------------|
| Claude Code | `~/.claude/CLAUDE.md`          |
| Codex       | `~/.codex/AGENTS.md`           |
| Antigravity | `~/.gemini/config/AGENTS.md`   |
| OpenCode    | `~/.config/opencode/AGENTS.md` |

- **A rule that names one app's own file, command or model** goes into the `## <App> Rules` section below the markers of
- **A rule for every app** goes between the `cc-switch:shared` marker lines of one of these files only. Then ask the
  user to choose "Keep external changes" on CC Switch's Prompts page, which updates the others.
  that app's file. Each other app that has its own way gets its counterpart there.
- Keep the marker lines as they are: CC Switch stops writing to a file whose markers are damaged.
