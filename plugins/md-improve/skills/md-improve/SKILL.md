---
name: md-improve
description: 'Audit and improve the agent instruction files that already exist in a project — AGENTS.md, CLAUDE.md, AGENTS.local.md, CLAUDE.local.md in any directory (.claude/ and .agents/ included) and any letter case. Scores each file against a quality rubric, cross-checks its documented commands and architecture notes against the real codebase, folds in what changed during the session, and applies targeted edits. Use this skill whenever the user wants project instructions updated, refreshed, reviewed, audited, cleaned up, or checked for drift — including phrasings like "update AGENTS.md", "is CLAUDE.md still accurate", "the agent docs are stale", "document this new pattern for future sessions", or "write down what we just built so Claude remembers it" — even when they never name the file. Also use after a session that added a new layer, command, integration, or convention and the user asks to record it. Not for authoring an AGENTS.md from scratch where none exists, and not for README or general documentation edits.'
allowed-tools: Bash, Read, Write, Edit, Glob, Grep, AskUserQuestion, Skill
---

# Update & Improve AGENTS.md

Audit the quality of every AGENTS.md in the project — the root file and any nested ones inside subdirectories —
analyze changes made during the current session, and apply targeted improvements. Combines session-aware updates with
structured quality assessment.

Wherever this skill says AGENTS.md, it means every instruction file the discovery script finds: `AGENTS.md`,
`CLAUDE.md`, `AGENTS.local.md`, and `CLAUDE.local.md`, in any directory and under any letter case. CLAUDE.md is the
Claude Code name for an AGENTS.md. A `.local.md` file is its owner's personal, uncommitted layer on top of the shared
file covering the same directory.

## Ground Rules

**Read [references/agents-md.md](references/agents-md.md) before drafting any edit.** It is the authority on what
belongs in an AGENTS.md — the core principle, rule-not-rationale, logic-and-signposts, statelessness, the `@` mechanic,
the ~200-line target, root-vs-nested, and what never goes in. Those rules are not repeated here; this skill wraps an
audit workflow around them. Worked examples and the operational detail are in
[references/update-guidelines.md](references/update-guidelines.md).

These rules belong to the audit itself, not to the guide:

- **Significant changes only.** New patterns, layers, commands, or integrations warrant an update. Bug fixes, renames,
  and another endpoint following an existing convention do not. When unsure, don't update.
- **Don't create new AGENTS.md files.** Update the ones that exist; if a subtree looks like it needs its own, say so
  in the report and let the user decide.
- **Only defects drive removals.** Every proposed removal names its defect — stale, inlined, restated, redundant, or
  rationale prose. Valid content stays at any file length: the guide's ~200-line target shapes how new lines are
  written, not what the audit proposes. The line count is a plain number in the report and never the reason for a
  suggestion; the user keeps long files on purpose and rejects length-only trims.

## Workflow

### Phase 1: Discovery

Run the bundled script from the **project root** to find every AGENTS.md and resolve the path each one is edited
through. Do NOT `cd` into the skill directory — the files to inspect live in the project, not in the skill dir. Invoke
the script by its absolute path while staying in the project root:

```
node "<this-skill-base-dir>/scripts/discover.mjs"
```

Substitute `<this-skill-base-dir>` with this skill's base directory (given to you when the skill loads). With no
arguments the script matches the four names case-insensitively in every directory, dot-directories included, and lets
git decide what is foreign. A file git ignores by its own name (a `CLAUDE.local.md`) is audited, and so is everything
under an ignored `.claude/` or `.agents/`, skills aside. A file inside any other git-ignored directory is skipped, as
are nested repositories, worktrees, well-known dependency directories (`node_modules`, `vendor`, …) and skill
directories (any below the project root that holds a `SKILL.md`) even when committed: an `AGENTS.md` in a skill is that
skill's own document. Outside a git repository every skip but the git-ignored one applies, without a `SKIPPED:` entry.
Explicit paths bypass every skip: pass them to audit a skipped file or to narrow the run.

The script is read-only. It prints one entry per real file, headed by its project-relative path, so a file reachable
under two names is audited once:

- `EDIT TARGET:` → the absolute path to read and edit in every later phase.
- `SYMLINKS:` → discovered paths that are symlinks to this file, typically a leftover CLAUDE.md pointing at an
  AGENTS.md. Writing through a symlink can fail with a symlink-refused error, which is why every edit goes to the edit
  target.
- `LEGACY MARKER: line 1` → the file opens with the `<!-- CLAUDE.md is a symlink. … -->` comment an older version of
  this skill wrote. It is stale: list its removal as a `-` change in Phase 5 and delete the line in Phase 6.
- `NAME CASE:` → the file name differs from its canonical spelling (`AGENTS.MD`, `claude.md`). Audit it like any other
  file; a case-sensitive filesystem such as Linux won't load it under that name.
- `BROKEN SYMLINK` → the link points at a missing file. Report it and skip that entry; don't try to repair it.
- `SKIPPED:` → a directory whose instruction files were left out, with their count and the reason. Audit them only
  when the user asks, by passing their paths explicitly.
- `NO INSTRUCTION FILE FOUND` → inform the user and stop.

Leftover CLAUDE.md symlinks, `NAME CASE` files, `SKIPPED` directories, and a directory covered by more than one shared
file (an `AGENTS.md` beside a separate `CLAUDE.md`, or a root `CLAUDE.md` beside `.claude/CLAUDE.md`) go under
Discovery notes in the Phase 5 report and stay as they are; renaming, merging, or restructuring how a project stores
its docs is the user's call, not a side effect of an update.

### Phase 2: Quality Assessment

Read every discovered file at its edit target and score each one separately against the rubric in
[references/quality-criteria.md](references/quality-criteria.md). That file holds the point allocation, the grade
scale, how nested and `.local.md` files are scored against their own scope, and the red flags worth checking
explicitly.

Cross-reference each file against the actual codebase rather than taking it at its word — a documented command that no
longer exists is the single most common defect.

### Phase 3: Check Memory

Check the auto-memory directory for feedback or user preferences related to AGENTS.md (language, formatting, content
preferences). Read the `MEMORY.md` index and scan for relevant memories, then apply anything applicable when drafting.

### Phase 4: Analyze Session Context

Review what changed in the conversation and in git:

1. **Git diff analysis** — run `git diff HEAD` and `git log --oneline -10`. This gives an objective view of what
   actually changed, beyond what was discussed.
2. **Conversation context** — which files were modified or discussed this session?
3. **Classification** — is this a structural change, or routine work within existing patterns?
4. **Routing** — decide which file owns each significant change: the nearest ancestor AGENTS.md covering the changed
   path. See the routing rules in [references/update-guidelines.md](references/update-guidelines.md).

Focus on files that *define* patterns (core modules, base classes, middleware, config) rather than files that *follow*
them (individual route handlers, individual models).

Every discovered file is in scope for this pass, not just the ones the session touched. Session changes drive *new*
content; the quality assessment can justify fixing a stale command or a drifted architecture note in a file nobody
touched this session.

**A narrow request does not narrow the audit.** "I added X, update the docs" names the new content; it does not scope
the pass down to that one addition. Phase 2 already scored the whole file — carry every defect it found into Phase 5,
whether or not this session caused it. A defect you decide not to fix still goes in the report, never silently past:
the most common miss is an inlined list (env vars, scripts, routes) that stays inlined because the session's change was
somewhere else.

### Phase 5: Report and Decision

Report per file, using the templates in [references/report-format.md](references/report-format.md) — one branch for
"everything is current" and one for "here's what changes". A fixed shape matters because this report is the only thing
the user reads before edits start landing.

Report each file's current line count and, when it changes, the projected count after the edits. The count is
information only — see **Only defects drive removals** above.

If no update is needed anywhere, output the full quality report and stop. Otherwise output the brief per-file change
list and proceed directly to Phase 6.

### Phase 6: Apply Updates

Apply edits to the `EDIT TARGET:` path from Phase 1, never through a symlink.

Before the first edit, read the Wording a Line section of
[references/update-guidelines.md](references/update-guidelines.md).

Each file keeps its own conventions; don't homogenize them across the tree. Preserve section order, heading hierarchy,
formatting style, and content density, and use targeted Edit calls rather than rewriting the file. The full
preservation rules are in [references/update-guidelines.md](references/update-guidelines.md).
