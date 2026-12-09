# The Pre-flight Scan

Part of subagent-driven-development. Run it once, before dispatching Task 1.

Before dispatching Task 1, scan the task list once for conflicts, writing
down what you checked as you check it:

- tasks that contradict each other or the approved design's binding requirements
- anything the design explicitly mandates that the review rubric treats as a
  defect (a test that asserts nothing, verbatim duplication of a logic block)
- tasks meant to run at the same time whose file sets overlap

The scan's output is a table, not a verdict. One row for every pair of tasks
that share a file or an interface: the two tasks, what one produces against
what the other consumes, and what you found. One row for every task: whether
its own text agrees with itself — the tests it specifies against the code it
specifies, the files it creates against the files it later touches. "The scan
is clean" without those rows is not a scan you ran.

Write the table to the ledger. Decide everything you find before execution
begins — each finding against the design text that mandates it — and record
each decision as a `Decision:` line in the ledger. If the scan is clean, proceed
without comment. Decide each conflict it surfaces in the decision order of
code-me's SKILL.md section 5, record the `Decision:` line beside its row, and
dispatch Task 1. The review loop remains the net for conflicts that only
emerge from implementation.
