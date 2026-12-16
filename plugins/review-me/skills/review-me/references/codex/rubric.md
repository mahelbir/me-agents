# Review changes

Adapted from OpenAI Codex by review-me. See [NOTICE](NOTICE).

Read the whole diff once. Report concrete problems introduced or made worse
by the change that the author would likely fix. Prioritise correctness,
security, performance and maintainability.

## Check the change

- **Removed behaviour.** When a deletion or replacement drops a guard,
  error path or side effect, check where the new code preserves it.
  Flag a loss only if the behaviour is still required.
- **Affected callers.** When a function's inputs, return value, errors or
  timing change, trace the affected calls. Show which caller still depends
  on the old contract and how it fails.
- **Project rules.** Apply the most specific instructions for each changed
  path, including `AGENTS.md`, `CLAUDE.md` and their `.local` variants in any
  letter case. Cite the rule's file and line for a violation.

Read surrounding code and tests only as needed to confirm a failure.
Check for existing safeguards and intentional changes. Skip speculation,
unrelated defects and style preferences. Keep looking after the first bug.

## Return findings

Use one short bullet per distinct issue, most severe first. Give the
changed `file:line`, the trigger, the impact and the smallest fix.
Merge repeats with the same cause and remedy. If the review is complete
and nothing qualifies, return `No findings.` If blocked, name the gap.
