# Migrate an existing npm package from Babel to tsdown

This is a **manual reference**, not part of the default `setup-npm-package` flow. Only consult this file when the user
explicitly asks to migrate an existing Babel-based dual ESM+CJS package over to tsdown. Do not auto-load it for
fresh-package bootstraps.

The migration is mechanical but touches several files. The end state matches Variant B in `../SKILL.md` (tsdown,
`dist/`, `.npmrc`, sort-package-json field order). Read that section first if you need a refresher on the target shape.

## What changes

| Concern                 | Babel setup                                   | tsdown setup                                                                 |
|-------------------------|-----------------------------------------------|------------------------------------------------------------------------------|
| Bundler                 | `@babel/cli` + `@babel/preset-env` + plugins  | `tsdown` (Rolldown-based)                                                    |
| Config file             | `.babelrc`                                    | `tsdown.config.js`                                                           |
| Output dir              | `lib/esm/` + `lib/cjs/`                       | `dist/` (flat)                                                               |
| Output extensions       | `.mjs` / `.cjs` (via `--out-file-extension`)  | `.mjs` / `.cjs` (via `fixedExtension: true`)                                 |
| Build scripts           | `build:esm` + `build:cjs` + `build` (chained) | single `build` command                                                       |
| Cross-platform lockfile | not needed (no native bindings)               | needs `.npmrc include=optional` (Rolldown ships per-platform N-API bindings) |
| Lockfile recovery       | manual `npm i`                                | dedicated `relock` script                                                    |

Public API and the `exports` map's *keys* (`.`, `./node`, etc.) do not change. Only the **target paths** inside
`exports` change, so the migration is a **semver MINOR or PATCH** (not breaking) — consumers' import statements still
work.

## Step-by-step

### 1. Inspect the existing setup

Before touching anything, capture the current state so you can preserve it accurately:

```bash
ls -la                           # spot .babelrc, lib/, .gitignore, .npmrc, etc.
cat package.json                 # capture scripts, exports, devDependencies, version
cat .babelrc                     # confirm what Babel was doing (extension rewrite, import-meta transform, target node version)
grep -rn '"lib/' package.json    # find every reference to the old output path
```

Make sure you know:

- The current Node target (from `.babelrc` `targets.node`) — usually `18`. Carry this over to `tsdown`
  `target: "node<N>"`.
- The entry points and whether there are multiple (each becomes a tsdown `entry` array element).
- Whether the package uses `import.meta.url` in source — tsdown handles this natively for ESM. For CJS, tsdown bundles
  inline so it just works; the old `babel-plugin-transform-import-meta` workaround is no longer needed.

### 2. Remove Babel artifacts

```bash
rm .babelrc
```

Update `package.json` to remove every Babel-related dependency and script. Specifically:

- Delete from `devDependencies`: `@babel/cli`, `@babel/core`, `@babel/preset-env`,
  `babel-plugin-replace-import-extension`, `babel-plugin-transform-import-meta`, `cross-env` (unless used elsewhere).
- Delete from `scripts`: `build:esm`, `build:cjs`, and the chained `build` script.

### 3. Add `tsdown.config.js`

Copy `../assets/tsdown.config.js` to the project root, then adjust `entry` to match the package's actual source files.
Single-entry packages keep `["src/index.js"]`; multi-entry packages list every source file that has an `exports` key (
e.g., `["src/index.js", "src/node.js"]`).

The defaults (`platform: "node"`, `target: "node18"`, `fixedExtension: true`, `clean: true`) are right for most cases.
Only change `target` if the package's `engines.node` is higher.

### 4. Add `.npmrc`

```bash
echo "include=optional" > .npmrc
```

This is critical: Rolldown's native bindings are platform-specific optional dependencies. Without this flag,
`npm install` on macOS won't write Linux's transitive deps (`@emnapi/*`) into the lockfile, and CI's `npm ci` on Linux
will fail with `Missing: @emnapi/core from lock file`.

### 5. Rewrite `package.json`

The shape needs to change in several places. Edit in this order:

**Scripts** — replace the build script and add `relock`:

```json
"scripts": {
  "build": "tsdown",
  "test": "node --test",
  "prepublishOnly": "npm run build && npm test",
  "relock": "rm -rf node_modules package-lock.json && NODE_ENV= npm install --include=dev --include=optional"
}
```

Scripts go in lifecycle order, not alphabetical — see SKILL.md's "Field order" section for the rationale.

`node --test` (parameterless) auto-discovers `*.test.js` files under cwd. If the existing script used a quoted glob (
`node --test 'tests/**/*.test.js'`), drop the glob — it doesn't work on older Node 18 patch versions anyway.

**Exports** — change every `./lib/esm/...mjs` → `./dist/<name>.mjs` and `./lib/cjs/...cjs` → `./dist/<name>.cjs`. The
`<name>` matches the basename of the entry file (e.g., `src/index.js` → `dist/index.{mjs,cjs}`).

**Files** — replace `lib/**/*` with `dist/**/*`.

**Add** (if missing):

- `"engines": { "node": ">=18.0.0" }` — documents the Node baseline.
  qualify; packages that register global handlers or run init code on import do not).

**Add `tsdown` to `devDependencies`** at its latest release, as a caret range of the version `npm view tsdown version` prints.

**Field order** — once the edits are done, run `npx sort-package-json package.json` to put everything in the canonical
order. Within `scripts`, keys also get sorted alphabetically.

### 6. Update `.gitignore`

Replace any `lib/` or `/lib/` entry with `dist/` (or `/dist/`). If the project already had `lib/` gitignored, drop the
old entry — keeping both is harmless but noisy.

### 7. Regenerate the lockfile (cross-platform clean)

```bash
npm run relock
```

This deletes `node_modules` + `package-lock.json` and reinstalls with all platform variants resolved. Verify with:

```bash
grep "node_modules/@emnapi" package-lock.json
```

You should see three entries (`core`, `runtime`, `wasi-threads`). If only `wasi-threads` shows up, the install missed
the cross-platform bindings — rerun with `npm install --force --include=dev --include=optional` to break out of cached
resolution.

### 8. Update tests, instruction files, and any other `lib/`-referencing files

Sweep the repo for leftover `lib/esm` / `lib/cjs` / `/lib/` and rewrite each hit. **Open the actual project file — do
not assume it matches `../assets/build.test.js` by inspection.**

```bash
grep -rn 'lib/esm\|lib/cjs\|/lib/' --include='*.js' --include='*.md' --include='*.MD' --include='*.json' --include='*.yml' . \
  | grep -v node_modules | grep -v package-lock
```

Typical hits: `tests/build.test.js` (`ESM_PATH` / `CJS_PATH` constants → `dist/index.mjs` + `dist/index.cjs`),
instruction files such as `AGENTS.md`, `CLAUDE.md` and their `.local` variants in any letter case (Babel / `.babelrc` /
`babel-plugin-*` mentions), `README.md` examples, custom CI steps.

### 9. Verify

```bash
npm run build                    # should produce dist/<name>.{mjs,cjs} and a shared <name>-<hash>.cjs chunk
ls dist/                         # confirm expected files
npm test                         # should pass, including any updated parity/build tests
```

**Confirm `skipped 0`** in the `npm test` summary. If build.test.js shows `# build artifacts missing` while `dist/`
exists, Step 8 was incomplete — fix `ESM_PATH` / `CJS_PATH` in `tests/build.test.js` and rerun until skip count is
zero.

If multiple entries share code, tsdown emits a hashed CJS chunk (e.g., `dist/index-BewxQro1.cjs`) that both entries'
`.cjs` files `require()`. The chunk is part of `files: ["dist/**/*"]`, so it ships automatically. Never reference the
chunk path from `exports`.

### 10. Commit and release

Treat the migration as a single conventional commit:

```bash
git add -A
git commit -m "build: migrate from babel to tsdown"
npm version patch                # 17.0.0 → 17.0.1 (or minor if you want to signal the build-system change)
git push --follow-tags
```

The version bump is **PATCH** (or MINOR if you want to signal the change) — the public API didn't change, only internal
build paths. Don't use MAJOR unless an `exports` key was actually removed or renamed.

## Things that look like problems but aren't

- **`dist/<entry>-<hash>.cjs` keeps changing between builds.** It's a content-hash; it only changes when the source
  changes. Stable across rebuilds of the same source.
- **`tsdown` build log shows `[ESM] dist/index.mjs` then `[CJS] dist/index.cjs` separately.** That's two parallel build
  passes by design, not duplicate work.
- **`npm warn using --force` during `relock`.** The `relock` script does not use `--force` by default. If you ran it
  manually with `--force`, the warning is harmless — it just disables peer-dep / engines / lockfile-integrity guards for
  the duration of that install. Bundlers like Rolldown sometimes need this when first regenerating a stuck lockfile, but
  it shouldn't be a steady-state thing.

## When this migration is NOT a good idea

- The package targets browsers as a primary platform AND ships an IIFE/UMD bundle. tsdown does support IIFE but the
  ecosystem for browser bundling is better served by Vite or Rollup directly.
- The source uses Babel-specific transforms (decorators stage-2, React JSX with custom pragma, very old
  `@babel/preset-env` configurations) that need explicit handling. tsdown is Rolldown-based and follows
  esbuild-compatible syntax — most modern ES2022 code works untouched, but exotic Babel pipelines may require additional
  config.