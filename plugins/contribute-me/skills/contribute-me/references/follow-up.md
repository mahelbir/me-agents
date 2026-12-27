# Follow the pull request

## Watch

Run this in the background, with a notification when it ends. `<skill>` is this skill's folder.

```
node <skill>/scripts/watch-threads.mjs O/R [--thread <number>]...
```

It covers every issue and PR in `O/R` that involves the user: opened, commented on, assigned or mentioned. A vote does not
count as involved, so name a thread the user only voted on with `--thread`; later runs remember it until it closes. It
does not cover Discussions: read one with `gh discussion view <number> -R O/R --comments` when the user asks for news.

An open PR wakes it at once through `gh event listen`, and it looks at everything else every five minutes. It ends at the
first change by someone else and prints what changed: a comment, a review, the state, title or labels, a conflict, CI that
starts, fails or finishes.

| Exit code | Meaning |
|---|---|
| `0` | Something changed. The output names the thread. |
| `1` | GitHub could not be read for two hours. Fix the cause, then start it again. |
| `3` | The command was wrong. The output has the usage. |
| `4` | Seven days passed without a change. Start it again. |
| `5` | Another chat started a newer watch of the same project and gets the news from now on. Leave it. |

Its last look is stored in `~/.agents/data/contribute-me/`, so a change between two runs still shows. Each time it ends
with `0`, read the thread in full and start the watch again in the same turn. Tell the user what happened, what it means
and what you suggest.

Where nothing can run in the background, run it with `--once` whenever the user asks for news: it looks one time and ends.

## Answer a review

1. Check the finding before agreeing with it. Turn it into a failing test where that is possible.
2. **It is right:** make a small fix with its test yourself. Anything larger is phase 3 again. Either way the fix is a new
   commit, so the reviewer reads only what changed.
   **It is wrong or a matter of taste:** collect the evidence and let the user choose between explaining and changing.
3. Run the checks the fix can break, then the full checklist once.
4. Draft the reply: what was wrong, the commit that fixes it, how it was checked. Invoke the `report-me` skill first, for its
   **Maintainer text** section alone, and apply that section to the reply. Show the user the fix and the reply together.
   After the yes, push, then post the reply.
5. When the change is on a `fork-me` branch too, bring the fix there the way its skill says. Otherwise the user's build
   keeps the fault that the review found.

## Other events

- **A go-ahead on an issue.** The door is open: go on at phase 2.
- **Approved, or a comment such as "LGTM".** Good news and nothing to do. Merging is the maintainers' step, and GitHub can
  still show a required review after a comment. Tell the user, and keep the watch running until the merge.
- **CI waits for approval.** Normal for a new contributor: a maintainer starts it. Nothing to do.
- **CI fails.** Read the failed step's log and compare it with the default branch. Ours gets a fix, any other gets one line
  to the user.
- **Conflict.** Resolve it the way `CONTRIBUTING.md` asks, else by merging `upstream/<default branch>` into the branch, and
  run the checks again.
- **Silence.** When the project answers others and this PR has waited much longer than they did, offer the user one short,
  friendly reminder, drafted by the same section as a review reply.

## Finish

- **Merged:** sync the fork, then tell the user when the change reaches a release. Offer to delete the branch in both
  places and the worktree, and name them in the question. A [stacked part](pull-request.md#stacked-parts) that waited for
  this merge opens now.
- **Merged, with a PR of the user's stacked on it:** that PR still carries the merged commits and soon conflicts. In the
  same turn, take them out with `git rebase --onto upstream/<default branch> <head of the merged PR> <branch>`, run the
  checklist, and ask for the force-push. This is the one rebase an open PR gets, since it only removes what the project has.
- **Closed without a merge:** read why, tell the user, and stop the watch unless another thread still needs it. Offer
  either to delete the PR branch (when `fork-me` already holds the commits or it is no longer needed) or to move it to
  `archive/<name>` on the fork and delete the local copy and old PR branch.
