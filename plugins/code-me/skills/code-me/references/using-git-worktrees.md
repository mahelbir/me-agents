# using-git-worktrees

## Overview

Ensure work happens in an isolated workspace. Prefer your platform's native worktree tools. Fall back to manual git worktrees only when no native tool is available.

**Core principle:** Detect existing isolation first. Then use native tools. Then fall back to git. Never fight the harness.

## Step 0: Detect Existing Isolation

**Before creating anything, check if you are already in an isolated workspace.**

```bash
GIT_DIR=$(cd "$(git rev-parse --git-dir)" 2>/dev/null && pwd -P)
GIT_COMMON=$(cd "$(git rev-parse --git-common-dir)" 2>/dev/null && pwd -P)
BRANCH=$(git branch --show-current)
```

**Submodule guard:** `GIT_DIR != GIT_COMMON` is also true inside git submodules. Before concluding "already in a worktree," verify you are not in a submodule:

```bash
# If this returns a path, you're in a submodule, not a worktree — treat as normal repo
git rev-parse --show-superproject-working-tree 2>/dev/null
```

**If `GIT_DIR != GIT_COMMON` (and not a submodule):** You are already in a linked worktree. Skip to Step 2 (Copy What Git Does Not Track). Do NOT create another worktree.

Report with branch state:
- On a branch: "Already in isolated workspace at `<path>` on branch `<name>`."
- Detached HEAD: "Already in isolated workspace at `<path>` (detached HEAD, externally managed). Branch creation needed at finish time."

**If `GIT_DIR == GIT_COMMON` (or in a submodule):** You are in a normal repo checkout.

code-me's Large size is the consent: create the worktree without asking. Honor any declared worktree preference in your instructions.

## Step 1: Create Isolated Workspace

**You have two mechanisms. Try them in this order.**

### 1a. Native Worktree Tools (preferred)

Do you already have a way to create a worktree in this session? It might be a tool with a name like `EnterWorktree` or `WorktreeCreate`, or a `/worktree` command. If you do, use it and skip to Step 2. Each harness keeps its worktrees in its own place (Claude Code in `.claude/worktrees/`, Gemini CLI in `.gemini/worktrees/`, others under their home folder); let the tool choose it. A `--worktree` launch flag only counts when the session was started with it.

Native tools handle directory placement, branch creation, and cleanup automatically. Using `git worktree add` when you have a native tool creates phantom state your harness can't see or manage.

Only proceed to Step 1b if you have no native worktree tool available.

### 1b. Git Worktree Fallback

**Only use this if Step 1a does not apply** — you have no native worktree tool available. Create a worktree manually using git.

#### Directory Selection

Follow this priority order. Explicit user preference always beats observed filesystem state.

1. **Check your instructions for a declared worktree directory preference.** If the user has already specified one, use it without asking.

2. **Otherwise, use the neutral layout:** `.worktrees/<name>/` at the repository root on a new branch `worktree-<name>`. It stays inside the workspace, so harnesses that sandbox writes to the working directory can still use it.

#### Safety Verification (project-local directories only)

**MUST verify directory is ignored before creating worktree:**

```bash
git check-ignore -q .worktrees/
```

**If NOT ignored:** Add `.worktrees/` to .gitignore, commit only `.gitignore` by name, then proceed.

**Why critical:** Prevents accidentally committing worktree contents to repository.

#### Create the Worktree

```bash
path=".worktrees/$NAME"

git worktree add "$path" -b "worktree-$NAME"
cd "$path"
```

**Sandbox fallback:** If `git worktree add` fails with a permission error (sandbox denial), tell the user the sandbox blocked worktree creation and you're working in the current directory instead. Then run setup and baseline tests in place.

## Step 2: Copy What Git Does Not Track

A worktree is a fresh checkout: files git does not track stay behind in the main checkout. Copy into the worktree every one the work or its agents need, and never commit them.

List every candidate with `git ls-files --others --exclude-standard` (untracked) and `git ls-files --others --ignored --exclude-standard --directory` (ignored), and judge each one on its own. The kinds below are examples, never the whole list:

- the gitignored files the project's `.worktreeinclude` lists (`.gitignore` syntax), when no native tool already copied them;
- settings and secrets, such as `.env`, `.env.*`, `.mcp.json` and other local config files;
- agent documents and skills, such as the `.local` instruction files (`AGENTS.local.md`, `CLAUDE.local.md`, in any letter case) and untracked files under `.agents/` and `.claude/`;
- anything else the code, its tests or its tools read at run time, such as local fixtures, sample data or development certificates.

Skip only what Step 3 recreates (dependency, build and cache folders) and the worktree folders themselves (`.worktrees/` and the harness's own, such as `.claude/worktrees/`). When you cannot tell whether the work needs a file, copy it.

## Step 3: Project Setup

Use the setup commands the project's instruction files name. Without them, auto-detect and run appropriate setup:

```bash
# Node.js
if [ -f package.json ]; then npm install; fi

# Rust
if [ -f Cargo.toml ]; then cargo build; fi

# Python
if [ -f requirements.txt ]; then pip install -r requirements.txt; fi
if [ -f pyproject.toml ]; then poetry install; fi

# Go
if [ -f go.mod ]; then go mod download; fi
```

## Step 4: Verify Clean Baseline

Run tests to ensure workspace starts clean:

```bash
npm test / cargo test / pytest / go test ./...
```

**If tests fail:** Record each failing test by name in the ledger as red before this job, and proceed. Do not fix them in this job: code-me's final report names them as work for a separate session.

**If tests pass:** Report ready.

### Report

```
Worktree ready at <full-path>
Tests passing (<N> tests, 0 failures)
Ready to implement <feature-name>
```

## Quick Reference

| Situation | Action |
|-----------|--------|
| Already in linked worktree | Skip creation (Step 0) |
| In a submodule | Treat as normal repo (Step 0 guard) |
| Native worktree tool available | Use it (Step 1a) |
| No native tool | Git worktree fallback (Step 1b) |
| No declared directory | `.worktrees/<name>/` on branch `worktree-<name>` |
| Directory not ignored | Add to .gitignore + commit `.gitignore` alone |
| Files git does not track that the work needs | Copy into the worktree (Step 2), never commit |
| Permission error on create | Sandbox fallback, work in place |
| Tests fail during baseline | Record as red before this job, proceed |
| No package.json/Cargo.toml | Skip dependency install |

## Common Rationalizations

| Excuse | Reality |
|--------|---------|
| "I'm obviously not in a worktree — no need to check" | Run Step 0. Harness-created isolation and submodules both fool eyeballing; the detection commands settle it. |
| "`git worktree add` is quicker than hunting for a native tool" | A native tool (e.g. `EnterWorktree`) owns placement, branching, and cleanup. Bypassing it is the #1 mistake — it creates phantom state your harness can't see or manage. |
| "The worktree directory is surely ignored already" | Run `git check-ignore`. An unignored worktree directory commits the whole tree into the repo. |
| "Any directory name works" | Explicit instructions come first, then the native tool's own folder, then `.worktrees/`; a worktree anywhere else is one the harness and the user cannot find. |
| "The worktree has everything the main checkout has" | Files git does not track stay behind. Copy them (Step 2), or subagents run without the files they need. |
| "The examples in Step 2 cover it" | They are examples. Judge every candidate the two commands list. |
| "The workspace is fresh — baseline tests can wait" | A dirty baseline makes every later failure ambiguous. Run the tests now and record what was red before this job. |
