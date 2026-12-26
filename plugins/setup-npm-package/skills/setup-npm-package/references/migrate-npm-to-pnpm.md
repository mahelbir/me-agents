# Move an existing package from npm to pnpm

For a repository that has a `package-lock.json`. Claude runs every step below itself, through to a green CI, and asks
the user before each push and each merge. Releases stay with the user: this move creates no tag, and it never
force-pushes.

When the user asked only for this move, skip the Phase 1 questions: it changes only what names npm. In a project with no
git repository yet, do steps 2 to 4 and leave the commit to step 8b of `../SKILL.md`. Without a remote, stop after the
commit in step 5.

`<default>` below is the repository's default branch, `main` in one repository and `master` in the next. Read it once:

```bash
git remote set-head origin --auto                   # records the remote's default branch
git symbolic-ref --short refs/remotes/origin/HEAD   # prints origin/<default>
```

## 1. Start from the remote's latest state

Run `git status` and note the user's own uncommitted changes, such as a README edit: they must still be there at the
end. Then run `git fetch`. When the remote branch is ahead, take it in with `git pull --rebase --autostash`, which puts
those changes back afterwards.

## 2. Edit the files

- **`package.json`** — set `packageManager` to the version Phase 3 of `../SKILL.md` names, turn `npm run` inside
  scripts into `pnpm run`, and remove a `relock` script.
- **CI** — take the jobs from `../assets/github-ci.yml` or `../assets/gitlab-ci.yml` and carry the package's custom
  steps over. Keep the CI file's name: the npm Trusted Publisher binding names it.
- **`.npmrc`** — remove `include=optional`, which only npm needed, and delete the file when nothing else is in it.
- **Instruction files** — in `AGENTS.md`, `CLAUDE.md` and their `.local` variants, in any letter case and git-ignored
  ones included, turn npm commands into pnpm ones and replace notes on the npm lockfile with the "Dependencies and
  lockfile" section of `../assets/AGENTS.md.template`.
- **Leftovers** — sweep everything else for `npm run`, `npm ci`, `npm test`, `npx`, `package-lock`, `relock` and
  `setup-node`. Mark word edges with character classes, as in `(^|[^a-z])npm([^a-z]|$)`: on macOS `git grep -E` finds
  nothing for `\b` and reports no error.

Two npm mentions are right as they are: `npm` as the ecosystem in `.github/dependabot.yml`, which covers pnpm, and the
README's `npm i <package>`, which speaks to consumers.

## 3. Convert the lockfile

1. Run `pnpm import`, which writes `pnpm-lock.yaml` from `package-lock.json`.
2. Compare every `name@version` in the two lockfiles. A release younger than a day gives way to the one before it; tell
   the user about it. For any other difference, show it and ask before going on.
3. Run `rm -rf node_modules package-lock.json`, then `pnpm install`. Step 8a of `../SKILL.md` lists what pnpm may ask
   for; which install scripts to allow is the user's decision.

## 4. Check

Run `pnpm install --frozen-lockfile`, then the package's `typecheck`, `build` and `test` scripts, with `build` before
`test` so that the build test runs instead of skipping. The step is done when all of them pass.

## 5. Commit and push

1. Stage the move's files one by one, by name, so the user's own changes stay out, and commit them once step 4 has
   passed.
2. Ask the user, then push. When the remote moved in the meantime, run `git fetch` and
   `git rebase --autostash origin/<branch>` first.
3. Watch the CI run to its end, with `gh run watch <run-id> --exit-status` or `glab ci status --live`. When it fails,
   fix the cause, repeat step 4 and ask again before the next push.

**`package-lock.json` conflicts in the rebase** — the remote changed the file this move deletes. Rebuild the lockfile
from the remote's version, so its updates carry over:

```bash
git checkout origin/<branch> -- package-lock.json
pnpm import
rm package-lock.json
```

Repeat step 4, stage both lockfiles and run `git rebase --continue`.

## 6. Open Dependabot PRs

The move makes an open Dependabot PR conflict, because the PR changes `package-lock.json`. For each one:

1. Check the PR branch out in a worktree of its own and run `git merge origin/<default>` there.
2. Delete `package-lock.json`, then run `pnpm update --no-save <package>@<version>` with every package and version the PR
   names. `--no-save` keeps the ranges in `package.json` as the PR wrote them.
3. Confirm that `pnpm-lock.yaml` holds those versions, as a frozen install also passes with the old ones while they fit
   the range. Then repeat step 4 and commit the merge.
4. Ask the user about pushing to the PR branch and merging the PR. After the push, wait for a green CI and squash-merge.
5. Remove the worktree, then delete the branch locally and on the remote.

## Done

The move is done when all of these hold:

- CI is green on `<default>`.
- `package-lock.json` is gone.
- The user's uncommitted changes from step 1 are still in the working tree.
- No open Dependabot PR conflicts over a lockfile.
