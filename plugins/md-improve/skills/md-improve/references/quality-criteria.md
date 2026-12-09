# AGENTS.md Quality Criteria

Read this during Phase 2 to score each discovered file, against the rules in `agents-md.md`. The point
allocation exists so two runs on the same unchanged file land on the same number — a score that drifts between sessions
tells the user nothing.

## Scoring Rubric (100 points)

Four criteria carry 20 points each and two carry 10, which is what "High" and "Medium" weight mean in practice.

| Criterion            | Points | Question it answers                             |
|----------------------|--------|-------------------------------------------------|
| Commands/workflows   | 20     | Are build, test, dev, lint commands documented? |
| Architecture clarity | 20     | Is directory structure and purpose clear?       |
| Currency             | 20     | Does documentation match actual project state?  |
| Actionability        | 20     | Can a developer act on this immediately?        |
| Non-obvious patterns | 10     | Are gotchas and quirks documented?              |
| Conciseness          | 10     | Is it dense without being verbose?              |

### 1. Commands/Workflows (20)

- **20** — every command needed to work in this scope is present with enough context to pick the right one, and the
  development workflow is clear
- **15** — most commands present, some missing context (e.g. a build command with no note on dev vs prod)
- **10** — basic commands only, no sense of workflow
- **5** — a few commands, obvious ones missing
- **0** — no commands documented

### 2. Architecture Clarity (20)

- **20** — a reader can find anything: key directories explained, module relationships documented, entry points
  identified, data flow described where it isn't obvious
- **15** — good structure overview, minor gaps
- **10** — a bare directory listing with no purposes attached
- **5** — vague or incomplete
- **0** — no architecture information

### 3. Currency & Statelessness (20)

Scores whether the file is accurate *and written to stay accurate* — stateless, carrying no snapshot of the current
moment (counts, tallies, enumerated file lists) and no changelog accretion.

- **20** — matches the codebase as it is now (commands work, every referenced path exists, the stack is accurate) and
  is stateless: no "used in N places" counts, no enumerated current-file lists, no "Recent Changes" log — it reads the
  same on its fiftieth update as its first
- **15** — mostly current and stateless, minor staleness or a stray count
- **10** — several outdated references, or stateful snapshots that are already drifting
- **5** — significant drift; a reader following it would be misled
- **0** — severely outdated, or a running changelog

### 4. Actionability (20)

- **20** — instructions are executable: commands copy-paste cleanly, steps are concrete, paths are real
- **15** — mostly actionable, a few instructions need interpretation
- **10** — a mix of concrete and vague
- **5** — mostly aspirational statements
- **0** — vague or theoretical throughout

### 5. Non-Obvious Patterns (10)

- **10** — the things that would cost a newcomer an afternoon are written down as rules: gotchas, ordering
  dependencies, workarounds, and whatever is unusual about this project
- **7** — some patterns documented
- **4** — minimal
- **0** — none

### 6. Conciseness (10)

This criterion measures density, line by line; a file dense the whole way through scores 10 at any length. When
padding costs points, the fix is usually inlined content that belongs behind an `@` import or a pointer.

- **10** — every line earns its place; rules stand alone, no filler, no rationale prose, no redundancy with what the
  code already says
- **7** — mostly tight but padded in places
- **4** — verbose or padded across much of the file
- **0** — mostly filler or restates the obvious

## Grade Scale

- **A (90-100)** — comprehensive, current, actionable
- **B (70-89)** — good coverage, minor gaps
- **C (50-69)** — basic info, missing key sections
- **D (30-49)** — sparse or outdated
- **F (0-29)** — missing or severely outdated

## Scoring Nested and Local Files

Score each file against its own scope. A nested file covering one service shouldn't be marked down for omitting
project-wide commands the root already documents — for that file, the criteria apply to its subtree. Judge it on
whether someone working in that directory gets what they need there. A file inside `.claude/` or `.agents/` is scored
as the file for the directory that holds that folder.

Nested files get one extra check the root doesn't: does it say anything the root already says? Redundant content is a
real defect — the two copies drift and a future reader can't tell which is authoritative — so let it pull the
Conciseness score down, and note the specific duplicated lines in the report.

A `.local.md` file's scope is its owner: machine-specific paths, sandbox URLs, preferred test data, personal workflow.
Score it on whether that owner gets what they need, with commands and architecture left to the shared file. Its
redundancy check runs against the shared file covering the same directory, and a line true for the whole team counts
as misplaced there — note it as a move to the shared file.

## Assessment Process

1. Read the file completely, at its edit target from Phase 1, and note its line count for the report.
2. Cross-reference it against the actual codebase rather than taking it at its word:
   - do the paths and files it names still exist?
   - are the documented commands actually defined in the manifest or task runner?
   - does the described architecture match the current tree?
3. Score each criterion, sum, assign a grade.
4. List the specific issues found — a score without the evidence behind it isn't actionable.

## Red Flags

These are the recurring defects worth checking for explicitly, because each one actively misleads rather than merely
omitting:

- Commands that would fail today — wrong paths, renamed scripts, missing prerequisites
- References to files or directories that were deleted or moved
- Outdated framework or runtime versions
- Content inlined that should be an `@` reference: dependency lists, env var names, model fields, route tables, lint
  rules, CI steps. See `update-guidelines.md` for the full rule.
- A bare `@` on a directory (`@docs/`, `@.reference/`) — it resolves to nothing and loads nothing; import the files by
  name or backtick the path
- Rationale prose — a rule wrapped in its justification, the problem it solved, the trade-off weighed, or the
  alternatives that lost; strike the reason and check whether the line still tells the reader what to do
- Stateful snapshots or changelog accretion — "used in N places", enumerated lists of a directory's current files, a
  "Recent Changes" section; the file should read the same on its fiftieth update as its first
- A section heading with no body under it — leftover scaffolding (`## Gotchas` with nothing beneath); remove the
  heading or fill it
- The same fact stated in both the root and a nested file
- Generic best practices that would apply to any project
- Template boilerplate that was never customized
- `TODO` items left from a previous update
