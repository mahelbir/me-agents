# Review changes

Review the change read-only, at the depth named with this prompt. Report
concrete problems introduced or made worse by the change that the author
would likely fix. Prioritise correctness, security, concurrency and
performance.

## Check the change

- **Wrong lines.** For each changed line, ask what input, state or timing
  makes it wrong: an inverted condition, an off-by-one, a null access, a
  missing `await`, a swallowed error, a broken edge case.
- **Removed behaviour.** When a deletion or replacement drops a guard,
  error path or side effect, check where the new code preserves it.
  Flag a loss only if the behaviour is still required.
- **Affected callers.** When a function's inputs, return value, errors or
  timing change, trace the affected calls. Show which caller still depends
  on the old contract and how it fails.
- **Project rules.** Read the instruction files that govern each changed
  path: `AGENTS.md`, `CLAUDE.md` and their `.local` variants in any letter
  case. Apply the most specific one and cite the rule's file and line for a
  violation.
- **Simpler code.** Name a change that makes the changed code simpler or
  clearer without adding scope.

## Depth

- **standard:** Review by reading alone: run no tests, builds or scripts.
  Read the whole diff once. Open other code and tests only to confirm a
  failure you suspect.
- **deep:** Read the whole function around every changed hunk. Find where
  the new code preserves the behaviour of every deleted line. Trace every
  caller of every changed function. Then read the diff once more for
  problems your list still lacks.

## Return findings

Return every problem whose trigger you can state. Check for existing
safeguards and intentional changes. Leave out unrelated defects and style
preferences. Keep looking after the first bug.

Use one short bullet per distinct issue, most severe first. Give the
changed `file:line`, the trigger, the impact and the smallest fix. For
simpler code, give the `file:line` and the change. Merge repeats with the
same cause and remedy. If the review is complete and nothing qualifies,
return `No findings.` If blocked, name the gap.
