# Resuming From an Existing Ledger

Part of subagent-driven-development. This job's workspace already has a
ledger at `<workspace>/progress.md`.

If the ledger's first line names your job, tasks with a `Task <N>:
complete` line are DONE — do not re-dispatch them; resume at the first
task without one. A task whose last line is a fix round is mid-loop:
resume the loop at the next round. A ledger whose first line names a
different job is another job's progress: leave it in place and start your
own, fresh.
