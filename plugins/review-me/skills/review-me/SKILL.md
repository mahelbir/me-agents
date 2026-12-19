---
name: review-me
description: Review code changes with an independent reviewer, verify and label the findings Fix, Optional or Not needed, then fix and test them on their own by default, or after the user's answers in balanced and ask modes. Use when the user asks for a review of their changes, a branch or a PR, or when a run the user set up reaches its end-of-work review.
argument-hint: "[target] [standard | deep] [model] [effort] [auto | balanced | ask] [notes]"
allowed-tools: Skill
---

# Review me

Review the changes independently of this chat. Verify and label the findings, ask for decisions when the mode requires them, then fix and test.
Prefer fixes that make the code more correct or simpler.

## Read the request

Read the text after `/review-me` or `$review-me` as free text.
When you start the skill yourself, pass the target, depth, model, effort, mode and notes the user gave you.

- **Target:** a PR number, a branch or a path. Without one, review the default scope.
- **Depth:** `standard` or `deep`, in any wording. Without one, choose it as [Review](#steps) says.
- **Model:** the reviewer's model. Without one, use the default in [Review](#steps).
- **Effort:** the reviewer's effort, in the model's own word, such as `high`. Without one, the depth sets it.
- **Mode:** auto, balanced or ask, in any wording. See [Modes](#modes).
- Anything else is a note for the reviewer or for you.

**Default scope** is the branch's changes against `origin/HEAD`, plus uncommitted changes. Without `origin/HEAD`, it is the uncommitted changes alone. New files that git does not track yet belong to it too. List them with `git ls-files --others --exclude-standard` and mark them with `git add -N -- <files>`, so the reviewer sees them in `git diff HEAD`. Remove the marks with `git reset -q -- <files>` after the review is back, retries included.

## Modes

- **Auto** is the default. You decide each finding yourself in the [decision order](#decision-order), and nothing is asked: in a **conflict** the common view wins, and the report lists the rules to update.
- **Balanced** starts when the user asks for it. It works like auto, but a conflict goes to the user.
- **Ask** starts when the user asks for it. The user answers each conflict and each Fix finding on its own, and all Optional findings in one question.

Decision tables, approved plans and other chat leave the mode as it is.

## Steps

1. **Review.** Start one reviewer: a subagent of the harness with fresh context that reviews read-only and directly, without delegating.
   Never launch a separate review CLI. Give the reviewer the repo path, the scope's exact diff commands
   (such as `git diff origin/HEAD...HEAD` and `git diff HEAD`, or `gh pr diff 123`), the depth and the review notes.
   Then give it the absolute path of the [reviewer prompt](references/reviewer-prompt.md), or its text if inaccessible.

   **Depth.** Default to `standard`. Before starting, check the diff for a concrete risk.
   Choose `deep` only if you can name the change and explain how it could cause harm,
   such as overwriting a concurrent update or losing data on a failed write.
   A large diff alone stays `standard`. A depth in the request overrides yours.

   **Model.** Use the model the user named. Without one, the maker of the session's model decides:
   the latest Opus for Anthropic, the latest Astra for OpenAI, the latest Neon for Google.
   Take the newest model of that name the harness offers. For any other maker it is the session's own model.

   **Effort.** Use the effort the user named. Without one, use `medium` for `standard` and `high` for `deep`,
   or the nearest level the model has. On any other maker's model it is the session's own effort.

   If the harness cannot select the model or set the effort, the session's own stays.

   - In Claude Code use `Agent` with `subagent_type: "general-purpose"`, `model` and `effort`.
   - In Codex use `spawn_agent` with `fork_turns: "none"`, `model` and `reasoning_effort`.
   - When the session's own call cannot carry both and the harness offers another that can, use that one.
     T3 Code's `delegate_task` is one, with the model and the effort in `target` as `orchestrator_capabilities`
     lists them.
   - In Antigravity with no such call use `invoke_subagent` with `TypeName: "self"` and `Model: "inherit"`.

   Wait for the review before changing files. If the reviewer stalls, request partial findings with a time limit.
   Stop an unresponsive reviewer and complete the review yourself with the reviewer prompt.
2. **Verify and label.** Before you label a finding Fix, read the code at its place and follow its trigger. When the code shows the trigger cannot happen, the finding is wrong. Split a finding that holds two separate changes, so each change gets its own label. Give each finding a [label](#labels).
3. **Route** each finding:
   - **Unasked:** its fix changes only test files, as the project lays them out (test folders, `*.test.*` or `*.spec.*` files, fixtures). In balanced mode, every finding except a conflict is unasked too, and in auto every finding is. The label decides: fix Fix and Optional findings, and leave Not needed findings. In auto, the common view settles each conflict.
   - **Conflict** (balanced and ask modes): ask the user, and name the common view with it.
   - **Asked** (ask mode): each other Fix finding on its own, and all other Optional findings together as one question that gives their count and, in one line, what they change. Not needed findings are left and stay out of the questions.
4. **Ask** the questions. The Optional findings count as one:
   - Three or fewer: ask in the chat, grill-me style. Number each one, give the problem and the fix in one sentence each, and end with your suggested answer.
   - More than three: show them with the decision-table skill, in the [table format](#table).
   - None: go on.
5. **Fix.**
   - Auto and balanced: fix at once.
   - Ask mode: when the answers are in, say in a few lines what you will change, the unasked fixes included, and start when the user tells you to. When nothing was asked, the unasked fixes run at once.
   - In ask mode, a test-only fix that turns out to need a file outside the test files stops and goes to the user as a question.
6. **Check and report.** Run the project's test and lint commands for the code you changed. Report briefly: the depth, model and effort that ran, with the reason for a `deep` you chose or for a fallback; what you fixed, what you left and why, and which fixes ran unasked. In ask mode, give the Not needed findings as a count. In auto, end the report with a bold **rules to update** part: each rule, decision or request that lost to the common view, where it lives (a file or the chat), and what the common view says instead. Committing stays with the user.

## Decision order

Go down this list for each finding, and stop at the first step that settles it. Labels, suggested answers and auto decisions all follow it.

1. **Requests.** A request is what the user asked the code to have or do, such as a feature, a screen element or a behaviour, in this session's chat: grilling answers, the user's messages or an approved plan. The reviewer did not see the chat, so a finding that would drop or change a request is Not needed, except in a conflict. When a finding shows that a request does not work yet, such as a requested button that nothing handles, the fix makes it work.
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
    { "id": "verdict", "label": "Verdict", "tones": { "Fix": "high", "Optional": "medium" } },
    { "id": "problem", "label": "Problem" },
    { "id": "solution", "label": "Solution" }
  ],
  "rows": [
    { "id": "1", "cells": { "verdict": "Fix", "problem": "Logging out leaves the session open. Another person on the same computer can enter the account.", "solution": "Delete the session cookie on logout.\nSuggested: **Yes**" } },
    { "id": "2", "cells": { "verdict": "Optional", "problem": "3 small improvements: two simpler conditions and one missing test.", "solution": "Apply all 3.\nSuggested: **Yes**" } }
  ]
}
```

- **Problem:** what goes wrong, effect first, in one or two short active sentences (ASD-STE100).
- **Solution:** the change that Yes applies, in one short sentence, following best practice and the standard library. A conflict row also names the common view. The last line names the suggested button: **Yes** for a change you would apply, **No** for one you would leave.
- **Optional row:** one row stands for all asked Optional findings, and Yes applies them all.
- Keep file paths and line numbers out of the table. You still hold them for fixing.
- Put the Optional row last.

Yes applies the solution, adjusted by the row's note. No leaves the code as it is. Read the answers as the decision-table skill says.
