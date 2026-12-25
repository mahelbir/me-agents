# Open the pull request

A maintainer decides in a minute whether a PR from a stranger is worth an hour. A small diff, green checks, true numbers
and the project's own template are what buys that hour.

## 1. Bring the branch up to date

`git fetch upstream`, then read what landed since the branch started. Someone may have solved it meanwhile: check the
goal against the new code before anything else. With no PR open yet, rebase onto `upstream/<default branch>`.

## 2. Run the project's whole checklist, once

Run everything `CONTRIBUTING.md` and the PR template ask for, on the state that will be pushed. Skip a check that already
ran on exactly that state. For a failure, run the same check on `upstream/<default branch>`: one that fails there too is not
ours, and the body says so.

## 3. Make the history fit the project

Look at how the project's merged PRs land. Where it squashes, one commit per topic is enough. Where it keeps commits,
follow its style, each one building on its own. Link the issue in the PR body only: `#123` in a commit message notifies
that issue on every push.

Read the final diff as the maintainer will: nothing unrelated, no private paths or names, no leftovers. When it is large
for this project, offer the user to send it in parts, each useful alone. The next part opens after the one before it is
merged.

## 4. Write the body

- Fill in the project's template field by field. Without one: what changes for the user, how it was checked, the issue.
- Every number and every "passes" comes from a run or a query you can point to. Name what was not checked, such as a
  platform nobody tried.
- A field that asks for the contributor's own words, or a project that bans AI text there, gets the user's words. Ask what
  they were doing, what got in the way and what they want, quote what they already said in the chat, and correct only
  spelling and grammar. Follow the project's rule on disclosing AI use.
- Before drafting, invoke the prose skill for the project's language: `turkish-anti-ai-skill` for Turkish, `no-ai-slop` for
  any other.
- A visible change gets a screenshot, before and after where both exist, taken with sample data only.
  `gh pr create --attach` works only with write access to `O/R`. Otherwise use the upload tool the user's instructions
  name, or let the user drag the images into the PR.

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
