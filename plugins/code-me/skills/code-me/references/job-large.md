# Large job: orchestration

In a Large job the main chat is the **conductor**. Subagents write the code. The main chat keeps the plan, the
contract, the decisions, the commits and the log. The base pattern is
[subagent-driven-development](subagent-driven-development/subagent-driven-development.md). What follows adds the
user's rules to it; on a conflict, this file wins.

## Isolation

- Open one worktree: [using-git-worktrees](using-git-worktrees.md). Copying the files git does not track (such as
  `.env` and the docs under `.agents`) into the new tree is covered there too.
- If parallel agents clash on files or tools, open a worktree per agent. Examples of a clash: the same files,
  development servers on the same port, a test tool that forbids edits while it runs.
- A session locked to a worktree may be unable to move main, which is checked out in the main folder. Then give the
  user the one-line merge command.
- In a worktree session, do not chain a git command with other commands; run each git command on its own.

## Task order

1. **Contract first.** A single sequential agent writes the shared vocabulary (shared schemas, constants, names). The
   public names in its report pass into the later briefs word for word. That way parallel agents agree without
   talking to each other.
2. **Then parallel.** Independent parts are written at the same time, in disjoint sets of files. Every brief states the
   file boundary plainly ("only `apps/api/**`").
3. A task's review may run in parallel with a next task that does not depend on it.

## Brief

Write a brief file in the scratchpad for every task. The subagent does not see the chat; the brief is its only source.

- the approved design and the task's requests, exact values word for word;
- the contract names from earlier tasks;
- the file boundary;
- the project docs to read and the skills to load;
- the test rules in SKILL.md section 7, the test commands and the project's known pitfalls;
- the git rule: parallel agents run no git, a sequential agent follows the commit rules in section 9 of SKILL.md;
- the report contract (below).

A brief never dictates a tool against the user's tool rules. For example, leave web reading to the user's site access
order; `curl` is only for trying the request the feature will send.

A subagent starts no other subagent and calls no reviewer of its own.

## Report contract

The implementer writes its full report to the report file next to the brief. Only the status, the commits, a one-line
test summary and its concerns come back to the chat. The report file holds:

- the changed files and what was done in each;
- for each test, which code change would break it;
- the commands run and their results, every red test by name;
- an **Open points** section: every point it is unsure of or that needs a decision.

The Open points section catches real bugs early. Decide each item yourself and put your decision into the same fix
round.

## Commit

- When parallel agents share one worktree, they run no git. You check each agent's diff and commit, adding files one
  by one by name. This prevents `index.lock` races and one agent's files slipping into another's commit.
- For separate worktrees, commit each completed change on its branch and merge those branches into the job branch
  before final review. Keep the task commits intact for review.
- Once no parallel agent is left, a sequential agent may make its own commits.

## Task review and fix round

- When a task ends, write the review package with `subagent-driven-development/scripts/review-package`:
  `git log --oneline`, `git diff --stat` and `git diff -U10`. All of them run between the BASE before the task and
  HEAD (never `HEAD~1`).
- Assign one fresh **task reviewer** per task. Use [section 8](../SKILL.md#8-review) to decide which preferences
  apply to this role before using the base pattern's model and effort defaults.
  The reviewer reads the brief, report and package, then gives separate verdicts on fit to the request and
  quality. It gives every finding with a file and a line.
- Label the findings: **Fix**, **Optional**, **Not needed**. Between the last two, the question "does the project get
  deeper, or only bigger?" decides.
- Fix and Optional findings go to the fix round. Not needed findings only go into the log, with their reasons. A
  finding that changes only test files is fixed without asking.
- In the fix round, continue the same implementer with `SendMessage`; its context is still there. Then run a
  re-review that looks only at the fix diff.
- Run at most five rounds. After the fifth, decide what is still open yourself and log it.
- Before moving on based on an important claim of a subagent, verify it yourself.

## Log file and handoff note

- Keep a log file in the scratchpad (for example `sdd/<job>/progress.md`): tasks, commit ranges, decisions, deferred
  small findings. Update it at every step. After the context is compacted, trust the log and `git log`, not your own
  memory.
- Decision line format: `Decision: <what was decided> — <why> — <cost if wrong>`.
- At important milestones, write a handoff note with [handoff](handoff.md). A new session picks up from where this one
  stopped with that note.

## Waiting and the unexpected

- Subagents run in the background and report when done. Do not wait idle or poll often in between; if there is local
  work to do (the log, the next brief, a review package), do it.
- If the internet drops and an agent dies, read the half-written files it left in the scratchpad before restarting it.
  The answer is often there.
- If the user stops an agent, do not send it again; fold its work into the flow.
- At the end of every task, find with `ps` the background jobs that task left behind (a wait loop, a test server) and
  stop them. A finished agent's loop stays in the background and shows in Claude Code's background task list.

## End of the job

1. Start `review-me` once for the whole branch. Pass `deep`, the user's mode and the **final reviewer** preferences
   from [section 8](../SKILL.md#8-review). Pass the list of deferred small findings as a note.
2. Hand all of review-me's findings to **one** fix agent. Do not open an agent per finding.
3. Check briefly yourself by summing up your decisions, or, after a large fix, run one thorough re-review.
4. As conductor, follow [section 9](../SKILL.md#9-commit-and-merge) once for the whole job.
   Group commits across tasks, test the grouped tip, merge and clean up.
5. Carry every `Decision:` line from the log into the report, with who made it.
