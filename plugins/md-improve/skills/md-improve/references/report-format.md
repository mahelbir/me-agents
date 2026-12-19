# Report Format

Use these templates verbatim in Phase 5. A fixed shape matters here because the report is the only thing the user
reads before edits start landing — if the layout changes between runs, they have to re-read it to find what moved.

Report per file so the user can see which ones are fine and which are changing. Head each section with the path the
discovery script printed; symlinks pointing at a file belong in Discovery notes, not its heading.

## Branch A — No Updates Needed Anywhere

When every file is current, output a full quality report and stop. This is the one case where detail is worth the
space: the user asked for an audit and the answer is "nothing to do", so the evidence is the deliverable.

```markdown
## AGENTS.md Quality Report

**Files found:** 2 · **Average score:** 91/100

### `AGENTS.md` — Score: 93/100 (Grade: A) · 142 lines

| Criterion            | Score | Notes                                          |
|----------------------|-------|------------------------------------------------|
| Commands/workflows   | 20/20 | Scripts findable; seed-before-e2e order noted  |
| Architecture clarity | 20/20 | Directory map current, entry points named      |
| Currency             | 18/20 | `scripts/seed.sh` reference is one commit old  |
| Actionability        | 20/20 | Commands copy-paste cleanly                    |
| Non-obvious patterns | 8/10  | Redis IPv6 quirk documented; queue ordering not|
| Conciseness          | 7/10  | Auth section restates what the code shows      |

**Checked:** stale commands, missing sections, outdated architecture, inlined content a file already holds, imported
manifests, stateful snapshots (enumerated file lists, caller counts), dangling empty section headings, redundancy
against nested files.

**Result:** current — no changes needed.

### `services/worker/AGENTS.md` — Score: 89/100 (Grade: B) · 61 lines

| Criterion            | Score | Notes                                          |
|----------------------|-------|------------------------------------------------|
| ...                  | ...   | ...                                            |

**Result:** current — no changes needed.

### Discovery notes

- `services/worker/CLAUDE.md` is a leftover symlink to `AGENTS.md`; audited once through the real file, link left as
  is.
```

## Branch B — Updates Needed

Keep it brief. The user is about to see each edit in the IDE prompt anyway, so the report's job is to explain the
plan, not to reproduce it.

```markdown
## AGENTS.md Quality Report

**Files found:** 2 · **Average score:** 74/100 · **Updating:** 1

### `AGENTS.md` — Score: 68/100 (Grade: C) · 187 → 175 lines

- `-` **Header** — legacy `CLAUDE.md is a symlink` marker on line 1 (-1)
- `+` **Commands** — `pnpm test:e2e` was added this session and needs `pnpm db:seed` first; nothing says so (+2)
- `~` **Architecture** — `src/workers/` was renamed to `src/jobs/`; the map still names the old path (±0)
- `-` **Dependencies** — package list inlined; the manifest already holds it (-13)

### `services/worker/AGENTS.md` — Score: 80/100 (Grade: B) · 61 lines — no changes

### Discovery notes

- `services/worker/` holds both an `AGENTS.md` and a separate `CLAUDE.md`. Both audited, left as is — merging them is
  the user's call.
- `docs/AGENTS.MD` is misnamed (canonical `AGENTS.md`); audited as is — Linux won't load it under this name.
- `node_modules/` — 14 files skipped (git-ignored directory).
```

Then proceed directly to Phase 6. Do not ask for confirmation — the Edit tool already prompts in the IDE, so the
user approves or rejects each change there. Asking twice is redundant.

## Reporting Length

Every per-file heading carries `<lines> lines`, and when the plan changes the count, `<before> → <after> lines`. Each
Branch B change line ends with its line delta. The count is information only: state it in the heading and add no
budget, overage, or trim-candidate line (see **Only defects drive removals** in `SKILL.md`).

## Change Markers

Use these in Branch B so the shape of each change is readable at a glance:

- `+` — new content being added
- `~` — existing content being corrected
- `-` — content being removed or replaced by a pointer

Each line names the section, states what changes, and gives the reason. The reason is the part the user actually
evaluates — "nothing says to seed first" tells them whether the edit is warranted; "add commands" doesn't.

## Reporting Anomalies

Anything the discovery step surfaced but didn't act on goes under **Discovery notes**, not into the per-file
sections:

- Broken symlinks — report the path and that it was skipped
- Leftover CLAUDE.md symlinks, or a directory covered by more than one shared file — report and leave alone
- `NAME CASE` files — report the canonical name and that a case-sensitive filesystem won't load the file; the rename is
  the user's call
- `SKIPPED` directories — one line each with the file count and reason; the user can ask for any of them to be audited
- A subtree that looks like it would benefit from its own AGENTS.md — say so and let the user decide; don't create it
