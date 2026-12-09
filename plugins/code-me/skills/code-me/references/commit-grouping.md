# Grouping commits by topic

Many interim commits pile up on the branch: the feature, fix rounds, review fixes. The history that goes to main
follows the repo's style instead, one commit per topic. The goal is to rewrite the history without changing the
reviewed and tested tree at all.

## Find the topics

1. See the repo's style with `git log --format=%s -20 main` (for example `feat(scope): …`, `fix(scope): …`).
2. Split the branch's changes into topics with `git log --oneline main..HEAD` and `git diff --stat main HEAD`. A topic
   is a change the user can understand and revert on its own: a feature, a piece of infrastructure, a separate fix.
3. Open no needless commit: a topic's fixes go into that topic's commit. A single file is never a commit of its own;
   it joins the topic it belongs to. A change that should stay easy to revert, such as adding an environment variable,
   keeps its own commit.

## Rebuild

1. Open a new branch from main.
2. For the first topic, take the files from the commit where that topic ends: `git checkout <topic-end> -- <files>`,
   then commit.
3. Apply the later fix commits of this topic without committing: `git cherry-pick -n <commits>`, then
   `git commit --amend --no-edit`. If a conflict comes up, leave that fix to the next topic; the final tree still
   comes out the same.
4. Repeat the same steps for the next topics. For the last topic, `git checkout <branch-end> -- .`, then commit. Files
   deleted on the branch are not deleted by this command; delete them with `git rm`.
5. Check: `git diff --stat <branch-end> HEAD` must be empty. If it is not, the tree changed; fix it and check again.
6. Run the whole test suite on the grouped head.
7. Merge into main with `git merge --ff-only <new-branch>`. The history stays a straight line, with no merge commit.
