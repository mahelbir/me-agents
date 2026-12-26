# Open the pull request

A maintainer decides in a minute whether a PR from a stranger is worth an hour. A small diff, green checks, true numbers
and the project's own template are what buys that hour.

## 1. Bring the branch up to date

`git fetch upstream`, then read what landed since the branch started. Someone may have solved it meanwhile: check the
goal against the new code before anything else. With no PR open yet, rebase onto `upstream/<default branch>`. A
[stacked part](#stacked-parts) stays on the PR below it instead.

## 2. Run the project's whole checklist, once

Run everything `CONTRIBUTING.md` and the PR template ask for, on the state that will be pushed. Skip a check that already
ran on exactly that state. For a failure, run the same check on `upstream/<default branch>`: one that fails there too is not
ours, and the body says so.

## 3. Make the history fit the project

Look at how the project's merged PRs land. Where it squashes, one commit per topic is enough. Where it keeps commits,
follow its style, each one building on its own. Link the issue in the PR body only: `#123` in a commit message notifies
that issue on every push.

Read the final diff as the maintainer will: nothing unrelated, no private paths or names, no leftovers. When it is large
for this project, offer the user to send it in parts, each useful alone.

### Stacked parts

A part that builds on a PR of the user's that is still open. An approved PR can wait days for its merge, and the user would
have to keep asking about the part behind it. So see whether the project takes stacked PRs:

```
gh api -X GET search/issues -f q='repo:O/R is:pr is:merged "stacked on" in:body' --jq '.items[] | "\(.number) \(.user.login)"'
```

- **It does:** build this part's branch on the head of the PR below it. A compare link between the two branches on the fork
  then shows this part alone. Run step 2 on the result of merging the branch into `upstream/<default branch>`, because that
  is what CI builds. Open the body the way those merged PRs do: the PR it is stacked on, which commits belong to this part,
  their size, and the compare link.
- **It does not:** go through steps 1 to 4 now, tell the user that it is ready and what it waits for, and open it after the
  merge.

## 4. Write the body

Before drafting, invoke the `report-me` skill for its **Maintainer text** section alone, and apply that section to the title
and the body. This starts no report: phase 1 stays as the survey left it. For the PR itself:

- Fill in the project's template field by field. Without one: what changes for the user, how it was checked, the issue
  if there is one.
- Every number and every "passes" comes from a run or a query you can point to. Name what was not checked, such as a
  platform nobody tried.
- A visible change gets a screenshot, before and after where both exist, taken with sample data only.
  `gh pr create --attach` works only with write access to `O/R`: without it, the images go in as public links, or the user
  drags them into the PR.

Save the title and the body to a file, and show the user:

- the target (`O/R`, its default branch), the branch that gets pushed, its commits and the size of the diff;
- the title, the body and the images;
- what is still unverified;
- in one line, how to try the change by hand if they want to.

Then wait for the yes.

## 5. Send

```
git push -u origin <branch>
gh pr create --repo O/R --base <default branch> --head <login>:<branch> --title "<title>" --body-file <file>
```

After an error, look for the PR on `O/R` before trying again, so it never opens twice. Then read the PR back: the right
commits, no conflict, the images load.

Done when the PR is open and the user has its link. Go on with [follow-up](follow-up.md) at once: the first answer often
comes within the hour.
