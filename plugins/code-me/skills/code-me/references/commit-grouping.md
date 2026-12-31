# Group commits by topic

## Plan the commits

1. Start with a clean job checkout. Record the reviewed job tip and each
   task branch tip by full commit ID. Keep the original branches intact.
2. Use the recorded job start as `<base>`, even if `main` has advanced.
   Inspect `git log --oneline <base>..<reviewed-tip>` and
   `git diff <base> <reviewed-tip>`. Stop if the range includes unrelated work.
3. Give each change you can revert on its own one commit in the repo's style.
   Fold its tests, docs and review fixes into it, even across tasks.
   Split shared files by hunk. Keep changes that require their own commit
   separate, including the environment variable case in section 6.

## Build and verify

1. If the commits already match the plan, use the reviewed tip as the
   grouped tip and go to step 4.
2. In the job checkout, run `git switch -c <new-grouped-branch> <reviewed-tip>`.
   Confirm the new branch is current before running `git reset --mixed <base>`
   on it. This leaves the reviewed files in place for staging.
3. Commit topics in dependency order. Stage explicit paths, including
   additions and deletions. Use `git add -p` for shared files and
   `git add -N` first for new shared files. Check `git diff --cached` before
   each commit. Each commit must work without later ones.
4. Verify the checkout is clean and `git rev-parse "HEAD^{tree}"` matches
   `git rev-parse "<reviewed-tip>^{tree}"` exactly. On mismatch, correct the
   affected topic and check again. Never merge a different tree.
5. Record the grouped commit ID and run the full suite on it.
   If it fails, fix the original job branch and repeat review and grouping.
   Only after it passes, use that ID as `<tested-tip>` in
   [section 9](../SKILL.md#9-commit-and-merge).
