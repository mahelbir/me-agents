#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";

const [repo, ref, ...dirs] = process.argv.slice(2);
if (!repo || !ref || !dirs.length) {
  console.error("usage: match-source.mjs <git-repo> <tag-or-sha> <artifact-dir> [artifact-dir...]");
  process.exit(2);
}

const tree = execFileSync("git", ["-C", repo, "ls-tree", "-r", ref], { encoding: "utf8", maxBuffer: 1 << 28 });
const blobs = new Set();
const pathsByName = new Map();
for (const line of tree.split("\n")) {
  const m = /^\d+ blob ([0-9a-f]{40})\t(.+)$/.exec(line);
  if (!m) continue;
  blobs.add(m[1]);
  const name = basename(m[2]);
  if (!pathsByName.has(name)) pathsByName.set(name, []);
  pathsByName.get(name).push(m[2]);
}

const gitBlobSha = (buf) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
const isBuildOutput = (rel) => /\.(m?js|cjs|css|map)$/i.test(rel);
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

let hasUnexplained = false;
for (const dir of dirs) {
  let identical = 0;
  const built = [];
  const differs = [];
  const extra = [];
  for (const file of walk(dir)) {
    if (basename(file) === ".DS_Store") continue;
    const rel = relative(dir, file).split(sep).join("/");
    const buf = readFileSync(file);
    if (blobs.has(gitBlobSha(buf))) {
      identical++;
      continue;
    }
    const candidates = pathsByName.get(basename(rel)) || [];
    if (isBuildOutput(rel)) built.push({ rel, size: buf.length, candidates });
    else if (candidates.length) differs.push({ rel, size: buf.length, candidates });
    else extra.push({ rel, size: buf.length });
  }
  if (differs.length || extra.length) hasUnexplained = true;
  console.log(`== ${dir}`);
  console.log(`identical to a file in ${ref}: ${identical}`);
  console.log(`built output (JS/CSS), check each with bundle-diff: ${built.length}`);
  for (const b of built) console.log(`  built    ${b.rel} (${b.size} B)${b.candidates.length ? `  source: ${b.candidates.slice(0, 3).join(", ")}` : ""}`);
  console.log(`DIFFERS from the source file of the same name: ${differs.length}`);
  for (const d of differs) console.log(`  DIFFERS  ${d.rel} (${d.size} B) vs ${d.candidates.slice(0, 3).join(", ")}`);
  console.log(`EXTRA, no source file of that name: ${extra.length}`);
  for (const e of extra) console.log(`  EXTRA    ${e.rel} (${e.size} B)`);
}
process.exit(hasUnexplained ? 1 : 0);
