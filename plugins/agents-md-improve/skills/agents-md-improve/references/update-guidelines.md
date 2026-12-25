# Update Guidelines

**The rules for what belongs in one of these files live in `agents-md.md`. Read that first — it is the
authority, and it is not restated here.** This file covers only what an audit adds on top: which file owns a change,
whether a change is worth an update at all, how to keep additions lean, worked examples of the
guide's rules, how to word a line, and how to edit without disturbing what is already there.

## Routing a Change

For each significant change, decide which file owns it: the nearest ancestor AGENTS.md that covers the changed path.
A new pattern inside `services/worker/` belongs in `services/worker/AGENTS.md` if one exists; it only reaches the root
if it changes something project-wide. When a nested file exists but the change is architectural enough to matter to
anyone in the repo, the root gets a pointer, not a copy.

A file inside `.claude/` or `.agents/` covers the directory that holds that folder, the same as a file beside it. When
more than one shared file covers a directory, route to the one that already holds the related content.

A `.local.md` file receives only facts personal to its owner. Anything true for the whole team goes to the shared file,
even when the session touched only the local one.

Don't create new AGENTS.md files. Update the ones that exist; if a subtree looks like it would benefit from its own,
say so in the report and let the user decide.

## When an Update Is Warranted

Update only for changes that affect how the project works at a high level:

- New architectural layers, modules, or directories with a distinct purpose
- A new or changed command the manifest cannot explain: which job it fits, what must run before it
- New reusable base classes, mixins, or helper methods that other code inherits
- New validation, authentication, or authorization patterns
- New background job, script, or worker patterns
- New response formats or API conventions
- New database patterns — migrations, seeders, model associations — or schema changes that affect the architecture
- Key dependencies or frameworks added or removed
- New integration patterns (APIs, external services)

Judging this well requires knowing the project: read the existing code and documentation to understand the stack before
deciding whether something is new. Never update for trivial changes — bug fixes, small tweaks, variable renames. The
test is whether the change introduces a new *pattern* or repeats an existing one: adding another CRUD endpoint that
follows an established convention needs nothing, while the first WebSocket endpoint or a new middleware layer does.

If unsure whether a change warrants an update, err on the side of not updating. When a change does warrant one,
*revise* the picture so it matches how the project now works — don't append a note that it changed.

## Keeping Additions Lean

The guide's ~200-line target shapes how new lines are written:

- **Match the cost to the value.** A new architectural layer can justify five lines. A convention that follows an
  existing one usually justifies none — the bar applies to each line, not to the change.
- **Fold into what's there.** Extending an existing bullet or table row is nearly always cheaper, and reads better,
  than opening a new section for one fact.
- **Push local detail down.** When the root is tight and the fact is only true for one subtree, a nested file that
  already exists is the right home for it.

Removals follow **Only defects drive removals** in `SKILL.md`. Fixing a defect is a normal edit: inlined content that
belongs behind a reference, a stale section, prose that restates the code all get corrected in Phase 6, and the file
getting shorter is a side effect. Valid content that is merely bulky stays where it is, unmentioned.

## Worked Examples

Illustrations of the guide's rules. When an example and the guide disagree, the guide wins.

### Worth adding

```markdown
## Gotchas

- Tests must run sequentially (`--runInBand`) — they share a database
- `yarn.lock` is authoritative; delete `node_modules` if deps mismatch
```

```markdown
The `auth` module requires `crypto` to be initialized first — import order in `src/bootstrap.ts` matters.
```

```markdown
- `NEXT_PUBLIC_*` vars are baked in at build time, not read at runtime
- Redis connection needs the `?family=0` suffix for IPv6
```

Each carries something a reader cannot recover by opening one file.

### Not worth adding

| Wrong | Why it fails |
|-------|--------------|
| "The `UserService` class handles user operations." | The name already says it |
| "Always write tests for new features." | Applies to every repo |
| "We fixed a bug where the login button didn't work." | Not a pattern — that's git history |
| Three paragraphs explaining what a JWT is | General knowledge; only the project's choice earns lines |

### Reason kept, backstory cut

- **Wrong** (backstory): "Because each page hand-rolled its own loading state and kept forgetting the paused case, and
  because we did not want a third copy of that logic, every list screen now goes through the shared query boundary."
- **Right** (rule and reason): "Every list screen goes through the shared query boundary, which owns the loading, error
  and paused states."
- **Right** (reason as a warning): "Do not give such a folder an `index.js`, because autoload treats a directory that
  has one as a single plugin."

An existing line keeps its reason clause while the reason is still true; only the backstory around it goes.

### Signatures, cut back to the role

- **Wrong** (signature): `useAppForm({defaultValues, schema, mutation})`
- **Wrong** (same list, reworded): "`useAppForm` takes `defaultValues`, `schema`, and `mutation`"
- **Right** (role): "`useAppForm` binds a validation schema and a submit mutation into the form — see its definition
  for the exact options."

If renaming or reordering a parameter would falsify the line, it is transcribing a signature.

### Snapshots, restated as rules

- **Wrong** (enumerated): "`components/common/` holds `icon-button`, `link-button`, `page-header`, … (eleven files)"
- **Right** (pattern + pointer): "shared, non-feature components live in `components/common/` — one concern per file"
- **Wrong** (count carrying backstory): "three pages hand-rolled `isPending` and each forgot the paused state"
- **Right** (rule alone): "list screens take their loading and error states from the shared query boundary"

If adding or deleting a file, or wiring up one more caller, would falsify the line, it is a snapshot.

### Signposts

- **Wrong** (manifest imported): "Scripts: @package.json"
- **Wrong** (manifest restated): "`npm run dev` starts the dev server, `npm run lint` runs the linter"
- **Right** (what the manifest cannot say): "Run `db:seed` before `test:e2e`, because the end-to-end suite reads the
  seeded rows."
- **Right** (code pointer): "Base service: `src/core/base-service.ts` — constructor injection for the DB handle, one
  entry point per service."

A broken bare import of instruction text is repaired, never downgraded to a pointer: inside `apps/api/CLAUDE.md`,
`@apps/api/AGENTS.md` resolves relative to the file to a nonexistent nested path — fix it to `@AGENTS.md`.

## Wording a Line

Every new or rewritten line follows these rules; every other line stays as it is.

### Pointers

A line that names a doc or file is a pointer, and its wording decides when the agent opens the target.

- Say what the target is and name each distinct case that should send the agent there.
- Front-load the word that triggers the reach.
- Give each case one trigger. Synonyms for one case collapse into one.
- Cut whatever the target already says about itself.
- A must-read target behind a weak pointer is a wording bug: sharpen the pointer.

### Placement

- **Co-location** — put a new line beside its concept, so the concept's definition, rules, and caveats sit under one
  heading and reading one brings the others.
- **Disclosure** — inline what every path through the file needs; point at an existing file for what only some paths
  reach.
- **One meaning, one place** — fold a meaning already stated in the file into that line, so changing the behavior stays
  a one-place edit.

### Steps

A line that prescribes a procedure ends on a **completion criterion**, the condition that tells the agent the work is
done. The strongest criteria are checkable and exhaustive.

- **Clarity** — the agent can tell done from not-done. A vague bound ("understanding reached") invites premature
  completion.
- **Demand** — "every modified model accounted for" forces legwork where "produce a change list" does not.

### Leading Words

A leading word is a compact concept the model already knows and thinks with (_lesson_, _fog of war_, _tracer bullets_).
Repeated as a token, it anchors a region of behavior in the fewest tokens.

- Collapse a triad or a sentence-long gesture into one word: "fast, deterministic, low-overhead" becomes _tight_.
- Reach for an existing word first. A coined word recruits no priors and must pay for its own definition.
- Repeat the token on purpose, and the meaning never.

### Positive Phrasing

State the target behavior, because a prohibition keeps the banned behavior active in the agent's attention. A
prohibition earns its line only as a hard guardrail with no positive form, paired with the positive target.

### No-ops

Test each sentence: does it change behavior versus the model's default? A sentence that fails goes whole, rather than
losing a few words. A leading word too weak to beat the default (_be thorough_) takes a stronger word (_relentless_).

## Preserving the File While Editing

Apply edits to the `EDIT TARGET:` path from Phase 1, never through a symlink.

Each file keeps its own conventions; don't homogenize them across the tree. A nested file written in terse bullets
shouldn't drift toward the root file's prose just because both were touched in the same run. Preserve:

- **Section order** — keep existing sections where they are. New sections go at the most logical position relative to
  the existing ones.
- **Heading hierarchy** — match existing levels. If Architecture uses `###` subsections, new subsections under it do
  too.
- **Formatting conventions** — bullets stay bullets, code blocks stay code blocks, indentation style is matched.
- **Content density** — match the level of detail around the edit. A 20-line addition next to 2-line sections reads as
  a foreign object.

Use the Edit tool for targeted changes rather than rewriting the whole file. Rewrites are where content silently gets
dropped or reordered, and the user reviewing the IDE prompt can't spot an omission the way they can spot an addition.
