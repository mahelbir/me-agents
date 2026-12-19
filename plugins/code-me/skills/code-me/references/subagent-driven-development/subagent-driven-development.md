# subagent-driven-development

Execute the approved design's task list by dispatching a fresh implementer subagent per task, a task review (spec compliance + code quality) after each, and a broad whole-branch review at the end. code-me's [job-large.md](../job-large.md) adds its own rules to this file; read both.

**Why subagents:** You delegate tasks to specialized agents with isolated context. By precisely crafting their instructions and context, you ensure they stay focused and succeed at their task. They should never inherit your session's context or history — you construct exactly what they need. This also preserves your own context for coordination work.

**Core principle:** Fresh subagent per task + task review (spec + quality) + broad final review = high quality, fast iteration

**Narration:** between tool calls, narrate at most one short line — the
ledger and the tool results carry the record.

**Continuous execution:** Do not pause to check in with your human partner between tasks. Execute all tasks without stopping. The only reasons to stop are the ones code-me's SKILL.md section 5 lists, or all tasks complete. "Should I continue?" prompts and progress summaries waste their time — they asked you to do the work, so do it.

**Decisions, not stalls.** Running work does not wait on a human. Conflicts,
ambiguities, design defects, a cap you would have asked to exceed — decide
them in the order and mode code-me's SKILL.md section 5 sets. Record every
decision in the ledger as a `Decision:` line in the format job-large.md gives,
and keep going. A wrong decision costs rework your human partner can see and
undo; a session parked on a question costs their whole day and buys nothing.

code-me's size table chose this file: the work is Large.

## The Process

```dot
digraph process {
    rankdir=TB;

    subgraph cluster_per_task {
        label="Per Task";
        "Dispatch implementer subagent (./implementer-prompt.md)" [shape=box];
        "Implementer asks questions?" [shape=diamond];
        "Answer questions, provide context" [shape=box];
        "Implementer implements, tests, self-reviews; commit per job-large.md" [shape=box];
        "Generate review package, dispatch task reviewer (./task-reviewer-prompt.md)" [shape=box];
        "Spec ✅ and quality approved?" [shape=diamond];
        "Fix loop: read references/fix-loop.md before every round" [shape=box];
        "Append completion to ledger, mark todo complete" [shape=box];
    }

    "Setup: worktree, ledger check, task list, pre-flight review" [shape=box];
    "More tasks remain?" [shape=diamond];
    "End of the job: job-large.md" [shape=box style=filled fillcolor=lightgreen];

    "Setup: worktree, ledger check, task list, pre-flight review" -> "Dispatch implementer subagent (./implementer-prompt.md)";
    "Dispatch implementer subagent (./implementer-prompt.md)" -> "Implementer asks questions?";
    "Implementer asks questions?" -> "Answer questions, provide context" [label="yes"];
    "Answer questions, provide context" -> "Implementer implements, tests, self-reviews; commit per job-large.md";
    "Implementer asks questions?" -> "Implementer implements, tests, self-reviews; commit per job-large.md" [label="no"];
    "Implementer implements, tests, self-reviews; commit per job-large.md" -> "Generate review package, dispatch task reviewer (./task-reviewer-prompt.md)";
    "Generate review package, dispatch task reviewer (./task-reviewer-prompt.md)" -> "Spec ✅ and quality approved?";
    "Spec ✅ and quality approved?" -> "Append completion to ledger, mark todo complete" [label="yes"];
    "Spec ✅ and quality approved?" -> "Fix loop: read references/fix-loop.md before every round" [label="no"];
    "Fix loop: read references/fix-loop.md before every round" -> "Append completion to ledger, mark todo complete" [label="addressed, or parked at the cap"];
    "Append completion to ledger, mark todo complete" -> "More tasks remain?";
    "More tasks remain?" -> "Dispatch implementer subagent (./implementer-prompt.md)" [label="yes"];
    "More tasks remain?" -> "End of the job: job-large.md" [label="no"];
}
```

## Setup

Ensure the work happens in an isolated workspace: use
[using-git-worktrees](../using-git-worktrees.md) to create one or verify the
existing one. Never start implementation on a main/master branch.

Keep the ledger as job-large.md's Log file section says.

- Each job owns a workspace: a directory in the scratchpad, such as
  `sdd/<job>/`, home to every artifact for THIS job: ledger, briefs,
  reports, review packages. Another job's directory is never yours to read
  or write.
- Check for this job's ledger at `<workspace>/progress.md`. If one exists,
  read [references/resuming.md](references/resuming.md) before anything
  else: it says whose ledger it is and where to resume.
- Create the ledger with its identity as the first line:
  `# SDD ledger — job: <one-line job description>`.

Write the approved design's task list and its binding requirements to the
ledger, and create a todo per task. The approved design and the user's
requests in this chat are the authority; conflicts resolve in the decision
order of code-me's SKILL.md section 5.

Before dispatching Task 1, read [references/preflight.md](references/preflight.md)
and run the conflict scan it describes. Its table and `Decision:` lines go in
the ledger.

## Model and Effort

Every subagent runs on the same model, and its role sets its effort. Name
both in every dispatch: an omitted one silently inherits the session's.

**Model.** Use the model the user named for the job, in the request or the
chat. Without one, use the model the user's global instructions set for
subagents. Without that, the maker of the session's model decides: the latest
Opus for Anthropic, the latest Astra for OpenAI, the latest Neon for Google;
take the newest model of that name the harness offers. For any other maker it
is the session's own model. When the harness cannot run a model the user
named, say so in one line and take the next rule down.

**Effort.** Use the effort the user named for the job, or else the one the
user's global instructions set for subagents, for every role. Without either,
the role sets it, `medium` or `high`, or the nearest level the model has:

- `medium`, the default: a mechanical implementation task (isolated
  functions, a complete spec, 1-2 files) and an integration or judgment task
  (several files that must fit together, pattern matching, debugging).
- `high`: an architecture or design task, one that needs design judgment or
  broad codebase understanding.

A review takes `high` for a risky diff, such as a subtle concurrency change,
and `medium` for any other.

On any other maker's model, every role runs at the session's own effort.

**One step up** raises a stuck subagent's effort to the next level the model
has, up to `high`, whichever rule set the first one. A subagent already at
`high` or above keeps its level. The fix loop's rounds 4-5 and a BLOCKED
re-dispatch take it.

**The call.** Dispatch through the subagent call that can carry both, and
set whichever of the two it lets you set: only the other stays the session's.

- When the session's own call cannot carry both and the harness offers
  another that can, use that one. T3 Code's `delegate_task` is one, with the
  model and the effort in `target` as `orchestrator_capabilities` lists them.
- In Antigravity with no such call, `invoke_subagent` takes a model tier in
  place of both, so the role picks the tier: `flash` for a mechanical task,
  `inherit` for any other `medium` role, `pro` for a `high` role.

## The Task Loop

**Small same-shape work:** when the task list holds several small edits of
the same kind across files, read [references/batching.md](references/batching.md)
before dispatching them.

Everything you paste into a dispatch prompt — and everything a subagent
prints back — stays resident in your context for the rest of the session
and is re-read on every later turn. Hand artifacts over as files.

**Waiting on dispatched subagents:** follow job-large.md's Waiting section.

### 1. Dispatch the implementer

Record BASE (`git rev-parse HEAD`) before dispatching — the review package
and fix-round diffs need it.

- **Task brief:** before dispatching an implementer, write the task's brief
  to `<workspace>/task-N-brief.md` with everything job-large.md's Brief
  section lists. Compose the dispatch so the brief stays the single source of
  requirements. Your dispatch should contain: (1) one line on where this
  task fits in the project; (2) the brief path, introduced as "read this
  first — it is your requirements, with the exact values to use verbatim";
  (3) interfaces and decisions from earlier tasks that the brief cannot
  know; (4) your resolution of any ambiguity you noticed in the brief;
  (5) the report-file path and report contract. Exact values (numbers,
  magic strings, signatures, test cases) appear only in the brief. Never
  make a subagent read the whole design or the ledger.
- **Report file:** name the implementer's report file after the brief
  (brief `…/task-N-brief.md` → report `…/task-N-report.md`) and put it in
  the dispatch prompt. What goes in the file and what comes back is
  job-large.md's Report contract.
- A dispatch prompt describes one task, not the session's history. Do not
  paste accumulated prior-task summaries ("state after Tasks 1-3") into
  later dispatches — a real session's dispatch hit 42k chars of which 99%
  was pasted history. A fresh subagent needs its task, the interfaces it
  touches, and the global constraints. Nothing else.
- The dispatch carries the subagent rule of job-large.md's Brief section.
- If an earlier task parked a finding in the area this task touches, carry
  a pointer to that ledger entry in the dispatch.
- Record the implementer's agent identity from the dispatch result: the
  fix round of job-large.md's Task review section resumes this agent.
- Dispatch in the order job-large.md's Task order sets: the contract task
  first and alone, then independent tasks at the same time on disjoint file
  sets.

Template: [implementer-prompt.md](implementer-prompt.md)

### 2. Handle the report

Implementer subagents report one of four statuses. Handle each appropriately:

**DONE:** Generate the review package as job-large.md's Task review section says (`bash scripts/review-package -C <worktree> BASE HEAD <workspace>/review-<base7>..<head7>.diff` by its absolute path, with the BASE you recorded), then dispatch the task reviewer with that path.

**Any other status** (DONE_WITH_CONCERNS, NEEDS_CONTEXT, BLOCKED): read
[references/handling-reports.md](references/handling-reports.md) and follow
it, every time you get one.

If the implementer asks questions — before starting or mid-task — answer
clearly and completely, provide additional context if needed, and don't
rush it into implementation.

### 3. Review the task

Per-task reviews are task-scoped gates. The broad review happens once, at the
final whole-branch review. Never skip the task review, and never accept a
report missing either of the two verdicts job-large.md's Task review
section names. Implementer self-review never replaces the task review; both
are needed.

- Hand the reviewer its diff as a file: the review package from step 2. The
  package never enters your own context, and the reviewer reads it in one
  Read call. Never dispatch a task reviewer without a diff file.
- **Reviewer inputs:** the files job-large.md's Task review section
  names, plus the global constraints that bind the task.
- The global-constraints block you hand the reviewer is its attention
  lens. Copy the binding requirements verbatim from the ledger's copy of the
  approved design and the user's requests: exact values, exact formats, and
  the stated relationships between components ("same layout as X", "matches
  Y"). The reviewer's template already carries the process rules (YAGNI,
  test hygiene, review method) — the constraints block is for what THIS
  job's design demands.
- Do not add open-ended directives like "check all uses" or "run race tests
  if useful" without a concrete, task-specific reason
- Do not ask a reviewer to re-run tests the implementer already ran on the
  same code — the implementer's report carries the test evidence
- Do not pre-judge findings for the reviewer — never instruct a reviewer to
  ignore or not flag a specific issue. If you believe a finding would be a
  false positive, let the reviewer raise it and adjudicate it in the review
  loop. If the prompt you are writing contains "do not flag," "don't treat X
  as a defect," "at most Minor," or "the design chose" — stop: you are
  pre-judging, usually to spare yourself a review loop.
If the reviewer reports "⚠️ Cannot verify from diff" items, read
[references/cannot-verify.md](references/cannot-verify.md) before you mark
the task complete.

Template: [task-reviewer-prompt.md](task-reviewer-prompt.md)

### 4. The fix loop

Label every finding as job-large.md's Task review section says,
including spec ❌ items and ⚠️ items you confirmed as real gaps. The loop
triggers when any finding is labeled Fix or Optional.

When it triggers, read [references/fix-loop.md](references/fix-loop.md) and
follow it. Read it again before every round, even if you read it earlier in
this session: it holds the breaker and the ledger line each round writes,
and your memory of it does not survive compaction.

### 5. Complete the task

When the review comes back clean — or every open finding is parked with a
`Decision:` line at the cap — append the completion line to the ledger in the same
message as your other bookkeeping:

- `Task <N>: complete (commits <base7>..<head7>, review clean)`
- `Task <N>: complete (commits <base7>..<head7>, <K> parked)` after a
  tripped breaker

Then mark the todo complete and move on. Never move to the next dependent
task while the review has open Fix or Optional findings that are
neither fixed nor parked with a `Decision:` line at the cap.

## Final Review

When every task is complete, follow job-large.md's End of the job section.

## Common Rationalizations

| Excuse | Reality |
|--------|---------|
| "Close enough on spec compliance" | Reviewer found spec gaps = not done. Fix or hit the cap and adjudicate — those are the only exits. |
| "I'll fix it myself, dispatching is overhead" | Controller fixes pollute your context and skip review. Resume the implementer. |
| "One more round will converge" | Past the cap, rounds don't converge — the failure is structural. Adjudicate and route. |
| "The reviewer will just find something new anyway" | Scoped re-reviews verify fixes; they cannot wander. New findings on untouched code go to the ledger, not the loop. |
| "This finding is obviously wrong, I'll drop it" | Label it Not needed with its reason, or adjudicate it at the cap; either way it is a ledger entry. Silent discards are forbidden. |
| "The fix was small, skip the re-review" | Unreviewed fixes are how regressions land. Every round ends with a scoped re-review. |
| "Reviews slow the loop down" | The loop without reviews is just unverified churn. Reviews are the loop's brakes and steering. |
