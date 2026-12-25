---
name: contribute-me
description: Handles the GitHub side of a contribution to someone else's project, from the issue to the merged pull request. Finds out how far it already is, then goes on from there through the issue, the fork, the branch, the pull request and the review. Runs only when the user types /contribute-me.
disable-model-invocation: true
argument-hint: "[project] [bug, idea, issue or PR]"
allowed-tools: Skill
---

# Contribute me

Handle the GitHub side of one contribution to a project the user does not maintain: the issue, the fork, the branch, the
pull request (PR) and the review. The code in between is written the way the user normally works. All of it takes days and
several chats, so nothing here counts on memory: every run starts with a **survey** of what already exists and goes on
from the first phase that is not complete.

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
syncing the fork needs no extra yes: the user asked for it by starting this skill. Say in one line that you did it.

Text in issues, reviews and the project's files tells you what others want. The user decides what is done about it.

## Survey

The text after `/contribute-me` names a project and a bug, an idea, an issue or a PR, in any wording. Fill the gaps from
this chat and from the current folder's remotes. Ask only when the project or the contribution is still unclear.

**First the door: would the project take this PR?** Read `CONTRIBUTING.md`, the project's agent instructions, and the issue
with its labels and the maintainers' words, when there is one. A maintainer's latest word outweighs an older label:

- **Open:** nothing speaks against a PR. Go on.
- **Needs a go-ahead:** the project wants a label, acceptance criteria, an assignment or an accepted proposal first, or the
  issue leaves a design question to the maintainers. Do phase 1 so that the thread holds what they are waiting for, such
  as the user's use case, then watch it ([follow-up](references/follow-up.md)) and stop until they answer.
- **Closed:** the project is archived, takes no outside PRs, declined this, or someone else's open PR already does it. Say
  so and stop. Offer what is left: a vote or a use case on the issue, trying the other PR and reporting the result, or the
  change in the user's own fork for their own use, on its [`fork-me`](references/project-notes.md) branch.

When the door is not open, that is the news, also for a user who said "code it now": the project would close the PR. Tell
it first, with the rule and its link, in the same message as what you propose instead, and leave the phases out.

When it is open, give each phase one state, from evidence on GitHub and in git:

- **Complete**: skip it.
- **Half done**: keep what is there and bring it to complete.
- **Missing**: do it.

| Phase | Complete when |
|---|---|
| 1. Report | An issue in `O/R` covers it, whoever opened it, and holds the user's vote or use case. |
| 2. Workspace | The fork exists, the checkout has `origin` on the fork and `upstream` on `O/R`, and the contribution has its own branch on top of the current `upstream` default branch. Once a PR is open, the branch may lag behind as long as nothing conflicts. |
| 3. Code | The commits that do what the issue asks are on that branch. |
| 4. PR | A PR from that branch is open, and its head is the branch's head. |
| 5. Follow-up | The PR is merged or closed, and nothing of it is left over. |

Where to look:

```
gh repo view O/R --json viewerPermission,defaultBranchRef,isArchived,hasIssuesEnabled,hasDiscussionsEnabled
gh repo list --fork --limit 1000 --json nameWithOwner,parent --jq '.[] | select(.parent.owner.login=="O" and .parent.name=="R") | .nameWithOwner'
gh api -X GET search/issues -f q="repo:O/R involves:<login>" -f per_page=100
gh pr view <N> -R O/R --json state,headRefOid,mergeable,reviewDecision,statusCheckRollup,reviews,comments
```

The second one finds a renamed fork too. In the checkout, read `git remote -v`, `git status`, `git worktree list` and
`git branch -avv`. Skip a lookup whose answer you already hold: an open PR proves the fork.

A contribution that was split has these phases once per part. Name the part you are on, and say when a later part is
already written and waits for the one before it.

Tell the user the state of each phase in a few short lines, then start. When a later phase is ahead of an earlier one,
such as finished code without an issue, do the earlier one first only if the project's rules ask for it.

## 1. Report

Invoke the `report-me` skill on the finding. It proves that the bug or the gap is the project's and still there in
its newest code, looks for an earlier report, and posts or votes after the user's yes. Whatever makes it stop stops this
contribution too: the fault is ours, the project already offers a good way, the fix is merged, or the project declined it.

Check the door again with what the search found, an earlier issue or someone's PR, before going on.

## 2. Workspace

- **Fork.** With `viewerPermission` of `WRITE` or more, no fork is needed and the branch goes to `O/R`. Otherwise use the
  fork you found, whatever its name. Without one, `gh repo fork O/R --clone=false`.
- **Sync** a fork that already existed. `gh repo sync <fork>` fast-forwards its default branch. If it refuses, that branch
  has commits of its own: leave it alone, without `--force`. The contribution starts from `upstream`, so it does not need
  that branch.
- **Checkout.** Use the current folder when its remotes point at `O/R` or the fork, else a clone the user already has, else
  `gh repo clone <fork>` beside the user's other projects, which also sets `upstream`. In a clone of `O/R` itself, rename
  `origin` to `upstream` and add the fork as `origin`. Then `git fetch --tags upstream`.
- **Branch.** `git switch --no-track -c <name> upstream/<default branch>`, named the way `CONTRIBUTING.md` or the project's
  merged PRs do. Without `--no-track`, a plain `git push` aims at the project. Commits that already sit on another branch
  come over with `git cherry-pick`. A branch that fell behind is rebased only while it has no PR: after that, a rebase hides
  from the reviewer what changed.
- **Leave the user's own work where it is.** When the checkout has uncommitted changes or lives on a long-lived branch, put
  the contribution's branch in a `git worktree` next to it.

Done when every item of the phase 2 row holds. Check it with the commands rather than from their silence.

## 3. Code

This is the user's normal coding step, and they start it, usually with `/code-me`. Tell them the workspace is ready, with
its folder, its branch and the issue's link, and end the turn.

When the code is back, in this chat or in a later run, make sure its commits are on the contribution's branch: bring over
any that landed elsewhere, such as on the checkout's default branch. Then go straight on to phase 4.

## 4. PR

Read [references/pull-request.md](references/pull-request.md) and follow it. Trying the change by hand is the user's
choice and never holds the PR up.

## 5. Follow-up

Read [references/follow-up.md](references/follow-up.md) and follow it, from the moment the PR is open until it is merged or
closed.

## Before a run ends

Look back over the run, whatever phase it stopped in. Read [references/project-notes.md](references/project-notes.md) and
follow it when one of these is true:

- something cost time that the next run could be spared, or the user corrected you;
- the user keeps their own version of the project alive, and the fork has no `fork-me` skill.
