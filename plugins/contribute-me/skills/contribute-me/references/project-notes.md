# Keep what the project taught

## Lessons

A lesson cost time in this run or came from a correction by the user, it will come up again in this project, and neither
the project's docs nor this skill says it. Most runs have none.

1. Write it into the project notes as one line at the place it belongs to: what to do, and why. A lesson that replaces an
   older line takes that line's place. A line that proved wrong goes, and so does one that this skill says by now. That
   keeps the notes short enough to be read.
2. Tell the user in one line what you added.
3. Look for the same lesson in the notes of the other projects, `~/.agents/data/contribute-me/*/*/notes.md`. Once it stands
   in two projects it is general: tell the user and propose the change to this skill. Make it where the skill is
   developed, since an update overwrites the installed copy.

With a `fork-me` skill, the lesson goes into that skill, and `notes.md` keeps a one-line copy of it for the comparison in
step 3. Edit the skill on the branch `fork-me`, in a temporary `git worktree` when another branch is checked out: written
into a contribution's branch, it would end up in the PR. When this run is also the one to offer that skill, make the offer
first and write the lessons after the answer.

## The `fork-me` skill

Some users do more than contribute: they keep their own version of the project alive, with their own commits on a
long-lived branch, or a build of the fork that they use. For them, a project skill holds how this fork is worked on.

When you see that and the fork has no such skill, offer once to write it, at the end of the run. If the user's branch
has another name, say in the same offer that it becomes `fork-me`. Note a "no" in `notes.md`, so it is not asked again.
After a yes:

1. **Branch.** The skill lives in the fork, on the branch `fork-me`. That branch sits on a release tag of the project, or on
   its default branch when there are no releases, and carries the user's own commits, one per feature. The default branch
   stays a copy of `upstream`. Rename an existing branch and leave it on the release it has: moving it to a newer one is a
   job of its own. PR branches start from `upstream`, so nothing on `fork-me` reaches a PR.
2. **Write** `.agents/skills/fork-me/SKILL.md` there. Invoke both `writing-for-agents` and `skill-creator` first, the
   second without its evals: one says how to write for an agent, the other how a skill is built. Where the user's agent
   reads another folder, commit a link to the skill there: `.claude/skills/fork-me` for Claude Code, with `git add -f` if
   the project ignores that folder.
3. **Fill it** with what was run in this project and worked, and with the lessons. Leave out what the project's docs or this
   skill already say. The fork may be public, so names, signing identities and home paths stay out: read them from the
   machine when a command needs them. These parts, each only if the project has it:
   - the description names the moments to use it: adding a feature of one's own, taking a new release, building and
     installing, and sending a PR from this fork;
   - **Layout:** the branches, that every line changed in an upstream file is a future conflict, and the remote branch
     prefixes on `origin`: `feat/...`/`fix/...` for open PRs, `own/...` from the start for standalone own-use branches,
     and `archive/...` for closed or declined PR branches kept for reference (kept on `origin` alone; delete the local
     branch once pushed);
   - **Add a feature:** where new code goes, and which checks to run while the user is still trying it;
   - **Take a release:** how the commits move onto the new tag, what to do in a conflict, and how to prove that every
     commit was kept or dropped on purpose;
   - **Install:** build, back up, install, check that it runs, and roll back;
   - **PR from this fork:** what is special about building a PR branch here;
   - **Own use:** the commits that never go to the project and move onto every release, by their subject;
   - **Standing yes:** whether finished work on `fork-me` may be pushed to the fork, and finished worktrees and branches
     deleted after that, without asking each time. Ask for it in the offer, and say when the fork is public. PRs, issues
     and comments stay out of it;
   - **Lessons:** the rule of the section above in two sentences, because this skill is also used without
     `/contribute-me`, then the lessons that fit no other part.
4. **Check** every command in it that changes nothing outside the checkout, and rehearse taking a release in a throwaway
   clone. Mark the others *(not run yet)*, and let the skill say that the first run that works removes the mark.
5. **Commit** it on `fork-me` as a commit of its own, and push after the user's yes. After a rename, the old branch is still
   on the fork: name it in the same question.
