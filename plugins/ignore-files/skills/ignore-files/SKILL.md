---
name: ignore-files
description: Generate or update a project's .gitignore and .dockerignore from github/gitignore and Toptal gitignore.io templates, with a script that detects the stack from file names and merges with the existing files. Use when the user asks, in any language, to create, generate, refresh, clean up or fix a .gitignore or .dockerignore (one or both), or wants ignore rules for a new or existing repo, a Docker build context, IDE or AI-agent files.
allowed-tools: Skill
---

# Ignore files

One script builds both files: it detects the stack from file names, downloads github/gitignore fresh, adds the Toptal extras frozen in `data/toptal/`, and merges the result with what the project already has. Work only from the script's JSON: it has already read the project and the templates, so your part is the target, the IDE question and relaying the report.

## File shape

Both files hold the same five blocks, set apart by blank lines: the managed rules under the header, the project lines, the guard, and the override lines. `.gitignore`:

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
```

The last match wins. The guard follows the project lines, so no project line brings a secret or a file inside `node_modules` back, and a project line such as `/storage/*/*` still leaves a `settings.example.json` there in git and in the build context. Override lines follow the guard and beat it.

- The **managed** blocks, the header rules and the guard, are rebuilt on every run from the keys in the first line and, in `.dockerignore`, from the Dockerfiles. Custom rules belong in the project or override lines.
- **Project lines** survive every run as written. The `.gitignore` project lines open the `.dockerignore` project block in Docker syntax, so both files keep the same project paths out; the rest of that block is Docker-only.
- **Override lines** survive every run as written and hold the rules that must beat the guard, such as `!/.env.test` for a committed test file without secrets. A project line that brings a secret back moves here on the next run. `.gitignore` override lines never reach `.dockerignore`.
- On a first run over a hand-made or gitignore.io file, lines the templates already cover and lines in `data/retired.txt` are dropped; every other rule becomes a project line, and comments go.

Always on: the linux, macos, windows and dotenv templates, the secrets list, `*.local.*`, the `!**/*.example`-style re-includes, and the AI-agent lists: `data/agents/local.txt` in both files, `data/agents/config.txt` in `.dockerignore` only. An **AI work list** in `data/agents/work/` holds the plans, specs or memory an AI tool writes into the repo, such as `/docs/superpowers/`. Teams split on committing them, so `.gitignore` gets one only when the user picks its key; `.dockerignore` gets it once the plan finds the tool or the user picks the key.

## Steps

`<skill>` below is this skill's base directory.

1. **Target.** From the request: `.gitignore` only is `--target git`, `.dockerignore` only is `--target docker`, both is `--target both`. An unclear request is `--target both` when the plan finds Docker: a `dockerfiles` or `composeFiles` entry, or a `.dockerignore` whose `files` state is not `missing`. Without Docker, the Docker question in step 3 decides it.
2. **Plan.** Run `node <skill>/scripts/ignore-files.mjs plan` in the project, or add `--root <dir>`. The script works on the files as they are on disk: a missing `.gitignore` or `.dockerignore` is built fresh, with no project lines, and git history is never a source, so leave a deleted file deleted until `apply` writes the new one. Done when you hold its JSON: `detectedKeys` with evidence, `previousKeys` read from the existing files, `ideOptions`, `agentOptions`, `dockerfiles`, `composeFiles`, `nestedIgnoreFiles`.
3. **Questions.** Ask the AI work question and the IDE question in one call, on every run, with the Docker question when step 1 left it to step 3. Done when the user answered each.
   - **Docker question**: one single-select question that says the project has no Dockerfile or compose file, with `.gitignore` only as the recommended option and both files as the other.
   - **AI work question**: one multi-select question, asked even when no tool was found, that says git keeps these files unless the user picks the key, and marks none as recommended. Each option is a key with the `lines` it adds to `.gitignore`. Fill its four options with the `agentOptions` that have `evidence` or `isPrevious`, then the rest in list order, which runs most used first, and name every other key in the question text, so a free-text answer can pick it.
   - **IDE question**: one multi-select question built from `ideOptions`: `jetbrains+all` and `visualstudiocode` marked recommended, plus every other option with `evidence` or `isPrevious`. The question holds four options at most: past that, keep the two recommended ones and the two with `evidence` first, and name the rest in the question text. A free-text answer names an IDE the list left out: turn it into its lowercase template key (`vim`, `emacs`, `zed`, `netbeans`, `eclipse` or a JetBrains variant such as `webstorm+all`) and pass it with the others; preview rejects an unknown key and lists close ones.
4. **Preview.** Run `node <skill>/scripts/ignore-files.mjs preview --ide <keys|none> --agents <keys|none> --target <target>`. Each run passes the full choice: a key from a past run that the user did not pick again leaves the file. Add `--add <keys>` for templates the user named and `--remove <keys>` for ones they reject; keys are lowercase github/gitignore or Toptal names such as `terraform`, `c++`, `jetbrains+iml`. Show the user the keys, each file's added and removed counts with the telling lines, `projectLineCount`, `warnings`, `dockerReincludes` and `trackedIgnored`, and name any `nestedIgnoreFiles` from the plan: the script writes only the root files and leaves those as they are. Done when the user approves; on a change request, preview again with the new flags.
5. **Apply.** Run `apply` with exactly the preview's flags. Done when `written` lists the files.
6. **Tracked files.** When `trackedIgnored.count` is above zero, tell the user git keeps tracking those files until they leave the index, and offer both ways out per file. To untrack it, give `trackedIgnored.command`; the file stays on disk, and running it is the user's call. To keep it tracked, as with a committed `.env.test` that holds no secrets, add a `!` line for it, such as `!/.env.test`, to the override lines below the last `# ignore-files: project` and run `apply` again; `.dockerignore` does not get that line.

## Errors and warnings

- Exit 2, `github/gitignore download failed`: stop and report it; the script has no offline mode.
- Exit 1, `unknown template keys`: the message lists close keys; preview again with a valid one.
- Warning `sends a secret into the build context`: an override line such as `!.env` puts a secret file in the Docker build context. That is safe when a `RUN --mount=type=bind` step reads it and no layer keeps it, and a leak when a `COPY` picks it up. Name the line and ask the user which case it is.
- Warning `copies <path>, but .dockerignore keeps it out of the build context`: that `COPY` fails at build time. When the path is a secret, point the user to a `RUN --mount=type=secret` step; otherwise a `!<path>` override line in `.dockerignore` lets it through.

## Pitfalls

- **Lookalike files.** Detection goes by file name, so a file can match without being what its name suggests: one run listed the JS module `scripts/lib/dockerfile.mjs` under `dockerfiles`. Treat what the plan detects as a lead, and confirm it against the file itself before it shapes the target, keys, warnings or written lines.

## Changing the data

Everything the script knows lives in `data/`: `detect.json` (marker files to template keys and Docker language lists; `agentRules` marks the AI work keys), `common/`, `docker/`, `docker/languages/`, `agents/` (each `agentRules` key has its list in `agents/work/<key>.txt`), `patches.json` (fixes for faulty template lines) and `retired.txt`. `data/toptal/` is a frozen MIT copy; keep it byte-for-byte. After a change, run `node --test <skill>/tests/`.
