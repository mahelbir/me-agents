# The Fix Loop

Part of subagent-driven-development. The task review left a finding you
labeled Fix or Optional.

Before the loop starts, two routes leave it immediately:

- Record findings labeled Not needed in the ledger with their reason as you
  go (`Task <N>: Not needed: <one-liner> — <reason>`). They never enter the
  loop, and they stay out of the chat, as code-me's SKILL.md section 8 says.
- A finding labeled design-mandated — or any finding that conflicts with
  what the approved design requires — is yours to decide: weigh the finding
  against the design text in the decision order of code-me's SKILL.md
  section 5, and ledger the `Decision:` line before you act on it. Do not
  dismiss the finding because the design mandates it, and do not dispatch a
  fix that contradicts the design without a recorded `Decision:` line.
Everything else enters the loop. A fix round is one fix dispatch plus one
scoped re-review, up to the round cap of job-large.md's Task review section:

**Rounds 1-3 — resume the original implementer**, as job-large.md's Task
review section says, and send it the open findings verbatim. If your
harness cannot send another message to a live subagent,
dispatch a fresh implementer carrying the brief path, the report-file path,
and the findings — the report file is the persistent memory either way.

**Rounds 4-5 — dispatch a fresh implementer one step up** (per
subagent-driven-development.md's Model Selection), with the brief path, the report-file path, the open
findings, and this framing: "A prior implementer attempted this task
[N] times; you own it now. Read the report file for what was tried." A loop
that survives three resumes usually means the implementer cannot see its
own problem — fresh eyes and a capability bump in one move.

**Every round, either way:** the implementer fixes, re-runs the tests
covering the amended code, appends its fix report to the same report file,
and returns the short contract. Before re-dispatching the reviewer, confirm
the fix report contains the covering tests, the command run, and the
output; dispatch the re-review once all three are present. Name the
covering test files in the fix message — a one-line fix does not need the
whole suite.

**The re-review** covers what job-large.md's Task review section says.
Run `bash scripts/review-package -C <worktree> FIX_BASE HEAD <file>`
by its absolute path, where FIX_BASE is the head the previous review saw, and dispatch
[re-review-prompt.md](../re-review-prompt.md) with the findings list, the
brief, the report file, and the diff path. The re-reviewer verdicts
each finding ADDRESSED or NOT ADDRESSED. New breakage you label Fix or Optional joins the open
findings list. Out-of-scope observations go to the ledger as
`Task <N>: deferred: <one-liner>` — they never extend the loop, and the
list goes to review-me as a note at the end of the job.

**After each round,** append to the ledger:
`Task <N>: fix round <R>/5 (<X> addressed, <Y> open — <finding one-liners>; commits <a7>..<b7>)`

Never fix findings yourself in the controller session — your context stays
clean for coordination, and controller fixes skip review.

**The breaker.** When the last round job-large.md allows still leaves findings
open, stop dispatching. Adjudicate each open finding yourself — you hold the design and
the cross-task context the reviewer lacks:

- **The reviewer is wrong, or the point is contestable:** park it —
  `Task <N>: parked — <finding> — Decision: <why the code stands>`. The final
  review sees both sides.
- **Real, but nothing downstream builds on it:** park it the same way, with
  a `Decision:` that says it's real and deferred.
- **Real and load-bearing** — a later task builds on it, or it reveals a
  design defect: decide the smallest change that unblocks the dependent work,
  ledger it as `Task <N>: Decision: <finding> — <what you decided and why>`,
  and carry it into the next task's dispatch. Parking a structural failure
  silently lets every dependent task build on it. Stop only when the defect
  leaves every path forward a guess.

Adjudicate only at the cap. Adjudicating earlier to end a loop is
pre-judging with a different name. Every adjudication is a ledger entry —
a silent discard is forbidden.
