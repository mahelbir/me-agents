# AGENTS.md/CLAUDE.md files

How every AGENTS.md is written and kept — in any project. Apply these whenever you create or update one. The goal is
documentation that stays true as the code moves: durable, stateless, and cheap to load.

## Core principle

An AGENTS.md carries what a reader can't cheaply recover — the patterns and conventions the code follows — and points at
where the details live. It never restates what the code already owns. Every line is loaded into context on every run in
its scope, so each must earn its place: the bar isn't "is this true?" but "would a capable developer waste time without
it?".

## State the rule, not the rationale

Write the decision by itself. Cut the justification, the trade-off story, and the alternatives that lost — "Validate at
the route layer", never "handlers kept duplicating checks, so we validate at the route layer". Write one short clause of
reasoning only when the rule is unusable without it; never a sentence of background.

## Logic and signposts, never code

Describe the durable shape; never transcribe volatile, code-derived specifics — whether in a fenced block, in backticks,
or woven into a sentence:

- function, class or method bodies — even trimmed down to a signature
- signatures and call shapes — positional `fn(a, b)` and destructured `fn({ a, b })` alike; the argument list is the
  volatile part, not the parentheses. An empty `fn()` is the same habit with the arguments dropped — write the bare
  name instead
- response/return shapes (`{ success, message, data }`), and type / interface / enum / DTO / schema bodies
- magic values — timeouts, ports, thresholds, retry counts, enum and literal values
- names the code owns — model fields, columns, route paths, status/error codes, env-var names
- line numbers and `file:line` references

Naming a function, class or module is fine — transcribing what you pass it is not. Name the thing and its role; if the
exact arguments matter, point at where it is defined rather than copy them. A
durable decision is welcome ("Auth: JWT HS256, token in the `Authorization: Bearer` header"); a call that the next
parameter breaks (`login(email, password)`) is not. Rewording a signature into prose that lists the same arguments is
not a fix — say what the thing *does*.

## Stateless, not a changelog

The file describes the project *as it is*, in a way that stays true as the code moves — never a snapshot of this moment
or a log of how it got here.

- No counts, tallies, or usage claims: "used in 3 places", "11 handlers", "`func` is never called", or a list of the
  files a directory holds right now. Each is falsified by the next add, delete, or new caller.
- No count announcing a list you are about to write: "Three rules keep this honest:", "## Two kinds live here", "Two
  vocabularies, one per module". The list follows anyway, so the number carries nothing and the next entry silently
  falsifies it — worst in a heading, where it is most visible and least likely to be revised. A number that is part of
  the thing itself ("a two-step handshake", "both apps must agree") is not a count.
- No accretion: don't append "now we also do X" each session. Revise the picture to match how the project now works —
  the file should read the same on its fiftieth update as its first.

Keep the durable rule; drop the number. A genuine dead-code note belongs in a TODO or issue.

## Point at files — and mind the @ mechanic

A bare `@path` (no backticks) is a real *import*: agent loads that file's full contents into context every session.
Backticks make the same text an inert literal. So route each reference by whether you want it loaded:

- **Manifest/config** whose general info is worth having on hand → import it bare (written `@package.json`,
  `@.env.example`, `@tsconfig.json`, no backticks). If such an import is broken (a relative path that resolves to
  nothing), repair the path — a working import, not a downgrade to a pointer.
- **Code / source location** → a plain backticked path, opened on demand (`src/core/base-service.ts`). Never a bare
  `@` — importing a source file every session is wasteful.
- **Not a file** (npm package, CSS at-rule, path alias) → a backticked literal (`@tanstack/react-form`, `@layer`), so
  the `@` never triggers an import.
- **A directory** → never a bare `@`. An import loads one file; a folder path loads nothing. Import the specific file
  inside it, or point at the folder in backticks.

Never inline what a file already holds — a manifest's scripts, a template's env-var names, a route table, lint rules.
Point at the file and let it answer "what exactly is in there?".

## Keep it lean (~200-line target)

Aim for about 200 lines per file — a target, not a hard limit. Agent loads a AGENTS.md in full at any length, so nothing
is truncated; longer files just cost more context and dilute adherence. Let a file run longer when its content earns it,
and never cut valid content only to hit the number. Prefer a pointer to a paragraph, one line to three, and fold a new
fact into an existing bullet rather than opening a section for it.

## Root vs nested

A root AGENTS.md carries project-wide context; a nested one carries only what is locally true for its subtree. Never
state the same fact in both — two copies drift and neither stays authoritative. A fact that holds everywhere belongs at
the root; a detail true for one directory belongs down in it.

## What not to add

Obvious things the code already says, generic best practices that fit any project, one-off fixes (that's what git
history is for), and verbose explanations of general knowledge the model already has. AGENTS.md stays in English
regardless of the project's user-facing language. Don't add every change to AGENTS.md file.
