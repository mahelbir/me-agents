---
name: setup-npm-package
description: Bootstrap an npm package with pnpm and OIDC Trusted Publishing. Supports GitHub Actions or GitLab CI, optionally with a tsdown-based dual ESM+CJS build to dist/ from JavaScript or TypeScript source. On GitHub, tags also publish a GitHub Release with a git-cliff changelog, and Dependabot can be wired up for grouped weekly dependency updates. Also moves an existing package from npm to pnpm. Triggered explicitly with /setup-npm-package.
allowed-tools: Skill
disable-model-invocation: true
---

# NPM Package Bootstrap

Bootstrap an npm package that is managed with **pnpm** and publishes to public npm via **OIDC Trusted Publishing**, with Node's built-in test runner and a two-stage CI (test on every change, publish on `vX.Y.Z` tags). On GitHub, a third job also creates a GitHub Release on each tag, with changelog notes generated from commit history by git-cliff (GitLab does not get this — see Phase 6).

Two axes the user picks in Phase 1:

1. **CI platform** — GitHub Actions (`.github/workflows/ci.yml`) or GitLab CI (`.gitlab-ci.yml`). Both use OIDC against `registry.npmjs.org`.
2. **Build pipeline** — either no build (JavaScript source ships as-is from `src/`, ESM-only) or a tsdown-based dual build (Rolldown bundler) emitting `.mjs` + `.cjs` to `dist/` from JavaScript or TypeScript source (consumers get ESM via `import`, CJS via `require`; TypeScript adds `.d.mts` + `.d.cts` declarations).

Most file content lives in `assets/`. Phases below tell you which template to copy where, with the few inline edits needed.

> **Migration scenario (not part of the default flow):** If — and only if — the user explicitly asks to migrate an existing Babel-based dual-build package over to tsdown (the migration that produced this skill's current shape), open `references/migrate-babel-to-tsdown.md` and follow that recipe instead of the bootstrap phases below. Do not auto-load that file for fresh-package bootstraps.

> **Moving from npm to pnpm:** when the user asks to move a package to pnpm, follow `references/migrate-npm-to-pnpm.md` instead of the phases below. When Phase 0 of another run finds a `package-lock.json`, go through the phases and then follow that file in place of step 8a, and of 8b when the project is already a git repository.

## Scope: what this skill does and does not do

This skill **writes files only**, with one exception: in a move from npm to pnpm, Claude also runs the install, commit, push and CI steps, as `references/migrate-npm-to-pnpm.md` describes. Everywhere else, all git operations (`git init`, `git commit`, `git push`), `pnpm install`, `pnpm version`, and `pnpm publish` are intentionally left to the user. Claude must hand them as instructions, never execute them. The user wants explicit control over every commit, tag, and publish that hits their repos and the registry — confirm with them before running anything that mutates git or npm state.

## Phase 0 — Read the room

Before creating files:

1. Run `ls -la` on the project root and check whether files already exist (`package.json`, `src/`, `tests/`, `.gitlab-ci.yml`, `.github/workflows/`, `.github/dependabot.yml`, `tsdown.config.js`, `tsdown.config.ts`, `tsconfig.json`, `pnpm-workspace.yaml`, another package manager's lockfile such as `package-lock.json`, `.npmrc`, `.gitignore`, and any instruction file: `AGENTS.md`, `CLAUDE.md` or a `.local` variant in any letter case, at the root or under `.claude/` or `.agents/`). If anything exists, do not silently overwrite — diff and ask before replacing.
2. If `.git/` already exists with commits, treat the repo as in-progress. Do not initialize git here — the user will do that themselves later (Phase 8 hand-off).

## Phase 1 — Ask the user

Use AskUserQuestion to gather:

1. **Package name** — full scoped name (e.g., `@scope/foo`) or unscoped (`my-pkg`). Required.
2. **CI platform** — `GitHub Actions` or `GitLab CI`. Determines which workflow file is generated and the hand-off steps. Required.
3. **Repository path** — depends on platform:
   - GitHub: `<user-or-org>/<repo>` (e.g., `acme/my-pkg`)
   - GitLab: `<namespace>/<repo>`
   This is needed for the `repository` field and the Trusted Publisher binding step.
4. **Build pipeline** — `JavaScript, no build (ESM-only, source ships from src/)`, `JavaScript, tsdown dual ESM+CJS to dist/` or `TypeScript, tsdown dual ESM+CJS with declarations to dist/`. A tsdown option is right when the package needs to support both `import` and `require` consumers; TypeScript is right when the package is written in TypeScript, and it always builds, since consumers need JavaScript and declaration files. Otherwise prefer the no-build option for simplicity. Required. Below, *tsdown* means either tsdown option and *TypeScript* the last one.
5. **Initial runtime dependencies** — list of npm packages the user already knows they need. May be empty.
6. **MIT license** — `Add MIT LICENSE` or `Skip — I'll add my own`. When added, the package ships an MIT `LICENSE` file and `package.json` declares `"license": "MIT"`. Skipping leaves licensing entirely to the user.
7. **package.json** — `Generate package.json` or `Skip — I already have one`. Lets a user with an existing, hand-tuned `package.json` keep it untouched. Phase 0 already checks for an existing file; this question is the explicit opt-out.
8. **Dependabot** — `Add Dependabot config` or `Skip`. GitHub only; do not ask when the platform answer is GitLab, since Dependabot is GitHub-native and GitLab's equivalent scanning is outside this skill's scope. Adds `.github/dependabot.yml` with grouped weekly dependency PRs and a release cooldown (Phase 6.1). Free on every GitHub repo, public or private, so the only real question is whether the user wants the PR traffic.

Do not ask about version. The package starts at `0.0.0`; the user runs `pnpm version <minor|major>` themselves after the initial commit to set their first real version.

If the user does not respond, default to: package name from any existing `package.json`; CI platform inferred from `git remote -v` (`github.com` → GitHub, `gitlab.com` → GitLab); build pipeline TypeScript when Phase 0 found `tsconfig.json` or `.ts` files in `src/`, otherwise JavaScript with no build; no extra deps; add the MIT license; generate `package.json`; add Dependabot when the platform is GitHub.

## Phase 2 — Create / verify project structure

**Without build (ESM-only):**

```
project-root/
├── src/
│   └── index.js              # entry point — re-exports public API
├── tests/
│   └── *.test.js             # only files matching this suffix run
├── <ci-file>                 # see Phase 6 for path
├── .github/dependabot.yml    # GitHub only, if chosen in Phase 1
├── .gitignore
├── LICENSE                   # MIT, if chosen in Phase 1
├── package.json
└── pnpm-lock.yaml            # generated when the user runs pnpm install
```

**JavaScript with tsdown (dual ESM+CJS):**

```
project-root/
├── src/
│   └── index.js              # ESM source
├── dist/                     # build output, NOT committed
│   ├── index.mjs             # ESM entry
│   ├── index.cjs             # CJS entry
│   └── index-<hash>.cjs      # shared CJS chunk (rolldown-generated)
├── tests/
│   └── *.test.js             # tests run against src/ (no build needed for tests)
├── <ci-file>
├── .github/dependabot.yml    # GitHub only, if chosen in Phase 1
├── tsdown.config.js
├── .gitignore
├── LICENSE                   # MIT, if chosen in Phase 1
├── package.json
└── pnpm-lock.yaml
```

**TypeScript with tsdown (dual ESM+CJS with declarations):**

```
project-root/
├── src/
│   └── index.ts              # TypeScript source; relative imports keep the .ts extension
├── dist/                     # build output, NOT committed
│   ├── index.mjs             # ESM entry
│   ├── index.cjs             # CJS entry
│   ├── index.d.mts           # ESM declarations
│   └── index.d.cts           # CJS declarations
├── tests/
│   └── *.test.ts             # run straight from src/ through Node's type stripping
├── <ci-file>
├── .github/dependabot.yml    # GitHub only, if chosen in Phase 1
├── tsconfig.json             # type-check only, tsdown writes the output
├── tsdown.config.ts
├── .gitignore
├── LICENSE                   # MIT, if chosen in Phase 1
├── package.json
└── pnpm-lock.yaml
```

If the package needs shared test infrastructure later (e.g., a fake HTTP server, fixture loader), put it in `tests/helpers.js` (`tests/helpers.ts` with TypeScript) or similar — a name outside the runner's test patterns (`*.test.*`, `*-test.*`, `*_test.*`, `test-*`, `test.*`) is skipped automatically.

Make `src/index.js` if missing — start with `// re-exports go here` so the entry point file exists. With TypeScript, make `src/index.ts` and start it with `export {};`.

## Phase 3 — `package.json`

If the user chose **`Skip — I already have one`** in Phase 1, do not write or overwrite `package.json`. Tell them: *"package.json was not created: I am keeping your file, so add and adjust the fields it needs (packageManager/repository/exports/files/scripts/license) yourself. CI takes the pnpm version from packageManager and fails without it, and npm rejects a CI publish whose repository does not match the repo it came from."* Then skip the rest of this phase **except Phase 3.1** — the `sideEffects` tree-shaking hint is a single safe line worth adding even to a package.json you're otherwise leaving untouched. Otherwise generate it as below.

This is small enough and parameterized enough that it stays inline. The exact shape depends on the build pipeline choice from Phase 1.

If the user chose to add the MIT license, insert `"license": "MIT"` immediately after `"repository"` in any variant (this is its `sort-package-json` position). Omit it when licensing was skipped.

### Field order

Follow the `sort-package-json` convention — this is what Vue, Vite, Nuxt, Next.js, TanStack, Prisma, and most modern monorepos use (via the `sort-package-json` CLI or `prettier-plugin-pkg`). It's not an official npm standard, just the de facto layout the JS ecosystem has converged on. Inside `scripts`, keep a **lifecycle order** (`typecheck` → `build` → `test` and `test:*` variants → `prepublishOnly` → maintenance helpers), not alphabetical — this reads as a workflow rather than a dictionary. `sort-package-json` re-sorts `scripts` alphabetically and has no option to skip them, so put `scripts` back in lifecycle order after running it.

Canonical order:

1. **Identity** — `name`, `version`, `private`
2. **Description** — `description`, `keywords`
3. **Project links** — `homepage`, `bugs`, `repository`, `funding`, `license`, `author`, `contributors`
4. **Bundler hints** — `sideEffects` (see Phase 3.1)
5. **Module resolution** — `type`, `imports`, `exports`, `main`, `module`, `browser`, `types`
6. **Package contents** — `bin`, `files`, `workspaces`
7. **Scripts** — `scripts` (lifecycle order inside: `typecheck` → `build` → `test`/`test:*` → `prepublishOnly` → helpers)
8. **Dependencies** — `dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`, `bundledDependencies`
9. **Runtime constraints** — `packageManager`, `engines`, `devEngines`, `os`, `cpu`
10. **Publish config** — `publishConfig`

Positions that surprise people the first time they see them (these are where conventions diverge and `sort-package-json` resolves them):

- **`engines` lives near the bottom**, with other consumer-environment constraints, not next to `type`. It's a compatibility hint, not part of the module-resolution story.
- **`publishConfig` is dead last.** It controls publishing behavior and is grouped with end-of-file tooling concerns.

To auto-fix the field order at any time: `pnpm dlx sort-package-json package.json`, then restore the lifecycle order of `scripts`.

`main`/`module` are legacy fallbacks for tools that don't read `exports`; in 2026 Node 18+ and all modern bundlers honor `exports`, so omit `main` and `module` when `exports` covers every entry. Variant A keeps `main` because it has no `exports` map; Variant C keeps `main` and `types` for TypeScript setups that ignore `exports`.


### Variant A — No build (ESM-only, source ships as-is)

```json
{
  "name": "<package-name>",
  "version": "0.0.0",
  "repository": {
    "type": "git",
    "url": "git+https://<host>/<repository path>.git"
  },
  "type": "module",
  "main": "src/index.js",
  "files": [
    "src"
  ],
  "scripts": {
    "test": "node --test",
    "test:watch": "node --test --watch"
  },
  "dependencies": {},
  "packageManager": "pnpm@<pnpm version>",
  "engines": {
    "node": ">=18.0.0"
  },
  "publishConfig": {
    "access": "public"
  }
}
```

### Variant B — tsdown dual ESM+CJS build

```json
{
  "name": "<package-name>",
  "version": "0.0.0",
  "repository": {
    "type": "git",
    "url": "git+https://<host>/<repository path>.git"
  },
  "type": "module",
  "exports": {
    ".": {
      "import": "./dist/index.mjs",
      "require": "./dist/index.cjs"
    }
  },
  "files": [
    "dist/**/*"
  ],
  "scripts": {
    "build": "tsdown",
    "test": "node --test",
    "test:watch": "node --test --watch",
    "prepublishOnly": "pnpm run build && pnpm test"
  },
  "dependencies": {},
  "devDependencies": {
    "tsdown": "^<latest>"
  },
  "packageManager": "pnpm@<pnpm version>",
  "engines": {
    "node": ">=18.0.0"
  },
  "publishConfig": {
    "access": "public"
  }
}
```

### Variant C — TypeScript with tsdown dual ESM+CJS build

```json
{
  "name": "<package-name>",
  "version": "0.0.0",
  "repository": {
    "type": "git",
    "url": "git+https://<host>/<repository path>.git"
  },
  "type": "module",
  "exports": {
    ".": {
      "import": {
        "types": "./dist/index.d.mts",
        "default": "./dist/index.mjs"
      },
      "require": {
        "types": "./dist/index.d.cts",
        "default": "./dist/index.cjs"
      }
    }
  },
  "main": "./dist/index.cjs",
  "types": "./dist/index.d.cts",
  "files": [
    "dist/**/*"
  ],
  "scripts": {
    "typecheck": "tsc",
    "build": "tsdown",
    "test": "node --test",
    "test:watch": "node --test --watch",
    "prepublishOnly": "pnpm run typecheck && pnpm run build && pnpm test"
  },
  "dependencies": {},
  "devDependencies": {
    "@types/node": "^<latest 18.x>",
    "tsdown": "^<latest>",
    "typescript": "^<latest>"
  },
  "packageManager": "pnpm@<pnpm version>",
  "engines": {
    "node": ">=18.0.0"
  },
  "devEngines": {
    "runtime": {
      "name": "node",
      "version": ">=22.18.0",
      "onFail": "error"
    }
  },
  "publishConfig": {
    "access": "public"
  }
}
```

If the package ships static resources alongside code (CSV files, JSON, fixtures used at runtime), add the resource directory to `"files"` (e.g., `"resources/*"`) so it's included in the published tarball.

If the user listed runtime dependencies in Phase 1, add them under `"dependencies"` with reasonable version specifiers, but **do not run `pnpm install` yourself** — list the install command in the Phase 8 hand-off so the user runs it.

Replace `<host>` with `github.com` or `gitlab.com`, and `<repository path>` with the path from Phase 1, in its exact letter case. npm compares `repository.url` with the repo a CI publish comes from and rejects the publish when they differ.

Replace `<pnpm version>` with the user's own pnpm version, which `pnpm --version` prints outside any project. When it is older than 11, use the latest one instead, from `pnpm view pnpm version`. `packageManager` is the single place the pnpm version is set: a local pnpm of another version switches to it, and so does CI.

In Variants B and C, replace each `<latest>` with the version `pnpm view <dependency> version` prints, and `<latest 18.x>` with the highest version `pnpm view @types/node@18 version` lists: `@types/node` takes the `engines.node` major, never the latest.

### Common notes (apply to every variant)

- `"publishConfig.access": "public"` removes the need to pass `--access public` on every publish for scoped packages.
- The `"test"` script uses parameterless `node --test`, which auto-discovers `*.test.js` files under cwd, and `*.test.ts` files from Node 22.18, where type stripping is on by default. This is stable from Node 18 onward and avoids cross-platform glob expansion quirks.
- `"engines.node": ">=18.0.0"` documents the supported Node version baseline; tooling like tsdown targets the same floor.
- `"version": "0.0.0"` is intentional — it's a semver-valid baseline that the user bumps to their real first version after the initial commit (`pnpm version minor` → `0.1.0`, `pnpm version major` → `1.0.0`).

### tsdown-specific notes (Variants B and C)

- **`.mjs` + `.cjs` extensions are deliberate.** Using actual extensions in `exports.import`/`exports.require` removes the need for a per-folder `package.json` override. Node resolves the format from the extension directly. `fixedExtension: true` in the tsdown config enforces this.
- **Dependencies are externalized automatically.** tsdown treats `dependencies`, `peerDependencies`, and `optionalDependencies` as external — they stay as `require`/`import` calls in the output. Bare specifiers (e.g. `lodash/camelCase.js`) and Node built-ins (`fs`, `crypto`, …) are also kept external. Don't try to "inline" them. A `devDependency` imported from `src/` is bundled into `dist/` instead, so anything consumers must install goes in `dependencies`.
- **CJS chunking.** When there are multiple entries with shared code, tsdown emits a hashed chunk (`dist/<entry>-<hash>.cjs`) referenced via relative require. The chunk is part of `files: ["dist/**/*"]`, so it ships automatically. Never reference the chunk path from `exports`.
- `prepublishOnly` runs `build` + `test` automatically before `pnpm publish` (locally and in CI), with `typecheck` first in Variant C, guaranteeing a fresh `dist/` and a passing test suite ship to the registry. The CI publish job intentionally does **not** run `pnpm run build` separately — `prepublishOnly` is the single source of truth for the publish chain.
- Tests run against `src/` directly via the Node test runner — no build step is needed before `pnpm test`. Only the publish path needs `dist/`.

### TypeScript-specific notes (Variant C)

- **`tsc` only type-checks.** `tsconfig.json` sets `noEmit`; tsdown writes the JavaScript and the declarations. `node --test` strips types without checking them, so `pnpm run typecheck` is the only type check: CI and `prepublishOnly` both run it.
- **Two Node floors.** `engines.node` (18) is what consumers need to run the built JavaScript. `devEngines.runtime` (22.18) is what development needs: the first Node release that strips types by default, so `pnpm test` runs the `.ts` tests with no build. `pnpm install` stops on an older Node with `ERR_PNPM_BAD_RUNTIME_VERSION`.
- **`@types/node` follows the `engines.node` floor**, so `tsc` rejects a Node API newer than the oldest supported release. Raise both together.
- **Declarations per format.** Each `exports` condition carries its own `types` entry, so `import` consumers get `.d.mts` and `require` consumers get `.d.cts`. `main` and `types` are fallbacks for tools that ignore `exports`.

## Phase 3.1 — `sideEffects` (tree-shaking hint)

This matters most **when the skill is run on a pre-existing package** (Phase 0 found a `package.json` and a populated `src/`), which is the case the user cares about here — but it applies to freshly generated packages too. A consumer's bundler (webpack, Rollup, esbuild under Vite/Next) can only drop a package's unused exports if it knows importing that package's modules has no observable side effects. `"sideEffects": false` is exactly that promise. Without it, bundlers conservatively keep every module the package touches, so a well-written library still ships dead code into consumers' apps — this missing field is the single most common reason a tree-shakable package fails to actually tree-shake downstream.

**Decide, don't assume — read `src/` first.** The question is whether importing any module does anything beyond declaring and exporting values. A module is side-effect-free when it only defines functions/classes/constants and exports them. These are the things that break the promise:

- Global mutation at import time — `globalThis.x = …`, `window.…`, patching built-in prototypes.
- Auto-registration or bootstrap on import — `customElements.define(…)`, registering into a shared/plugin registry, starting a timer or server, top-level I/O or `console` output.
- Import-for-effect statements — `import './styles.css'`, `import './polyfill.js'`, any bare `import '…'` kept only for what it does.
- Shipped CSS/asset imports that must run when the module loads.

Then choose:

- **No side effects anywhere** → add `"sideEffects": false`. This is the common case for the pure re-export libraries this skill targets.
- **A few files have side effects, the rest are pure** → use the array form so those files are preserved while everything else still tree-shakes: `"sideEffects": ["./src/polyfill.js", "*.css"]`. Paths are relative to the package root and must match the *published* layout — point at `./dist/…` when the side-effectful module ships from the build output (Variants B and C).
- **Pervasive side effects, or it's an app/CLI rather than a library** → add nothing, and say why: *"src/ has side effects on import (global state changes, self-registration), so `sideEffects: false` was not added: bundlers could otherwise drop code it needs."*

**Placement:** `sideEffects` is a bundler hint (field-order category 4) — it goes right after the `license`/`author` group and immediately before `type`, matching `sort-package-json`. When you're editing a user's existing `package.json` for this one field, insert only that line, at that position, by hand and leave the rest of their file untouched — `sort-package-json` would also re-sort their `scripts`.

## Phase 3.5 — `LICENSE`

Gated on the Phase 1 license answer:

- **`Add MIT LICENSE`** — copy `assets/LICENSE` to the project root as `LICENSE`, then replace the `<YEAR>` placeholder with the current calendar year (e.g. `2026`) and `<COPYRIGHT_HOLDER>` with the holder: the name the user gives, else the `author` name in an existing `package.json`, else `git config user.name`; ask when all are empty. pnpm always includes a root `LICENSE` in the published tarball, so no `files` entry is needed. Make sure `package.json` carries `"license": "MIT"` (Phase 3).
- **`Skip — I'll add my own`** — write no license file and add no `license` field. Tell the user: *"MIT was not chosen: add your own license (a LICENSE file and the `license` field in package.json)."* Then move on.

## Phase 5 — Test scaffold

Copy `assets/example.test.js` to `tests/example.test.js` (TypeScript: `assets/example.test.ts` to `tests/example.test.ts`). This is just a placeholder so `pnpm test` and the CI test stage have something to run before the package has real code. Replace it once the entry point exports something testable.

Generic test conventions (apply when writing real tests):

- Name test files `*.test.js` (TypeScript: `*.test.ts`). Helpers, fixtures and mock data in `tests/` keep names outside the runner's test patterns, so the runner skips them — use that to your advantage when sharing test infrastructure.
- With TypeScript, tests import from `src/` with the `.ts` extension (`../src/index.ts`) and run with no build.
- When tests mutate module-level state (singletons, module-scoped configs, env vars), save and restore via `beforeEach` / `afterEach`. Never assume the next test starts from defaults.
- For Node globals like `Buffer`, `process`, `http`, prefer explicit imports (`import {Buffer} from 'node:buffer'`) when the IDE is otherwise auto-suggesting unrelated packages. Skip if the IDE handles it correctly.
- **With tsdown**: copy `assets/build.test.js` to `tests/build.test.js`. It loads both `dist/index.mjs` and `dist/index.cjs` after `pnpm run build` and asserts the two builds expose the same surface — a strong safeguard against build drift. The test skips cleanly if `dist/` doesn't exist (`fs.existsSync`), so it doesn't fail when run before the first build. The test is generic by default; uncomment the seeded-output assertion at the bottom if the package's API is deterministic. With TypeScript, copy `assets/build.test.ts` to `tests/build.test.ts` instead: it also fails when `dist/` lacks `index.d.mts` or `index.d.cts`, and a deterministic API gets the seeded-output comparison as a new test.

Conventions specific to a domain (HTTP clients, file I/O, child processes, etc.) belong in the project's `AGENTS.md`, not here. This skill stays generic — bundle no testing helpers, and let each package decide what infrastructure it actually needs.

## Phase 6 — CI workflow

Pick the file based on the platform answer from Phase 1.

### GitHub Actions

Copy `assets/github-ci.yml` to `.github/workflows/ci.yml`. No substitutions — the template works for any variant. The `test` job runs on every maintained Node line (a 22/24/26 matrix) and runs `typecheck` and `build` before `pnpm test`, so TypeScript is type-checked and the optional ESM/CJS parity test actually exercises `dist/`; a package without those scripts skips them, because `--if-present` stands before the script name (after it, pnpm hands the flag to the script and fails on a missing one). The `publish-npm` job stays on Node 24, skips the explicit build step and trusts `prepublishOnly` to handle the whole chain, avoiding a redundant second build pass.

Critical notes for whoever maintains the file later:

- The workflow filename `ci.yml` must match exactly what the user enters when configuring the npm Trusted Publisher binding on npmjs.com. Renaming the workflow without updating the binding breaks publishes silently.
- `permissions: id-token: write` is the **only** thing that lets the runner mint OIDC tokens. Without it, `pnpm publish` falls back to a stored token, finds none and fails.
- **`pnpm/setup`** installs pnpm in the version `packageManager` names, then Node, then the dependencies, so the jobs have no install step of their own. `require-lockfile: true` makes that a frozen install and fails when `pnpm-lock.yaml` is missing. Its store cache is off by default; keep it off in `publish-npm`, so a release is built only from the lockfile.
- **`pnpm/setup` is pinned to a commit hash** because it is third-party code in the job that can publish, and a version tag can be moved to other code. Keep the version comment beside the hash: Dependabot updates both together.
- The version-match check rejects mismatched tags (`vX.Y.Z` vs. `package.json` `version`) before the publish call — always release via `pnpm version <patch|minor|major>`, never hand-craft tags.
- pnpm does the Trusted Publishing exchange itself from version 11 on, so the npm CLI plays no part in the publish job. Its git checks accept the detached HEAD of a tag checkout in CI.

**The `github-release` job (GitHub only).** It runs after `publish-npm` on tag pushes and creates a GitHub Release whose notes are generated from commit history by **git-cliff** — no PRs, no external service, no `cliff.toml`. This is deliberate: it works with a direct-to-`main` + `pnpm version` flow, where GitHub's own auto-generated notes (which are PR-centric) would come out empty. Why each piece is there:

- **`fetch-depth: 0`** is required — git-cliff needs the full history and tags to compute the `previous-tag..current-tag` range. A shallow clone (the Actions default) yields empty notes.
- **`--skip-commit ${{ github.sha }}`** drops the `pnpm version` bump commit (the bare `X.Y.Z` commit the tag points at) from the changelog. On a tag push `github.sha` is exactly that commit, and each release range contains exactly one such commit (its tip), so a single skip is always correct. Note git-cliff's `--skip-commit` needs the **full** SHA — a short hash silently does nothing, and `github.sha` is always full.
- **`GIT_CLIFF__GIT__FILTER_UNCONVENTIONAL: false`** keeps non-conventional commits in the notes instead of dropping them, so nothing disappears silently. git-cliff lets any config key be overridden by an env var with the `GIT_CLIFF__SECTION__KEY` prefix — that's how the whole setup stays file-free.
- **`permissions: contents: write`** is what lets the job create the Release; it overrides the file's top-level `contents: read` for this job only.
- Versioning stays fully manual — git-cliff only renders notes, it never decides the version. With the default config, `feat`/`fix` get their own sections and everything else (including `build`/`chore`) lands under a generic "Other" group. Drop in a `cliff.toml` later if you want custom section titles or emoji.

### GitLab CI

Copy `assets/gitlab-ci.yml` to `.gitlab-ci.yml`. No substitutions needed — the template works for any package.

**Important — flow detail:** This file must NOT be part of the initial commit. The user will commit it separately, after the package exists on npm and Trusted Publisher is configured. Including it earlier would let the first-release tag (e.g., `v1.0.0`) trigger a CI publish job that fails — the package isn't on npm yet, and Trusted Publisher hasn't been bound. Phase 8 hand-off explicitly excludes this file from the initial `git add`.

Critical notes:

- **The image is pnpm's own, `ghcr.io/pnpm/pnpm`, and holds no Node.** The shared `before_script` installs the Node line `NODE_VERSION` names with `pnpm runtime set node … -g`, then the dependencies from the lockfile. A `node:*` image is the wrong base here: it has no pnpm, and from Node 25 on no Corepack to fetch it with.
- The image tag names only the pnpm major; the exact version still comes from `packageManager`. Raise the tag when `packageManager` moves to a new major.
- The `test` job runs once per maintained Node line through `parallel:matrix` (22/24/26), with the same steps as on GitHub; the publish job sets `NODE_VERSION` to 24. A job that gets its own `before_script` replaces the shared one, so repeat those two lines there.
- `aud` for `NPM_ID_TOKEN` must be exactly `npm:registry.npmjs.org`.
- `SIGSTORE_ID_TOKEN` (`aud: sigstore`) is harmless to include even on private repos — sigstore provenance only activates for public repos but the token is otherwise ignored.
- The version-match check (`PKG_VERSION` vs `TAG_VERSION`) catches a forgotten `pnpm version` bump before the publish call wastes a slot on the registry.
- After the install the publish job runs only that check and `pnpm publish` — `prepublishOnly` (in `package.json`) handles build + test in one pass. A package without a build has no `prepublishOnly`, so it publishes straight away.

## Phase 6.1 — Dependabot (GitHub only)

Only when the user opted in at Phase 1. Copy `assets/dependabot.yml` to `.github/dependabot.yml`. No substitutions — the template is deliberately project-agnostic and fits any npm package whose `package.json` sits at the repo root.

**This phase stands on its own.** A user with a package that already ships can ask for nothing but Dependabot; adding the file later changes no other file and breaks nothing, so jump straight here and hand off step 8h. A monorepo is the one case needing a tweak: replace `directory: "/"` with `directories:` and the relevant globs.

What the template does, and why it is shaped this way:

- **Two ecosystems.** `npm` covers `package.json` regardless of npm/yarn/pnpm/bun. `github-actions` keeps the pinned action versions in `.github/workflows/` from rotting — on a monthly cadence, because actions move slowly and a stale `actions/checkout` rarely breaks a release.
- **Groups, not one PR per dependency.** Production and development dependencies are grouped separately, so a normal week yields at most two npm PRs instead of a dozen. Splitting on `dependency-type` keeps the half that consumers actually install visible on its own, rather than buried under build-tool churn.
- **Cooldown of 30 / 7 / 3 days** for major / minor / patch on the npm block, plus a 7-day default for anything that doesn't parse as semver. A release is most dangerous in its first days: that is when a bad or malicious publish is still live. Waiting lets the rest of the ecosystem find it first. Security updates ignore cooldown entirely, so this costs nothing in vulnerability response time. GitHub's own built-in default is a flat 3 days; the graduated numbers here are the pattern its docs and the community settled on. The actions block deliberately has no cooldown — action releases are rare, CI exercises them immediately, and Dependabot dates an action from its tag's commit rather than its release anyway, so the window buys little there.
- **Commit prefixes `chore` (npm) and `ci` (actions)** with `include: "scope"`. This is not cosmetic on GitHub: the `github-release` job runs git-cliff, which sorts release notes by conventional-commit prefix. Unprefixed Dependabot commits would pile into the generic "Other" section of every release.
- **`timezone: "Etc/UTC"`** is Dependabot's own default, written out so no reader has to convert times in their head. `open-pull-requests-limit` caps how many PRs stay open at once; grouping already keeps the real number far below it.

One trap worth stating before the user goes looking for PRs: **the file does nothing until it lands on the default branch**, and scheduled version updates are a separate mechanism from security alerts. Step 8h covers both.

## Phase 6.5 — tsdown config + `tsconfig.json` (only if tsdown was chosen)

1. Copy `assets/tsdown.config.js` to project root (TypeScript: `assets/tsdown.config.ts`).
2. TypeScript only: copy `assets/tsconfig.json` to project root.

Notes:

- `target: "node18"` matches the package.json `engines.node` floor. Modern Node 18+ supports the syntax tsdown emits natively, so no transpilation overhead.
- `platform: "node"` configures externalization defaults (Node built-ins stay external). The browser-safe output still works fine — consumers' bundlers (Vite, webpack, esbuild) pick the appropriate `exports` condition when resolving the package.
- `fixedExtension: true` forces `.mjs` for ESM and `.cjs` for CJS regardless of the host package's `type` field. This pairs with the matching extensions in the `exports` map.
- `clean: true` wipes `dist/` before each build so stale artifacts can't sneak into a publish.
- TypeScript: `dts: true` emits `.d.mts` + `.d.cts` beside the JavaScript. The config's default export carries an explicit `UserConfig` type because `tsconfig.json` type-checks it under `isolatedDeclarations`.
- TypeScript: `tsconfig.json` follows Node's recommended type-stripping setup — `module: "nodenext"`, `verbatimModuleSyntax` (type-only imports use `import type`), `erasableSyntaxOnly` (no `enum`, `namespace` or parameter properties, which Node cannot strip) and `allowImportingTsExtensions` (relative imports keep `.ts`).
- TypeScript: `isolatedDeclarations` (it needs `declaration`) makes every export carry an explicit type, so tsdown writes declarations with the fast oxc generator instead of falling back to the experimental TypeScript 7 backend.
- TypeScript: `target` and `lib` `es2022` match the Node 18 floor, so `tsc` rejects built-ins newer than consumers have. `include` covers `src`, `tests` and `tsdown.config.ts`.
- Rolldown ships its native bindings as one optional dependency per platform. `pnpm-lock.yaml` lists all of them whatever platform it was written on, so a lockfile from macOS installs on Linux CI with no setting for it.

## Phase 6.7 — `.gitignore`

**REQUIRED SUB-SKILL:** invoke the `ignore-files` skill (in Claude Code, through the Skill tool) to create `.gitignore`, or to merge into an existing one; this package needs no `.dockerignore`. It runs here, after every other file is written, so its stack detection sees `package.json`, the CI file and the tsdown config (`tsdown.config.js`, or `tsdown.config.ts` beside `tsconfig.json` with TypeScript). If `ignore-files` is not installed, tell the user to install it and write no `.gitignore` yourself.

Then check the result:

- With tsdown, `dist/` is ignored: build output is regenerated on `pnpm publish` via `prepublishOnly` (locally) or the CI publish step. Add `dist/` if it is missing.
- No root pattern such as `/test*` or `test/` is left: it would swallow the `tests/` directory and turn `pnpm test` in CI into a no-op. Remove any such line.
- Neither `pnpm-lock.yaml` nor `pnpm-workspace.yaml` is ignored: CI installs from both.

## Phase 7 — Instruction file

If the project already has an instruction file (any member of the `AGENTS.md` / `CLAUDE.md` family found in Phase 0), merge the template's content into it. Otherwise copy `assets/AGENTS.md.template` → `AGENTS.md` at the project root. Either way, resolve the template:

- Replace `<package-name>` with the package name.
- Each bracket opens with a label. Keep the brackets whose label matches the Phase 1 answers — `No build`, `tsdown` (either tsdown option), `JavaScript`, `TypeScript`, `GitHub` — with the brackets and label removed, and delete the rest.
- Replace each `[Fill in: …]` with project-specific content from what was created and what the user told you about the package's intent, or delete it when there is nothing to say yet.

The file is done when no label, `[Fill in: …]` or `<package-name>` is left. It documents **only project-specific architecture** — singleton invariants, mutable module-level configs, exception types, code-style choices that differ from defaults, and the build rules the template already carries. Do not duplicate the testing/CI workflow into it (`package.json` and the CI file already hold it).

## Phase 8 — Hand off all manual steps

Claude is done writing files. Everything below is for the user to run themselves. Print these as a numbered list and stop — do not execute any of them. The list differs slightly between GitHub and GitLab.

### 8a. Install runtime + dev deps

```bash
pnpm install
```

This generates `pnpm-lock.yaml` from `dependencies` (and `devDependencies` if tsdown was chosen). With TypeScript, run it on Node 22.18 or newer: `devEngines` makes pnpm refuse an older Node.

Tell the user what pnpm may ask for, and that every answer lands in `pnpm-workspace.yaml`, which is committed with the lockfile:

- **`ERR_PNPM_IGNORED_BUILDS`** — a dependency has an install script, and pnpm stops until the user allows or denies it with `pnpm approve-builds`. CI stops the same way until that decision is committed.
- **A release younger than a day** — when no older version fits the range, pnpm installs it and lists it under `minimumReleaseAgeExclude`.
- **`tsdown skills` awaiting approval** (tsdown only) — tsdown offers agent skills. The install succeeds either way; `pnpm approve` settles it.

**The project already has a `package-lock.json`:** run `references/migrate-npm-to-pnpm.md` yourself instead of handing over this step. It carries the locked versions over, which a plain `pnpm install` does not.

### 8b. Initial commit

**For GitHub:** include the workflow file in the initial commit — the workflow's `publish-npm` job is gated by tag, so it won't run on the initial branch push.

```bash
git init -b main
git add -A
git commit -m "Initial commit"
```

**For GitLab:** exclude `.gitlab-ci.yml` from the initial commit (so the first-release tag doesn't trigger a half-broken CI run before Trusted Publisher is bound):

```bash
git init -b main
git add -A -- . ':!.gitlab-ci.yml'
git commit -m "Initial commit"
```

### 8c. Set the first real version

`package.json` is at `0.0.0`. Bump to the chosen first release:

```bash
pnpm version minor         # 0.0.0 → 0.1.0, creates commit + v0.1.0 tag
# or:
pnpm version major         # 0.0.0 → 1.0.0, creates commit + v1.0.0 tag
```

**For GitLab** add `--no-git-checks` to this command and to `pnpm publish` in step 8f: pnpm refuses both while a file is uncommitted, and `.gitlab-ci.yml` stays uncommitted on purpose until step 8i. Later releases go without the flag.

This commit and tag exist locally. Pushing them now is safe — for GitHub the binding doesn't exist yet so the publish job will fail (handled below); for GitLab `.gitlab-ci.yml` is not in the repo yet so no pipeline runs.

### 8d. Create the remote repository

- **GitHub:** at `https://github.com/new`, same user/org + name, do not initialize with README.
- **GitLab:** New project → Create blank project, same namespace + name, do not initialize with README.

### 8e. Connect and push branch + tag together

```bash
git remote add origin <ssh-or-https-url>
git push -u origin main --follow-tags
```

For **GitHub**, the push triggers the workflow on both the branch and the tag. The branch run only executes the `test` job (publish-npm is skipped because the tag-condition is false on a branch ref). The tag run executes both `test` and `publish-npm` — `publish-npm` will **fail** with an OIDC error because Trusted Publisher isn't bound yet. That's expected; continue to step 8f.

For **GitLab**, no CI runs because no `.gitlab-ci.yml` is in any pushed commit yet.

### 8f. First publish from local

Trusted Publisher cannot be configured before the package exists on npm:

```bash
pnpm login          # 2FA via browser
pnpm publish        # publishes the version in package.json; GitLab: add --no-git-checks (step 8c)
```

For tsdown projects, `prepublishOnly` runs the build and the tests automatically before publish, with the type check first for TypeScript. If anything fails, fix it locally and retry.

### 8g. Configure npm Trusted Publisher

Visit `https://www.npmjs.com/package/<name>` → Settings → Publishing access → Add Trusted Publisher.

On both platforms, allow `npm publish` under **Allowed actions**. A new binding allows only `npm stage publish`, so without it the `pnpm publish` in CI is refused.

**For GitHub Actions:**
- Publisher: `GitHub Actions`
- Organization or user: GitHub user/org
- Repository: repo name
- Workflow filename: `ci.yml` (must match the file at `.github/workflows/ci.yml`, ending in `.yml`)
- Environment: leave empty

**For GitLab CI:**
- Publisher: `GitLab CI/CD`
- Namespace: GitLab username/group
- Project name: repo name
- Top-level CI file path: `.gitlab-ci.yml` (must end in `.yml`, not `.yaml`)
- Environment: leave empty

### 8h. (GitHub only) Turn Dependabot on

Skip if the user declined Dependabot in Phase 1. The push in 8e already put `.github/dependabot.yml` on the default branch, which is what activates scheduled version updates. Two things remain, and neither blocks publishing — they can be done any time, including months after the package is live:

1. **Settings → Code security** → enable `Dependabot alerts` and `Dependabot security updates`. The config file only schedules routine version bumps; these two settings are what turn a freshly published CVE into an immediate PR that ignores the cooldown.
2. Optionally force the first run at **Insights → Dependency graph → Dependabot** → `Check for updates`. Without it, the first PRs simply appear on the next scheduled Monday.

### 8i. (GitLab only) Commit and push `.gitlab-ci.yml`

Now that publishing-from-CI will actually work:

```bash
git add .gitlab-ci.yml
git commit -m "ci: add publish pipeline"
git push
```

The `test` stage runs on this commit (no tag → no publish stage).

### 8j. Subsequent releases (both platforms)

```bash
pnpm version patch         # creates commit + tag for next version
git push --follow-tags     # CI publishes via OIDC
```

For **GitHub**, the tag push creates a separate workflow run with `github.ref = refs/tags/vX.Y.Z`; that run's `publish-npm` job satisfies the if-condition and publishes, then `github-release` creates a GitHub Release with git-cliff-generated changelog notes for that tag. If the user accidentally pushes only the branch (forgets `--follow-tags`), the publish-npm job in the branch run will be skipped, not failed — the symptom is "tag exists locally, never published". Recovery: `git push origin vX.Y.Z` to push the missing tag.

For **GitLab**, the tag push triggers the pipeline; `publish-npm` runs because the `$CI_COMMIT_TAG` rule matches.

## Phase 9 — Common pitfalls to surface

When asked for review or to debug a release problem, check these first:

- **Tests directory tracked?** Is `tests/` in `git ls-files`? If not, look for an over-broad `.gitignore` rule like `/test*`.
- **Version mismatch?** Is the package version on npm matching `package.json`? If a tag was pushed but never published, the CI publish job likely failed before `pnpm publish` (check the version-match step) — fix `package.json`, retag, re-push.
- **Trusted Publisher binding identical to repo path?** After deleting/recreating a repo, the path stays the same so the binding still works, but verify on the npm page. After a rename, a transfer or a fork, update both the binding and `repository.url` in `package.json`.
- **GitLab: `.gitlab-ci.yml` committed before first manual `pnpm publish`?** If yes, the first-release tag triggered a pipeline that failed because Trusted Publisher wasn't bound yet — recover by configuring Trusted Publisher and bumping to the next patch.
- **GitHub: `publish-npm` job shows "Skipped" on the tag run?** That means the run was actually a branch push, not a tag push (check `github.ref` in the run logs). The user probably pushed without `--follow-tags`. Push the tag explicitly: `git push origin vX.Y.Z`.
- **GitHub: re-running a "Skipped" job stays skipped.** Re-runs preserve the original `github.ref`. To get a tag-push event, delete and re-push the tag: `git push origin :refs/tags/vX.Y.Z` then `git push origin vX.Y.Z`.
- **GitHub: release created but notes empty?** The `github-release` job needs `fetch-depth: 0` so git-cliff sees the full history and tags — a shallow checkout leaves no commits in range. Also confirm `--skip-commit` uses the full `${{ github.sha }}` (a truncated hash won't drop the version-bump commit, and an over-aggressive range could hide everything).
- **GitHub: release step fails with 403?** The `github-release` job needs `permissions: contents: write`; the file's top-level `contents: read` must be overridden inside that job.
- **GitHub: Dependabot completely silent?** Usually one of three things: the config never reached the default branch (a `dependabot.yml` sitting on a feature branch is invisible), `Dependabot alerts` were never switched on in Settings → Code security, or every candidate update is still inside its cooldown window. `Insights → Dependency graph → Dependabot` shows the last run — a single YAML typo makes Dependabot reject the whole file, and that log is the only place it says so.
- **Setup or publish fails on the pnpm version?** `packageManager` must name pnpm 11 or newer: `pnpm/setup` installs nothing older, and older releases leave publishing to the npm CLI.
- **CI install fails with `ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION` or `ERR_PNPM_IGNORED_BUILDS`?** The lockfile went in without the matching `pnpm-workspace.yaml` entries (step 8a). Run `pnpm install` locally, decide what it asks, and commit both files.
- **tsdown: `dist/` empty in published tarball?** The `prepublishOnly` script (Variants B and C) builds `dist/` before publish, both locally and inside CI's `pnpm publish` step. If it's missing, `pnpm pack` to inspect the tarball — if `dist/` isn't in there, `prepublishOnly` failed silently; check the publish job log for the build step's output.
- **tsdown: ESM and CJS outputs disagree?** A test that loads both `dist/index.mjs` and `dist/index.cjs` with the same seeded inputs catches transform drift between the two formats. Recommended whenever the source uses randomness, time, or `import.meta`.
- **TypeScript: `pnpm test` runs no `.ts` tests, or fails on the `.ts` extension?** Node is older than 22.18, the first release that strips types by default. Switch to the Node version in `devEngines`.
- **TypeScript: `tsc` rejects an `enum`, a `namespace` or a parameter property (TS1294)?** `erasableSyntaxOnly` allows only syntax Node can strip. Use a union type or an `as const` object, a plain module, and explicit fields.
- **TypeScript: `tsc` reports an `--isolatedDeclarations` error (TS9xxx)?** An export lacks an explicit type. Annotate its return or value type.
- **TypeScript: `build.test.ts` fails on a missing `.d.mts` or `.d.cts`?** Check `dts: true` in `tsdown.config.ts` and the `types` entries in `exports`.