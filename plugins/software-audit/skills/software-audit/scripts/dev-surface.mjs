#!/usr/bin/env node
import { execFileSync } from "node:child_process";

const [repo, oldRef, newRef] = process.argv.slice(2);
if (!repo || !oldRef || !newRef) {
  console.error("usage: dev-surface.mjs <git-repo> <baseline-ref> <candidate-ref>\n  what the new range would run on a contributor's machine (install, build, test, editor, CI)");
  process.exit(2);
}

const git = (...a) => {
  try {
    return execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
};
const show = (ref, path) => git("show", `${ref}:${path}`);
const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const section = (title) => console.log(`\n== ${title}`);

const changed = git("diff", "--name-status", "-M", oldRef, newRef).trim().split("\n").filter(Boolean);
const paths = changed.map((l) => l.split("\t").slice(1));

section("package manifests: lifecycle and run scripts");
const LIFECYCLE = /^(pre|post)?(install|prepare|prepack|postpack|publish|prepublishOnly|uninstall)$/;
for (const [, path] of paths.filter(([, p]) => /(^|\/)package\.json$/.test(p || ""))) {
  const a = json(show(oldRef, path))?.scripts || {};
  const b = json(show(newRef, path))?.scripts || {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[k] === b[k]) continue;
    const tag = LIFECYCLE.test(k) ? "LIFECYCLE" : "script";
    console.log(`${tag.padEnd(9)} ${path} ${k}: ${a[k] ?? "(none)"}  ->  ${b[k] ?? "(removed)"}`);
  }
  const da = json(show(oldRef, path)) || {};
  const db = json(show(newRef, path)) || {};
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "packageManager", "engines"]) {
    const x = JSON.stringify(da[field] ?? null);
    const y = JSON.stringify(db[field] ?? null);
    if (x !== y) console.log(`field     ${path} ${field}: ${x} -> ${y}`);
  }
}

section("files a contributor executes or an editor/CI runs (changed in range)");
const DEV = /^(scripts|tools|bin|test|tests|test-harness|e2e|\.github|\.vscode|\.idea|\.husky|\.githooks|\.devcontainer|\.circleci)\/|(^|\/)(Makefile|Taskfile\.ya?ml|justfile|Dockerfile|docker-compose\.ya?ml|\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.c?js|pnpm-workspace\.yaml|\.nvmrc|\.node-version|lefthook\.ya?ml|[^/]*\.config\.(c|m)?[jt]s|tsconfig[^/]*\.json|setup\.py|pyproject\.toml|build\.rs)$/;
for (const [status, ...rest] of changed.map((l) => l.split("\t"))) {
  const p = rest[rest.length - 1];
  if (DEV.test(p)) console.log(`${status.padEnd(5)} ${rest.join(" -> ")}`);
}

section("registry and package-manager config at candidate");
for (const f of [".npmrc", ".yarnrc", ".yarnrc.yml", "pnpm-workspace.yaml"]) {
  const t = show(newRef, f);
  if (t) for (const l of t.split("\n")) if (/registry|always-auth|_auth|ignore-scripts|onlyBuiltDependencies|neverBuiltDependencies/i.test(l)) console.log(`${f}: ${l.trim()}`);
}

section("CI actions not pinned to a full commit SHA (candidate)");
const wf = git("ls-tree", "-r", "--name-only", newRef, ".github/workflows").trim().split("\n").filter(Boolean);
const oldUses = new Set();
for (const f of git("ls-tree", "-r", "--name-only", oldRef, ".github/workflows").trim().split("\n").filter(Boolean)) {
  for (const m of show(oldRef, f).matchAll(/uses:\s*([^\s#]+)/g)) oldUses.add(`${f}|${m[1]}`);
}
for (const f of wf) {
  for (const m of show(newRef, f).matchAll(/uses:\s*([^\s#]+)/g)) {
    const ref = m[1];
    const isPinned = /@[0-9a-f]{40}$/.test(ref) || ref.startsWith("./") || ref.startsWith("docker://");
    const isNew = !oldUses.has(`${f}|${ref}`);
    if (!isPinned || isNew) console.log(`${isNew ? "NEW " : "    "}${isPinned ? "pinned  " : "UNPINNED"} ${f}: ${ref}`);
  }
}

section("lockfile: added, removed, and same-version integrity changes");
const lockIntegrity = (ref) => {
  const map = new Map();
  const npm = json(show(ref, "package-lock.json"));
  if (npm?.packages) {
    for (const [p, v] of Object.entries(npm.packages)) {
      if (!p) continue;
      map.set(`${p.replace(/^.*node_modules\//, "")}@${v.version}`, { integrity: v.integrity || "", hasInstallScript: !!v.hasInstallScript });
    }
    return { kind: "package-lock.json", map };
  }
  const pnpm = show(ref, "pnpm-lock.yaml");
  if (pnpm) {
    let current = null;
    let isPackages = false;
    for (const line of pnpm.split("\n")) {
      if (/^packages:\s*$/.test(line)) {
        isPackages = true;
        continue;
      }
      if (/^\S/.test(line)) isPackages = false;
      if (!isPackages) continue;
      const key = /^ {2}['"]?([^'"\s][^'"]*?)['"]?:\s*$/.exec(line);
      if (key) {
        current = key[1];
        map.set(current, { integrity: "", hasInstallScript: false });
        continue;
      }
      const integ = /integrity:\s*([^,}\s]+)/.exec(line);
      if (current && integ) map.get(current).integrity = integ[1];
      if (current && /requiresBuild:\s*true|hasInstallScript:\s*true/.test(line)) map.get(current).hasInstallScript = true;
    }
    return { kind: "pnpm-lock.yaml", map };
  }
  const yarn = show(ref, "yarn.lock");
  if (yarn) {
    let current = null;
    for (const line of yarn.split("\n")) {
      const head = /^"?([^\s"].*?)"?:\s*$/.exec(line);
      if (head) current = head[1].split(",")[0].trim();
      const integ = /^\s+(?:integrity|checksum)\s+"?([^"\s]+)/.exec(line);
      const ver = /^\s+version\s+"?([^"\s]+)/.exec(line);
      if (current && ver) {
        const name = current.replace(/@[^@]*$/, "");
        current = `${name}@${ver[1]}`;
        map.set(current, { integrity: "", hasInstallScript: false });
      }
      if (current && integ && map.has(current)) map.get(current).integrity = integ[1];
    }
    return { kind: "yarn.lock", map };
  }
  return { kind: null, map };
};
const la = lockIntegrity(oldRef);
const lb = lockIntegrity(newRef);
if (!lb.kind) console.log("no lockfile at candidate: dependency versions are not pinned (UNASSESSABLE)");
else {
  if (la.kind && la.kind !== lb.kind) console.log(`lockfile format changed: ${la.kind} -> ${lb.kind} (versions compared by name@version)`);
  const added = [...lb.map.keys()].filter((k) => !la.map.has(k));
  const removed = [...la.map.keys()].filter((k) => !lb.map.has(k));
  const rewritten = [...lb.map.keys()].filter((k) => la.map.has(k) && la.map.get(k).integrity && lb.map.get(k).integrity && la.map.get(k).integrity !== lb.map.get(k).integrity);
  console.log(`added ${added.length}, removed ${removed.length}, SAME VERSION NEW INTEGRITY ${rewritten.length}`);
  for (const k of rewritten) console.log(`  INTEGRITY ${k}`);
  for (const k of added) console.log(`  added     ${k}${lb.map.get(k).hasInstallScript ? "  [install script]" : ""}`);
  if (removed.length <= 40) for (const k of removed) console.log(`  removed   ${k}`);
}

section("authors in range never seen before the baseline");
const before = new Set(git("log", "--format=%aE", oldRef).split("\n").filter(Boolean));
const inRange = git("log", "--format=%aE%x09%aN%x09%h%x09%s", `${oldRef}..${newRef}`).split("\n").filter(Boolean);
const fresh = inRange.filter((l) => !before.has(l.split("\t")[0]));
if (!fresh.length) console.log(`none (${inRange.length} commits, all by earlier authors)`);
for (const l of fresh) console.log(`  ${l.split("\t").join("  ")}`);
