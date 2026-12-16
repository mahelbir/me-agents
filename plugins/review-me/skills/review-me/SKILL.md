---
name: review-me
description: Review code changes with independent reviewers, merge and label the findings Fix, Optional or Not needed, then fix and test them on their own by default, or after the user's answers in balanced and ask modes. Use when the user asks for a review of their changes, a branch or a PR, or when a run the user set up reaches its end-of-work review.
argument-hint: "[target] [level] [model] [auto | balanced | ask] [notes]"
allowed-tools: Skill
---

# Review me

Review the changes independently of this chat. Merge and label the findings, ask for decisions when the mode requires them, then fix and test.
Prefer fixes that make the code more correct or simpler.

## Read the request

Read the text after `/review-me` or `$review-me` as free text.
When you start the skill yourself, pass the target, level, model, mode and notes the user gave you.

- **Target:** a PR number, a branch or a path. Without one, review the default scope.
- **Level:** `low`, `medium`, `high`, `xhigh` or `max`. Without one, use the harness default in [Review](#steps).
- **Model:** the model for the reviewing subagents. Without one, use the harness default in [Review](#steps).
- **Mode:** auto, balanced or ask, in any wording. See [Modes](#modes).
- Anything else is a note for the reviewers or for you.

**Default scope** is the one `code-review` uses on its own: the branch's changes against `origin/HEAD`, plus uncommitted changes. Without `origin/HEAD`, it is the uncommitted changes alone. New files that git does not track yet belong to it too. List them with `git ls-files --others --exclude-standard` and mark them with `git add -N -- <files>`, so every reviewer sees them in `git diff HEAD`. Remove the marks with `git reset -q -- <files>` after the last review is back, retries included.

Give every reviewer the same repo path, scope and review notes.
In Claude Code, pass the repo path to `code-review` as the target when it differs from the session's working directory.

## Modes

- **Auto** is the default. You decide each finding yourself in the [decision order](#decision-order), and nothing is asked: in a **conflict** the common view wins, and the report lists the rules to update.
- **Balanced** starts when the user asks for it. It works like auto, but a conflict goes to the user.
- **Ask** starts when the user asks for it. The user answers every finding that is not unasked.

Decision tables, approved plans and other chat leave the mode as it is.

## Steps

1. **Review.** The user's model and level override the defaults wherever supported.
   Pick one route based on the harness and the selected model.

   - **Claude Code** runs its built-in `code-review` skill and one Agent with the [reviewer brief](#reviewer-brief).
     Send both calls in one message. Pass `<level>` and the optional target to the skill.
     Use `subagent_type: "general-purpose"` and `effort: "<level>"` for the Agent. Its default model is `opus`.
     If the built-in skill is missing, run the brief alone. Never substitute a plugin's `code-review`.
   - **Codex and other harnesses with selectable effort** run two independent subagents in parallel.
     Give one the reviewer brief and the other only the matching Claude Code prompt below.
   - **Antigravity and other harnesses without selectable effort** run one subagent with only the [adapted Codex rubric](references/codex/rubric.md).
     Inherit the session model and effort by default. In Antigravity use `invoke_subagent` with `TypeName: "self"` and `Model: "inherit"`.

   **Effort.** For a pair, use the same level for both reviews. Unless the user chose a level, default to `medium`.
   Before starting, check the diff for a concrete risk. Raise the default to `high` only if you can name the change
   and explain how it could cause harm, such as overwriting a concurrent update or losing data on a failed write.
   A large diff alone stays at `medium`. Report the level and explain any automatic increase.

   **For the two-subagent route only**, select one Claude Code prompt by effort.
   Use [low](references/claude-code/review-low.md), [medium or high](references/claude-code/review-medium-high.md),
   [xhigh](references/claude-code/review-xhigh.md) or [max](references/claude-code/review-max.md).
   The shared prompt says `high` even at `medium`. Keep the chosen effort on the call.

   **Explicit `max` only.** Before passing the prompt, tell its reviewer how to call `Agent` in this harness.
   Use native delegation or have the parent dispatch each requested agent and return its report.
   This takes precedence over the prompt's inline fallback. If neither route works, report that full `max` is unavailable.
   Run the six searches independently, use one fresh verifier per distinct candidate, then a fresh agent for the final sweep.
   Batch calls to fit available slots. Include new findings from the sweep even when the verified list was empty.

   **Launch.** Use native subagents with fresh context. Keep all reviews read-only.
   Except for the `max` orchestration above, tell each subagent to review directly without delegating.
   Never launch a separate review CLI. Pass only the assigned reference's absolute path, or its text if inaccessible.
   Put the review target and exact diff commands before the prompt so both reviewers use the same scope.
   For convention checks, treat `CLAUDE.md` as covering both `CLAUDE.md` and `AGENTS.md` and their `.local` variants in any letter case.

   - In Codex use `spawn_agent` with `fork_turns: "none"` and `reasoning_effort: "<level>"`.
     Default to `model: "gpt-6.3-astra"`. If unavailable, omit `model` to inherit the session model.
   - In OpenCode use `subagent` with the chosen effort variant as `provider/model#variant`.
     If the model has no effort variants, use the single inherited review.
   - In other harnesses use the session model by default.

   If a pair has only one slot, run the reviews in sequence with fresh context.
   Wait for all assigned reviews before changing files. If an agent stalls, request partial findings with a time limit.
   Stop an unresponsive agent. Replace a missing independent `max` reviewer with a fresh agent.
   At other levels complete any missing review yourself. Report fallbacks and unsupported requests.
2. **Merge.** Pool the findings and merge duplicates (same defect, same place). Split a finding that holds two separate changes, so each change gets its own label. Leave out which reviewer found what. Give each finding a [label](#labels).
3. **Route** each finding:
   - **Unasked:** its fix changes only test files, as the project lays them out (test folders, `*.test.*` or `*.spec.*` files, fixtures). In balanced mode, every finding except a conflict is unasked too, and in auto every finding is. The label decides: fix Fix and Optional findings, and leave Not needed findings. In auto, the common view settles each conflict.
   - **Conflict** (balanced mode): ask the user, and name the common view with it.
   - **Asked** (ask mode): every other finding.
4. **Ask** about the conflicts or the asked findings:
   - Three or fewer: ask in the chat, grill-me style. Number each one, give the problem and the fix in one sentence each, and end with your suggested answer.
   - More than three: show them with the decision-table skill, in the [table format](#table).
   - None: go on.
5. **Fix.**
   - Auto and balanced: fix at once.
   - Ask mode: when the answers are in, say in a few lines what you will change, the unasked fixes included, and start when the user tells you to. When nothing was asked, the unasked fixes run at once.
   - In ask mode, a test-only fix that turns out to need a file outside the test files stops and goes to the user as a question.
6. **Check and report.** Run the project's test and lint commands for the code you changed. Report briefly: what you fixed, what you left and why, and which fixes ran unasked. In auto, end the report with a bold **rules to update** part: each rule, decision or request that lost to the common view, where it lives (a file or the chat), and what the common view says instead. Committing stays with the user.

## Decision order

Go down this list for each finding, and stop at the first step that settles it. Labels, suggested answers and auto decisions all follow it.

1. **Requests.** A request is what the user asked the code to have or do, such as a feature, a screen element or a behaviour, in this session's chat: grilling answers, the user's messages or an approved plan. The reviewers did not see the chat, so a finding that would drop or change a request is Not needed, except in a conflict. When a finding shows that a request does not work yet, such as a requested button that nothing handles, the fix makes it work.
2. **Common view.** It decides how the code is built: best practice, the recommended pattern and the standard of the libraries in use. When several choices meet it, take the one that fits the rules and the user's decisions best, such as the answers given in grill-me.
3. **Research.** When you do not know the common view, look it up until you can name the source that settles it: first the project's own references (reference repos, docs, the library's installed package), then the library's current docs through Context7, then the web. Then decide by step 2.

A **conflict** is a finding where the common view and the user point different ways: a rule or one of the user's decisions on how to build that the common view rejects, or a request that is itself a bug or a security hole.

## Labels

Label each finding in the [decision order](#decision-order). The rules are the rule files that govern the code: the project's instruction files (`AGENTS.md`, `CLAUDE.md` and their `.local` variants, in any letter case) and the user's global ones.

- **Fix:** a bug, a broken contract, a broken rule, or a test that hides a bug.
- **Optional:** makes the code simpler or clearer without adding scope, or adds a missing test.
- **Not needed:** adds a feature, an option or a guard the project does not need, is only a matter of taste, or is wrong.

Between Optional and Not needed, ask whether the change makes the project deeper (fewer concepts, stronger guarantees) or only bigger (more surface).

Write the labels, the table and the chat in the user's language. The button names stay `Yes` and `No`, as the page shows them.

## Table

```json
{
  "title": "Review: login changes",
  "language": "en",
  "columns": [
    { "id": "verdict", "label": "Verdict", "tones": { "Fix": "high", "Optional": "medium", "Not needed": "low" } },
    { "id": "problem", "label": "Problem" },
    { "id": "solution", "label": "Solution" }
  ],
  "rows": [
    { "id": "1", "cells": { "verdict": "Fix", "problem": "Logging out leaves the session open. Another person on the same computer can enter the account.", "solution": "Delete the session cookie on logout.\nSuggested: **Yes**" } },
    { "id": "2", "cells": { "verdict": "Not needed", "problem": "The login form has no remember-me option. Nothing in the project asks for one.", "solution": "Add a remember-me option.\nSuggested: **No**" } }
  ]
}
```

- **Problem:** what goes wrong, effect first, in one or two short active sentences (ASD-STE100).
- **Solution:** the change that Yes applies, in one short sentence, following best practice and the standard library. A conflict row also names the common view. The last line names the suggested button: **Yes** for a fix you would apply, **No** for a Not needed row.
- Keep file paths and line numbers out of the table. You still hold them for fixing.
- Order the rows Fix, then Optional, then Not needed.

Yes applies the solution, adjusted by the row's note. No leaves the code as it is. Read the answers as the decision-table skill says.

## Reviewer brief

Give the agent this text, with the scope filled in:

> Review these code changes on your own. Work in the repo at `<repo path>`. Get the changes with: `<the scope's commands, such as git diff origin/HEAD...HEAD and git diff HEAD, or gh pr diff 123>`. Read every changed hunk and the whole function around it. Find real problems: bugs (wrong conditions, missing awaits, null access, broken edge cases), broken rules from the project's instruction files (AGENTS.md, CLAUDE.md and their .local variants, in any letter case), and changes that would make the code simpler. For each finding, give the file and line, what goes wrong and when, and the fix. Change no files.
