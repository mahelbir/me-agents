---
name: code-me
description: A working method that carries a software job from request to main, scaled to its size (Small, Medium, Large). Takes decisions with grill-me, writes the test before the code, settles details on its own, runs review-me at the end and merges into main. Runs only when the user types /code-me.
disable-model-invocation: true
argument-hint: "<job> [auto | balanced | ask] [model] [effort]"
allowed-tools: Skill
---

# code-me

This skill carries a software job from the request to main. The core rule: **the job's size picks the method.** A
Small job finishes in the main chat, directly. A branch, a worktree and a subagent that writes code are used only
where the job has truly grown. Research goes to a subagent at every size. Every tool has a cost: a branch needs a
merge, a subagent that writes code reads the project from scratch, a log file needs upkeep.

The text after `/code-me` can include the job description, a mode (`auto`, `balanced` or `ask`, in any wording)
and model or effort preferences. Without a mode, **auto** applies.

Resolve model and effort separately for each role (researcher, implementer, task reviewer, final reviewer).
Apply each preference only to the roles the user specifies. Keep each role's existing defaults for any setting
the user leaves open. A preference for the whole job applies across roles.

## 1. Preparation

1. Read the project's instruction files: `AGENTS.md`, `CLAUDE.md`, `AGENTS.local.md` and `CLAUDE.local.md`, in any
   letter case, both at the root and in the folders the job touches. Commands, test rules, code style and commit style
   live there. This skill carries no project-specific knowledge; on a conflict, the project's file wins.
2. Load the skills of the areas the job touches (design, prose, code style, the libraries in use).
3. Check the working tree with `git status`. Leave the user's uncommitted changes untouched.

## 2. Pick the size

Before editing, size the whole agreed job, including earlier messages and work already started.
Identify the behaviours that change, their callers and the checks each needs.
Count a change and its tests as one part. Two parts are independent if each can be implemented
and verified without waiting for the other, even after a shared prerequisite.
Check the rows from top to bottom and take the first match.

| Size | When | Isolation | Who writes the code | Decisions | Review |
| --- | --- | --- | --- | --- | --- |
| **Large** | Two or more independent implementation parts, or a long job requiring several stages | Worktree | Subagents coordinated by the main chat | grill-me | One task reviewer per task, then one final reviewer via review-me |
| **Medium** | Several dependent parts, or a shared change that needs verification across areas | One branch in the main folder | Main chat | grill-me | review-me at the end of the job |
| **Small** | A question or one contained change whose effects and checks stay in one area | Current branch | Main chat | One question, only for a truly unclear point | Tests and your own diff review |

State the size, the reason and the workflow in one line. If the scope is unclear, inspect the callers
before choosing. Reassess when the scope grows and switch workflows before the next edit.
File count, line count and the order you plan to work in do not determine size.
For example, replacing test helpers and independently changing how two apps find their workspace
is Large even if both edits are short.

- **A Small job** has no branch, worktree or log file; the main chat writes the code. A subagent opens only for
  research (section 3). Sending an agent to change a few lines makes the job longer and breaks the user's flow.
- **In a Medium job** the main chat keeps the implementation and its checks in one context.
  Subagents serve research (section 3).
- **For a Large job**, first read [references/job-large.md](references/job-large.md). The orchestration details live
  there.

## 3. Research

Hand research to a subagent at every size. Research is: reading the web or docs, learning how a platform or service
works, looking for patterns in reference projects, answering a question that spreads across many places in the code.
The pages read do not fill the main chat, and you keep working meanwhile.

- A short look whose place you know stays in the main chat: one file, one search, one command. An agent for it costs
  more than the look itself.
- Use the read-only agent (`Explore`) for a wide code search, and a general agent for the web and docs. Give
  independent questions to separate agents and start them all at once, in the background. While waiting, keep working
  on what does not depend on the result.
- Write into the brief: the question, what is already known and ruled out, where to look, the user's tool rules (site
  access order; `curl` only to try the request the feature will send), that you want a source for every claim, and
  that the agent changes no file. It writes the result to a file in the scratchpad; only a summary comes back to the
  chat.
- Verify yourself any important claim you will build on. An agent's summary is a report, not evidence.
- If the user asks, write lasting findings to a doc in the repo, following the project's layout (the
  `mattpocock-skills:research` pattern). That doc goes into the job's commit, never into a commit of its own.

## 4. Decisions (Medium and Large)

Before coding, run the `mattpocock-skills:grilling` skill and ask until the decision tree is done.

- **You find the facts; the user makes the decisions.** Learn facts such as code, docs, request shapes and platform
  behaviour: take short looks yourself, and hand research to an agent as in section 3. Ask the user only for
  decisions. If a question depends on a research result, leave it for a later round and ask the others without
  waiting.
- With three or fewer questions in a round, ask through the `AskUserQuestion` tool. With more, open a table with the
  `decision-table` skill. Word each question so that "Yes" accepts your suggestion.
- A note the user writes on a row comes before the row itself. A note may widen the scope.
- When a decision is about an outside system, try it first: see the truth with a live, read-only request rather than
  answering from a guess.
- When the user asks for a pattern or a standard and the project has reference code, look at it and suggest the
  pattern most of it shares, adapted to the project's rules.
- When the grilling is done, sum up the shared understanding in a few lines. Do not start coding before the user
  approves it.

## 5. Mode and decision order

| Mode | Who decides |
| --- | --- |
| **auto** (default) | You. On a conflict the standard wins and goes into the report. |
| **balanced** | You. Conflicts go to the user. |
| **ask** | The user: every finding and design gap is asked. |

For every open point, go down this order and stop at the first step that decides:

1. **The request.** What the user asked for in this chat: grill answers, messages, the approved plan. A request is
   never dropped because of a finding. If something requested does not work yet, it is made to work, not deleted.
2. **Common practice.** The standard, best practice and the pattern the libraries in use recommend decide how to do
   it. When several options fit the standard, pick the one that best fits the project's rules and the user's
   decisions.
3. **Research.** If you do not know the standard, research until you can show the source: first the project's
   references and the installed package, then Context7, then the web (in the user's site access order).

A **conflict** is: common practice and a project rule, or one of the user's "how to do it" decisions, point in
different directions, or a request is itself a bug or a security hole. In auto mode common practice wins and goes into
the report's **rules to update** section.

In every mode, only these go to the user:

- a new environment variable (see section 6);
- a push, PR, issue, comment or release;
- an irreversible step, a deletion or a step that affects security, except for the pre-approved cleanup in section 9;
- a plan so broken that every path is a guess.

Beyond these, the user gets at most a one-line progress note. When the report names a decision, say truly who made
it: never pass your decision off as the user's.

## 6. The user's lasting decisions

- **Package:** if it fits the order in the user's global instruction files (built-ins first, then the utility
  libraries, then the installed packages, then a popular, maintained package), add it without asking. Name it and give
  the reason in the report.
- **Environment variable:** a new key is the last resort.
  1. First check the grill answers and the project rules. If code decides its value, it is a module constant.
  2. Then check the project's settings that the admin panel can edit.
  3. If it is still needed, ask the user and keep working.
  4. If no answer comes before the job ends, add the key: optional, with a default that keeps today's behaviour,
     documented in the env template, and in a commit of its own so it is easy to revert. Mention it at the very top of
     the report.

## 7. Test

- Write the test before the code, in vertical slices: one test, the least code that passes it, then the next test.
- A TDD red run is not required. Instead, for each test, state **which code change would break this test**. If you
  cannot say, the test measures nothing.
- Tests go only through the module's public entry points and measure real behaviour. The expected value comes from a
  fixed value or from the request, never from the code.
- To pass a red test, fix the code. Change a test, an expected value or a check such as lint or type checking only if
  the request changed, and say so in the report.
- **Deeper, not bigger:** a small interface with much behaviour behind it (`mattpocock-skills:codebase-design`).
- When the job is done, run every test, lint and format command of the project. Report every red test by name,
  including the ones that were red before the job. Do not fix inside this job something that was broken before it:
  propose it as a separate session.
- To check whether a failure predates the job, try it in a temporary worktree of main and remove that worktree when
  you are done. The main folder stays on its own branch: background agents and commands read that folder.
- When the code relies on the shape of an outside page or service, make at least one live, read-only, cookie-free
  check. Fake replies written only from the docs always pass.

## 8. Review

- **Small:** the tests pass and you look at the diff yourself.
- For a **Large** job, assign one fresh **task reviewer** when a task ends. That reviewer checks all of the task's
  commits together. A follow-up review of its fixes uses the same role.
- For **Medium and Large** jobs, start `review-me` yourself once all tasks and their fix rounds finish.
  Use one **final reviewer** for the whole job. Pass the target, the user's mode and only the model and effort
  that apply to the final reviewer.
  For a Large job, also pass `deep`.
- A review request without a named stage applies to the final reviewer. For example, “run a deep review with
  Neon xhigh” selects Neon xhigh for the final reviewer alone. “Use Neon xhigh for all reviews” selects it for
  both reviewer roles. Neither request changes the researcher or implementer.
- A finding that suggests deleting a feature the user asked for because it "is unused" is **Not needed**. If the
  feature does not work, it is made to work.
- "Not needed" findings from task reviews only go into the log; the user is not told mid-job. At the end of the job
  only the review-me report goes to the user.

## 9. Commit and merge

Always ask before pushing.

**Small:** stay on the current branch. Add files one by one by name, never `git add .`.
Commit once the user approves. Go straight to the report.

**Medium and Large:** record the starting commit when you create the job branch.
Commit each coherent change as its tests pass. Keep review fixes separate until review ends.
Once review-me passes, follow [commit grouping](references/commit-grouping.md)
to squash the job into **one commit per topic** and test the grouped tip.
Merge only that tested tip into `main` yourself.

1. On `main`, use `git merge --ff-only <tested-tip>`.
2. Only if the histories diverged, start a merge on a clean `main` with
   `git merge --no-ff --no-commit <tested-tip>`. Run the full suite on the combined changes before committing the merge.
   On conflict, abort the merge and ask the user. If tests fail, abort the merge, fix the original job branch
   and repeat review, grouping and testing before retrying.

### Cleanup after merge

In every mode, the user pre-approves removing the local branches and worktrees created for this job.
Once all the work is on `main`, clean up without asking.

1. Verify each branch tip and worktree HEAD with `git merge-base --is-ancestor <tip> main`.
   Squashing can change commit IDs. For an original job or task branch, accept a tip outside `main` only if
   it still matches its recorded ID, is an ancestor of the reviewed tip, and the grouped tip is on `main`
   with the same Git tree as the reviewed tip.
2. Check each worktree with `git status --short --ignored`.
   Keep any worktree with staged or unstaged changes. Inspect untracked and ignored files, including
   directory contents. Only unchanged copies from the main folder and reproducible outputs may remain.
3. From the main checkout, remove the worktrees, then delete the branches with `git branch -d`.
   Use `git branch -D` only for an original branch that still passes the squash exception in step 1.
   Never force worktree removal or delete files to make it pass.

If you cannot verify the merge, keep everything.
If a worktree has unsaved work or removal fails, keep it and its branch.
Report what remains and why without asking for cleanup approval.

## 10. Report

At the end of the job, write a short report in the user's chat style:

- what changed and which commits are on main;
- verification: which tests passed and how many; no need to mention lint and format;
- **unverified:** every behaviour no test or check verified, and what would verify it. "I think it is right" is not a
  verification;
- **missing requests:** before writing the report, match every request in the chat (grill answers, messages, the
  approved summary) one by one against the code and the tests. Every request without a match is named here; if all
  have one, say so in one line;
- what was left out on purpose, and why;
- the important decisions you made, saying who made each;
- in auto mode, **rules to update**: every rule or decision that lost to common practice, where it lives (file or chat)
  and what the standard says;
- work worth a separate session, for example tests that were red before the job;
- a one-line suggestion if a lesson for this skill came up.
