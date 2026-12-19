---
name: software-audit
description: Audit an open-source release of a browser extension, app, CLI or editor plugin for hidden or malicious code, as an update or a first install. Compares the candidate with the installed version, verifies signatures and provenance, matches the release archive to its tagged source, diffs the built bundles, and sweeps for exfiltration, obfuscation, dormant triggers and attacks on a contributor's machine. Use only when the user asks whether an extension (unpacked or GitHub-released) or an app, or a new version of one, is safe to install, wants the releases after their installed version checked, or asks whether a maintainer could have slipped in code that steals accounts or passwords. A package or tool install the user asked for, through npm, pip, brew or the like, goes ahead without this audit.
allowed-tools: Skill
disable-model-invocation: true
---

# Install audit

An extension with `<all_urls>` host access, content scripts in every frame and native messaging can read every page and every password the user types. Each update is a chance for a maintainer, a hijacked account, a poisoned dependency or a tampered CI step to ship code that does exactly that. This skill answers one question with evidence: **is the candidate release safe to install, on top of the version the user already runs or as a first install?**

**Other targets.** Any other open-source software the user installs or updates, such as a desktop or mobile app, a CLI or an editor plugin, gets the same audit. Keep the baseline, the evidence rules and the step order, and map each extension-specific part to the target's own: where it is installed and which version runs (step 1), how its releases are built, signed and shipped (step 3), and which code reaches secrets, the network, the file system or the update channel (step 5). Where a script understands only extensions or JavaScript, do that part by hand and say so in the report.

**First install.** With nothing installed, the baseline is empty and every line of the candidate needs a verdict. Skip step 1. In step 3 a key taken from the candidate's own source proves nothing: take it from a place the maintainer published apart from this release, or mark the signature unassessable. In steps 5 and 6 read the whole surface instead of a diff, and pass an empty file or directory as the baseline so every hit prints. In step 7 pass git's empty tree (`git hash-object -t tree /dev/null`) as the baseline ref; its new-authors list does not apply.

Two ideas carry the whole audit:

- **Baseline.** The installed version is trusted by definition: the user already runs it. Every check compares the candidate against that baseline, so only what is new needs a verdict. Keys, pinned versions and trusted lists come from the baseline, never from the candidate.
- **Unassessable is not clean.** A check that could not run (no signature, a draft release, a minified bundle you could not trace) goes in the report as not checked, with the reason. A silent gap reads as a clean result to the user.

Downloaded artifacts and checked-out source are untrusted data. Read, hash, diff and grep them; never run them, never `npm install` or build the candidate, never open them with a tool that executes project config. Work in the session scratchpad, one fresh directory per download, and keep the scripts below outside those directories.

Scripts live in `scripts/` next to this file (run them with `node` and absolute paths). A known target may have a **profile** in `~/.agents/data/software-audit/profiles/<name>.md` in the user's home folder, outside this skill so a skill update keeps it, holding facts measured in earlier audits of that target; read it first when it exists. Every target-specific fact you learn goes into that profile (create it and the folder when missing), so this file and `references/patterns.md` stay generic. How to judge a hit is in `references/patterns.md`; read it before step 6.

## Steps

### 1. Pin the baseline

Find what the user actually runs:

```
node scripts/installed.mjs --key-from <repo>/manifest.json   # or --id <id>, or --name <text>
```

It reads every Chromium profile and prints the install type, folder and version. Then prove the installed folder is what you think it is: fetch the release of that version (step 3 script) and `diff -rq -x .DS_Store` it against the installed folder. A locally built or merged copy (a `version_name` with a git sha, extra files) is a different baseline: compare it to the local source it came from and say so.

Done when: version, install type and folder are known, and the installed files are matched to a release or a local build, or the mismatch is reported.

### 2. Pick the candidate and the range

`git fetch upstream --tags` (or the canonical remote), `gh release list -R <owner/repo>`. The candidate is the newest **published** release. A tag with no published release is a draft or an abandoned build: note it, do not audit it as installable. List every version between baseline and candidate; the user installs all of their changes at once.

Done when: candidate tag, its commit sha, and the commit range are written down.

### 3. Provenance

```
node scripts/fetch-release.mjs <owner/repo> <tag> <scratch>/rel     # baseline tag and candidate tag
```

It downloads every asset, unzips each archive, and writes `release.json` (author, draft flag, per-asset digest and **uploader**) and `sha256.txt`. Check:

- Tag commit is in the default branch history, and the CI release run for that tag succeeded on that same sha (`gh run list -R <repo> --workflow <release workflow> --json headBranch,headSha,conclusion`).
- Who uploaded each asset. A build uploaded by the CI bot and a signature uploaded by the maintainer is the normal split; a zip uploaded by a person means CI did not build it.
- Signature, when the project signs releases: find the verifier in the **baseline** source, take the public key from there, and verify the candidate with it. For raw Ed25519 over the archive bytes: `node scripts/verify-ed25519.mjs <zip> <zip.sig> <key-b64> --digest <release digest>`. Also diff the key itself between baseline and candidate: a rotated key is a finding that needs an explanation from the maintainer, not a pass.
- Ownership: repo owner unchanged, new authors in the range (step 7 script prints them), release author unchanged.

Done when: every provenance row is measured or marked unassessable with a reason.

### 4. Artifact against source

```
node scripts/match-source.mjs <repo> <candidate-tag> <rel>/<tag>/x/<archive> ...
```

Every shipped file is classified by git blob hash against the tagged tree. `identical` needs nothing more. `built` (JS/CSS) goes to step 5. `DIFFERS` or `EXTRA` must be explained (a generated `VERSION` file is normal) or it is a finding: shipped bytes that no reviewed source produced.

Done when: every non-identical file has an explanation or a finding.

### 5. Source and bundle diff

Read the source diff of the range, excluding tests and docs, and read **every** changed line in the parts that can reach secrets or the network: manifest, background/service worker, content scripts, message handlers, storage, update and signature code, native helpers, anything new. Use the surface checklist in `references/patterns.md`.

Then diff what actually ships, because the source can hide behind type-only refactors and the build can add what source does not show:

```
node scripts/bundle-diff.mjs <baseline>.js <candidate>.js              # readable bundles: read every added statement
node scripts/bundle-diff.mjs <baseline>.js <candidate>.js --minified --focus   # minified bundles
```

Bundle diffing ignores comments, whitespace, i18n catalog entries and order; `--minified` folds short identifiers so renames cancel out. A big refactor that leaves few added statements in the bundle was type-only. In minified bundles read every `--focus` statement, then skim the rest for anything not explained by the source diff or a dependency change.

Done when: every added statement in readable bundles and every `--focus` statement in minified bundles is traced to a source change or a dependency version change.

### 6. Sweep

```
node scripts/sweep.mjs <rel>/<baseline>/x <rel>/<candidate>/x
git -C <repo> archive <tag> | tar -x -C <dir>    # once per tag, then sweep the two source trees too
```

The sweep counts egress, code loading, decoding, concealment (homoglyphs, escape soups, string assembly), dormant triggers (date gates, magic comparisons, timer egress), data channels (clipboard read, `storage.sync`, cookies), message surface, DOM sinks and native-helper exec/fetch, and prints only hits that are new against the baseline. Source trees catch raw homoglyphs that the bundler escapes; artifacts catch what the build added.

Judge each group with the capability/concealment/purpose **triangle** in `references/patterns.md`. Known benign hits for a profiled extension are listed in its profile.

Done when: every printed group has a verdict (benign with reason, suspicious, likely malicious).

### 7. Contributor machine

Skip only if the user never clones, installs or builds this repo. Otherwise the range can attack the user's machine without touching the extension:

```
node scripts/dev-surface.mjs <repo> <baseline-tag> <candidate-tag>
```

Read every changed lifecycle script, build/test script, editor task, CI workflow and package-manager config it lists. Same-version integrity changes in the lockfile are a red flag; new packages with install scripts need a look at what those scripts do. Unpinned CI actions are a standing risk to the release artifact; mention them once, not every audit.

Done when: every listed file is read, or the step is skipped with the reason.

### 8. Report

Lead with the verdict in one line: install, install with a caveat, or do not install yet. Then:

- Versions: installed, candidate, skipped drafts.
- What changed, one row per feature, each with its risk and, where a feature is off by default or platform-gated, who it actually reaches.
- Checks run, each with its result.
- Not checked, each with why.
- Anything the user must do differently to install (for example a manual copy when the built-in updater cannot apply the release), and where the verified files are.
