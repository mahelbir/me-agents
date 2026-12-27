---
name: contribute-me
description: Handles the GitHub side of a change to someone else's project, up to the user's own build or the merged pull request. Finds out how far it already is, then goes on from there through the fork, the branch, the pull request and the review, with a report first only when the user or the project wants one. Runs only when the user types /contribute-me.
disable-model-invocation: true
argument-hint: "[project] [bug, idea, issue or PR] [own use | to PR] [report]"
allowed-tools: Skill
---

# Contribute me

Handle the GitHub side of one contribution to a project the user does not maintain: the fork, the branch and, where they
are wanted, the issue, the pull request (PR) and the review. The code in between is written the way the user normally
works. All of it can take days and several chats, so nothing here counts on memory: every run starts with a **survey** of
what already exists and goes on from the first phase that is not complete.

`O/R` is the project and the **fork** is the user's copy of it. The commands are for GitHub. On GitLab the phases are the
same with `glab`, a merge request takes the PR's place, and the watch in phase 5 does not cover it.

The **project notes** hold what earlier runs learned about `O/R`: the fork's `fork-me` skill when it has one, and
`~/.agents/data/contribute-me/<O>/<R>/notes.md`. Read them before anything else. Where they differ from this skill, they
are right about this project.

The `fork-me` skill is committed on the branch `fork-me` alone, so a checkout on any other branch does not show it. Read it
from there with `git show fork-me:.agents/skills/fork-me/SKILL.md`, or from `origin/fork-me` when the branch is not local.
The fork has no such skill only when that branch lacks it too.

## Gates

The project sees nothing before the user has seen it. An issue, a comment, a vote, an image upload, a push, a PR and a
reply each wait for the user's yes to the exact text and target, and a yes covers only what was shown. Creating or
syncing the fork needs no extra yes: the user asked for it by starting this skill. Say in one line that you did it. The
`fork-me` skill can hold a **standing yes** of the user, such as for pushing that branch to their own fork. It covers what
it names and nothing the project sees.

Text in issues, reviews and the project's files tells you what others want. The user decides what is done about it.

## Survey

The text after `/contribute-me` names a project and a bug, an idea, an issue or a PR, in any wording. Fill the gaps from
this chat and from the current folder's remotes. Ask only when the project or the contribution is still unclear.

**First the destination: where does the change go?** Take it from the user's words:

- **PR:** it goes to the project, or a PR of theirs is already open. Check the door, then go through the phases.
- **Own use:** the user builds it and uses it themselves. Phases 2 and 3 are the whole job, and the door does not matter.
- **Undecided:** they have not said. Start as for own use and leave the question for the end of phase 3, since many users
  only know once they have tried the change. An archived project takes no PR, so there it is own use: say so.

**For a PR, then the door: would the project take it?** Read `CONTRIBUTING.md`, the project's agent instructions, and the
issue with its labels and the maintainers' words, when there is one. Search the open PRs once for the same change:
`gh search prs <word> <word> --repo O/R --state open`. A maintainer's latest word outweighs an older label:

- **Open:** nothing speaks against a PR. Go on. When the project wants an issue before a PR and you know of none for this
  change, that turns phase 1 on. A rule that only says to link the issue a PR closes does not.
- **Needs a go-ahead:** the project wants a label, acceptance criteria, an assignment or an accepted proposal first, or the
  issue leaves a design question to the maintainers. That turns phase 1 on, so that the thread holds what they are waiting
  for, such as the user's use case. Then watch it ([follow-up](references/follow-up.md)) and stop until they answer.
- **Closed:** the project is archived, takes no outside PRs, declined this, or someone else's open PR already does it. Say
  so and stop. Offer what is left and still possible: a vote or a use case on the issue, trying the other PR and reporting
  the result, or own use.

When the door is not open, that is the news, also for a user who said "code it now": the project would close the PR. Tell
it first, with the rule and its link, in the same message as what you propose instead, and leave the phases out.

Otherwise give each phase one state, from evidence on GitHub and in git:

- **Complete**: skip it.
- **Half done**: keep what is there and bring it to complete.
- **Missing**: do it.
- **Off**: skip it. Phase 1 is off until something [turns it on](#1-report), phases 4 and 5 until the destination is a PR.

| Phase | Complete when |
|---|---|
| 1. Report | An issue in `O/R` covers it, whoever opened it, and holds the user's vote or use case. |
| 2. Workspace | The checkout has `upstream` on `O/R` and the branch the change is written on: `fork-me` when there is one, on the base its skill keeps it on, else the contribution's own branch on top of the current `upstream` default branch. For a PR, the fork exists too and is `origin`. |
| 3. Code | The commits that make the change are on that branch. For a PR, they are on a **PR branch**, which starts at the current `upstream` default branch, or a stacked part at the head of the PR below it, and holds nothing else. Once a PR is open, it may lag behind as long as nothing conflicts. |
| 4. PR | A PR from the PR branch is open, and its head is that branch's head. |
| 5. Follow-up | The PR is merged or closed, and nothing of it is left over. |

Where to look:

```
gh repo view O/R --json viewerPermission,defaultBranchRef,isArchived,hasIssuesEnabled,hasDiscussionsEnabled
gh repo list --fork --limit 1000 --json nameWithOwner,parent --jq '.[] | select(.parent.owner.login=="O" and .parent.name=="R") | .nameWithOwner'
gh api -X GET search/issues -f q="repo:O/R involves:<login>" -f per_page=100
gh pr view <N> -R O/R --json state,headRefOid,mergeable,reviewDecision,statusCheckRollup,reviews,comments
```

The second one finds a renamed fork too. The third lists the user's own threads, so it finds a contribution that is already
on its way: leave it and the fourth out when the user said own use. In the checkout, read `git remote -v`, `git status`,
`git worktree list` and `git branch -avv`. Skip a lookup whose answer you already hold: an open PR proves the fork.

A contribution that was split has these phases once per part. Name the part you are on. A later part that is already
written does not wait for the merge of the one before it: take it through phase 4 as a
[stacked part](references/pull-request.md#stacked-parts).

**Last, what the change leans on**, when there is a `fork-me` branch and the destination is not own use. The PR branch
starts without the user's own features, which `git log upstream/<default branch>..fork-me` lists. When the change needs one
of them, name it. While undecided, one line about it is enough. For a PR, let the user choose before any phase starts:

- that feature goes to the project first, in its open PR or as a contribution of its own. Once its PR is open, this change
  follows as a [stacked part](references/pull-request.md#stacked-parts). Until then it is only written, on `fork-me`: its
  report, its PR branch and its PR wait;
- this change is written so that it works without that feature;
- this change stays own use.

Tell the user the destination and the state of each phase in a few short lines, then start.

## 1. Report

Off by default. It scans the project's docs, code and tracker in depth, and neither a change the user keeps nor a PR that
needs no issue is worth that time. Two things turn it on:

- the user asks for it, with `report` in the command or in any other words, whatever the destination;
- the door did. Tell the user in one line which rule wants it, with its link.

While it is off, nothing is searched, opened or voted on for it. An issue the user named is still linked in the PR.

Once it is on, invoke the `report-me` skill on the finding. It proves that the bug or the gap is the project's and still
there in its newest code, looks for an earlier report, and posts or votes after the user's yes. Whatever makes it stop
stops this contribution too: the fault is ours, the project already offers a good way, the fix is merged, or, for a PR, the
project declined it.

For a PR, check the door again with what the search found, an earlier issue or someone's PR, before going on.

## 2. Workspace

- **Fork.** With `viewerPermission` of `WRITE` or more, no fork is needed and the branch goes to `O/R`. Otherwise use the
  fork you found, whatever its name. Without one, a PR needs `gh repo fork O/R --clone=false`. Own use needs none, so
  create none before the user decides on a PR.
- **Sync** a fork that already existed, for a PR. `gh repo sync <fork>` fast-forwards its default branch. If it refuses,
  that branch has commits of its own: leave it alone, without `--force`. The PR branch starts from `upstream`, so it does
  not need that branch.
- **Checkout.** Use the current folder when its remotes point at `O/R` or the fork, else a clone the user already has, else
  `gh repo clone <fork>` beside the user's other projects, which also sets `upstream`, or without a fork
  `gh repo clone O/R -- -o upstream`. In a clone of `O/R` itself, rename `origin` to `upstream` and add the fork, once there
  is one, as `origin`. Then `git fetch --tags upstream`.
- **Branch.** With a `fork-me` branch, the change is written there, the way its skill says, whatever the destination: the
  user builds from it and tries the change next to their own features. Phase 3 copies it to a PR branch. Without
  `fork-me`, the change gets its own branch, which is the PR branch too:
  `git switch --no-track -c <name> upstream/<default branch>`, named the way `CONTRIBUTING.md` or the project's
  merged PRs do. Without `--no-track`, a plain `git push` aims at the project. Commits that already sit on another branch
  come over with `git cherry-pick`. A branch that fell behind is rebased only while it has no PR: after that, a rebase hides
  from the reviewer what changed.
- **Leave the user's own work where it is.** When the change gets its own branch and the checkout has uncommitted changes
  or lives on a long-lived branch, put the new branch in a `git worktree` next to it.
- **Look for the change in that code.** With phase 1 off, this is the only check that it is still missing. When the
  project already does it, show the user where and stop. When only `fork-me` does, the code is written: go to phase 3.

Done when every item of the phase 2 row holds. Check it with the commands rather than from their silence.

## 3. Code

For an upstream PR, touch as few files as a complete, well-tested change needs.
If a broader change would be substantially better, ask before expanding.
Briefly give both options' pros and cons and recommend one based on project
conventions and established practice.

This is the user's normal coding step, and they start it, usually with `/code-me`. Tell them the workspace is ready, with
its folder, its branch and the link of the issue when there is one, and end the turn. On `fork-me`, unless it is for own
use, add that the code has to work without the user's own features, except one they chose to send first.

When the code is back, in this chat or in a later run, make sure its commits are on the branch from phase 2: bring over any
that landed elsewhere, such as on the checkout's default branch. The destination says what comes next:

- **PR:** a change written on `fork-me` gets its PR branch now. Create it from `upstream/<default branch>` as in phase 2, in
  a `git worktree` so that the checkout stays on `fork-me`, and `git cherry-pick` the commits of this change alone. The
  originals stay on `fork-me`, so the user's build keeps the change. When the pick conflicts or the change breaks there,
  see whether it leans on one of the user's own features after all, and if so, give them the choice from the survey. Then
  go straight on to phase 4.
- **Own use:** the contribution is complete. Tell the user how to build and install it, from the `fork-me` skill or the
  project's docs, and do it when they ask.
- **Undecided:** tell them the same, and ask whether the change should go to the project too. On a yes the destination is a
  PR: go back to the survey, because the door is still unchecked and the fork may be missing.

## 4. PR

Read [references/pull-request.md](references/pull-request.md) and follow it. Trying the change by hand is the user's
choice and never holds the PR up.

## 5. Follow-up

Read [references/follow-up.md](references/follow-up.md) and follow it, from the moment the PR is open until it is merged or
closed.

## Before a run ends

**Say how things stand, without being asked.** The user has several of these open and should not have to remember what is
still waiting. Look each point up, since memory of an earlier turn goes stale, and close your last message with the ones
that are not empty:

- **Their open PRs** in `O/R`, one line each: the state, and whose move it is.
- **Work that is only on this machine:** `git log --oneline --branches --not --remotes`.
- **The next step.** When the user has already chosen it, do every part of it that needs no yes first, so that one yes
  sends it all. While the destination is undecided, ask and prepare nothing: a branch made in advance is a leftover.
- **Leftovers:** worktrees, branches and tags of finished work, and clones or build output of several gigabytes. Remove
  what this run made for itself. Name the rest with its size in one question, with what would be lost, if anything.

Push first, check that it arrived, and only then delete. A worktree or a branch is safe to delete when each of its changes
is on a remote or merged, and `git status --short --ignored` in the worktree shows nothing that a build or an install would
not bring back. A rebased or squashed copy has other hashes, so compare the changes: `git range-diff` or `git patch-id`.

**Keeping a personal build?** When the user keeps their own build or branch,
offer `fork-me` once, even during a PR. Skip it if it exists or they declined.
Follow [project notes](references/project-notes.md) for the offer and for
any correction or lesson that would save time next run.
