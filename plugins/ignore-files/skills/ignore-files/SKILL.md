---
name: ignore-files
description: Generate or update a project's .gitignore, .dockerignore and .prettierignore from github/gitignore and Toptal gitignore.io templates and its own Docker and Prettier lists, with a script that detects the stack from file names and merges with the existing files. Use when the user asks, in any language, to create, generate, refresh, clean up or fix a .gitignore, .dockerignore or .prettierignore (one or more), or wants ignore rules for a new or existing repo, a Docker build context, Prettier, IDE or AI-agent files.
allowed-tools: Skill
---

# Ignore files

One script builds all three files: it detects the stack from file names, downloads github/gitignore fresh, adds the Toptal extras frozen in `data/toptal/`, and merges the result with what the project already has. Work only from the script's JSON: it has already read the project and the templates, so your part is the target, the questions and relaying the report.

## File shape

`.gitignore` and `.dockerignore` hold the same five blocks, set apart by blank lines: the managed rules under the header, the project lines, the guard, the override lines, and, once the user has chosen a local folder, the closing guard. `.gitignore`:

```
# ignore-files: linux,macos,windows,jetbrains+all,dotenv,node
<templates, *.local.*>

<AI-agent local rules>

<chosen AI work lists>

# ignore-files: project
<project lines>

# ignore-files: guard
<secrets>

<placeholder re-includes such as !**/*.example>

# ignore-files: project
<override lines>

# ignore-files: guard
<chosen local folders such as **/.reference>
```

`.dockerignore` uses Docker's own lists, and its guard holds more, because in Docker a `!` line brings files back even from an ignored folder such as `node_modules` or `.git`, which git never does:

```
# ignore-files: linux,macos,windows,jetbrains+all,dotenv,node
<VCS, CI, OS, IDE, language, build, log, test, lint and doc rules, *.local.*>

<AI-agent config rules>

<AI-agent local rules>

<AI work lists of found or chosen tools>

# ignore-files: project
<the .gitignore project lines in Docker syntax, then Docker-only project lines>

# ignore-files: guard
<! lines for paths a Dockerfile COPY needs>

<secrets>

<placeholder re-includes>

<dependency and VCS folder contents, such as **/node_modules/**>

# ignore-files: project
<Docker-only override lines>

# ignore-files: guard
<chosen local folders>
```

`.prettierignore` has no guard and no override lines:

```
# ignore-files: prettier
<lock files>

<build output>

<vendored code>

<generated code>

<AI-agent config rules>

# ignore-files: project
<project lines>
```

Prettier 3 also reads `.gitignore` when run from the project root.
The managed `.prettierignore` rules keep Prettier from reformatting files that
tools rewrite, vendored code and shared agent instructions such as `AGENTS.md`.
Add a project line such as `!AGENTS.md` to let Prettier format that file.

The last match wins. The guard follows the project lines, so no project line brings a secret or a file inside `node_modules` back, and a project line such as `/storage/*/*` still leaves a `settings.example.json` there in git and in the build context. Override lines follow the guard and beat it. The closing guard beats every line in the file.

- The **closing guard** holds the **local folders**: folders the user chose to keep on this machine alone, such as `.reference` with its cloned repositories or `/data` with a Docker volume. Its lines keep them out of git and the build context. A leading slash limits a folder to the project root, so `/data` leaves `src/data` alone; without one, the name counts at any depth. The lines have no trailing slash, so they cover a symlink too. While a folder is chosen, a run drops every other line about it, a `!` line included; a folder nobody chose keeps the lines the user wrote for it. A line that a tool appended below the closing guard moves up to the override lines, unless it reads like a local folder, such as `/coverage`: then the plan offers it as one.
- The **managed** blocks, the header rules and both guards, are rebuilt on every run from the keys in the first line and, in `.dockerignore`, from the Dockerfiles. Custom rules belong in the project or override lines.
- **Project lines** survive every run as written. The `.gitignore` project lines open the `.dockerignore` project block in Docker syntax, so both files keep the same project paths out; the rest of that block is Docker-only.
- **Override lines** survive every run as written and hold the rules that must beat the guard, such as `!/.env.test` for a committed test file without secrets. A project line that brings a secret back moves here on the next run. `.gitignore` override lines never reach `.dockerignore`.
- On a first run over a hand-made or gitignore.io file, lines the templates already cover and lines in `data/retired.txt` are dropped; every other rule becomes a project line, and comments go.

`.gitignore` and `.dockerignore` always include the linux, macos, windows and
dotenv templates, the secrets list, `*.local.*`, the `!**/*.example`-style
re-includes and `data/agents/local.txt`.
`.dockerignore` and `.prettierignore` always share `data/agents/config.txt`.

An **AI work list** in `data/agents/work/` holds the plans, specs or memory an AI tool writes into the repo, such as `/docs/superpowers/`. Teams split on committing them, so `.gitignore` gets one only when the user picks its key; `.dockerignore` gets it once the plan finds the tool or the user picks the key.

## Steps

`<skill>` below is this skill's base directory.

1. **Target.** `--target` takes `git`, `docker` and `prettier`, joined with commas. `git` is always in, unless the request wants another file alone. The request settles `docker` and `prettier` when it asks for that file or rules it out; a request that only names `.gitignore` leaves both open, and the files question in step 3 decides what is open.
2. **Plan.** Run `node <skill>/scripts/ignore-files.mjs plan` in the project, or add `--root <dir>`. The script works on the files as they are on disk: a missing file is built fresh, with no project lines, and git history is never a source, so leave a deleted file deleted until `apply` writes the new one. Done when you hold its JSON: `detectedKeys` with evidence, `previousKeys` read from the existing files, `ideOptions`, `agentOptions`, `localFolderOptions`, `prettier`, `dockerfiles`, `composeFiles`, `nestedIgnoreFiles`.
3. **Questions.** Ask them all in one call: the files question when step 1 left `.dockerignore` or `.prettierignore` open, and the AI work question, the IDE question and the local folder question on every run. When the request wants `.prettierignore` alone, no question applies: go to step 4. Done when the user answered each.
   - **Files question**: one multi-select question on which files to write beside `.gitignore`, whose text says that `.gitignore` is written anyway. Its options are `.dockerignore` and `.prettierignore`, each only when step 1 left it open, then "no other file". Both are offered even when the project shows no sign of them; mark only a detected one recommended. `.dockerignore` is detected by a `dockerfiles` or `composeFiles` entry, `.prettierignore` by `prettier.evidence`, and either one by a `files` state other than `missing`. Each file's description names that evidence or says there is none, and says whether the file is created or updated. For `.prettierignore`, mention that Prettier skips lock files, generated code and agent configuration files.
   - **AI work question**: one multi-select question, asked even when no tool was found, that says git keeps these files unless the user picks the key, and marks none as recommended. The first of its four options is "all except spec-kit": pass `--agents all`, and `--remove <keys>` for any the user wants left out. The second is always `spec-kit`, because its `/specs/` is also a common name for a hand-written folder, so `all` leaves it out; picked together, the two are `--agents all,spec-kit`. Each option from the second on is a key with the `lines` it adds to `.gitignore`. Fill the last two with the other `agentOptions` that have `evidence` or `isPrevious`, then the rest in list order, which runs most used first, and name every other key in the question text, so a free-text answer can pick it.
   - **IDE question**: `jetbrains+all` and `visualstudiocode` are in by default, so `--ide` takes both plus the picked keys, minus any the user rejects. Ask one multi-select question on which other IDEs the project needs, and say in its text that these two are added anyway and that a free-text answer can drop either. The first of its four options is "no other IDE"; fill the rest with the other `ideOptions`, those with `evidence` first, then with `vim`, `zed` and `sublimetext`, and name any `ideOptions` left over in the question text. Mark the options with `evidence` or `isPrevious` recommended, or "no other IDE" when there are none. A free-text answer can also name an IDE the list left out: turn it into its lowercase template key (`vim`, `emacs`, `zed`, `netbeans`, `eclipse` or a JetBrains variant such as `webstorm+all`) and pass it with the others; preview rejects an unknown key and lists close ones.
   - **Local folder question**: one multi-select question on whether the project has a folder that must stay on this machine alone, whose text says that a chosen folder closes both files, so no other line can bring anything inside it back, and that a free-text answer can name any other folder. Its options are the `localFolderOptions`, those with `evidence` first, then "no such folder"; name any that do not fit in the question text. Explain `.reference` in its description, as few people know the name: a folder of cloned repositories or captures kept only for reading. An option whose `evidence` is a Compose file is a Docker volume: a folder the containers write to, with no file in git. Mark the options with `evidence` or `isPrevious` recommended, or "no such folder" when there are none. Pass the picked folders as `--local-folders`, joined with commas and with the leading slash of each key kept. Write a folder from a free-text answer with a leading slash as well, unless the user means every folder of that name.
4. **Preview.** Run `node <skill>/scripts/ignore-files.mjs preview --target <targets> --ide <keys|none> --agents <keys|all|none> --local-folders <folders|none>`; `--target prettier` alone takes none of the last three flags. Each run passes the full choice: a key or a local folder from a past run that the user did not pick again leaves the file. Add `--add <keys>` for templates the user named and `--remove <keys>` for ones they reject; keys are lowercase github/gitignore or Toptal names such as `terraform`, `c++`, `jetbrains+iml`. Show the user the keys, each file's added and removed counts, with the telling lines of an update, `projectLineCount`, `warnings`, `dockerReincludes`, `trackedIgnored` and `prettierSkipped`, and name any `nestedIgnoreFiles` from the plan: the script writes only the root files and leaves those as they are. `prettierSkipped` lists the tracked files Prettier will leave alone; point out each one that people write by hand, such as a hand-kept `CHANGELOG.md`, and ask within the approval whether to give it back to Prettier; a plain approval leaves it skipped. Done when the user approves; on a change request, preview again with the new flags.
5. **Apply.** Run `apply` with exactly the preview's flags. For each file the user gave back to Prettier, add a `!` line to the project lines of `.prettierignore`; for a file inside a listed folder, give the folder back, such as `!/src/generated/`. Then run the preview once more. Done when `written` lists the files and `prettierSkipped` holds none that the user gave back.
6. **Tracked files.** When `trackedIgnored.count` is above zero, tell the user git keeps tracking those files until they leave the index, and offer both ways out per file. To untrack it, give `trackedIgnored.command`; the file stays on disk, and running it is the user's call. To keep it tracked, as with a committed `.env.test` that holds no secrets, add a `!` line for it, such as `!/.env.test`, to the override lines below the last `# ignore-files: project` and run `apply` again; `.dockerignore` does not get that line. A path inside a chosen local folder stays tracked only when the user gives up that choice.

## Errors and warnings

- Exit 2, `github/gitignore download failed`: stop and report it; the script has no offline mode.
- Exit 1, `unknown template keys`: the message lists close keys; preview again with a valid one.
- Warning `sends a secret into the build context`: an override line such as `!.env` puts a secret file in the Docker build context. That is safe when a `RUN --mount=type=bind` step reads it and no layer keeps it, and a leak when a `COPY` picks it up. Name the line and ask the user which case it is.
- Warning `copies <path>, but .dockerignore keeps it out of the build context`: that `COPY` fails at build time. When the path is a secret, point the user to a `RUN --mount=type=secret` step. When it lies in a chosen local folder, the build needs its own copy outside that folder, or the user gives up that choice. For any other path, a `!<path>` override line in `.dockerignore` lets it through.
- Warning `does not read .gitignore`: the project pins Prettier 2 or older, which reads `.prettierignore` alone, so it still formats ignored folders such as `coverage/`. Offer an upgrade to Prettier 3, or project lines in `.prettierignore` for the ignored folders that hold code.

## Pitfalls

- **Lookalike files.** Detection goes by file name, so a file can match without being what its name suggests: one run listed the JS module `scripts/lib/dockerfile.mjs` under `dockerfiles`. Treat what the plan detects as a lead, and confirm it against the file itself before it shapes the target, keys, warnings or written lines.

## Changing the data

Everything the script knows lives in `data/`: `detect.json` (marker files to template keys and Docker language lists; `agentRules` marks the AI work keys, with `isExplicitOnly` on one that `--agents all` leaves out, `localFolderRules` the local folders the plan always offers beside the Compose volumes it finds, `prettierRule` the Prettier config files), `common/`, `docker/`, `docker/languages/`, `prettier/` (a line earns its place when `npx prettier --file-info <name>` shows a parser, since Prettier skips the rest, such as `yarn.lock`, by itself), `agents/` (each `agentRules` key has its list in `agents/work/<key>.txt`), `patches.json` (fixes for faulty template lines) and `retired.txt`. `data/toptal/` is a frozen MIT copy; keep it byte-for-byte. After a change, run `node --test <skill>/tests/`.
