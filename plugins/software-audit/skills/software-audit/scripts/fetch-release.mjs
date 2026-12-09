#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";

const [repo, tag, outDir, ...assetPatterns] = process.argv.slice(2);
if (!repo || !tag || !outDir) {
  console.error("usage: fetch-release.mjs <owner/repo> <tag> <out-dir> [asset-pattern...]");
  process.exit(2);
}

const runGh = (args, stdout) => {
  const gh = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["inherit", stdout, "inherit"] });
  if (gh.error) {
    console.error(`gh: ${gh.error.message}`);
    process.exit(127);
  }
  if (gh.status !== 0) process.exit(gh.status ?? 1);
  return gh.stdout;
};

const extractArchive = (archive, dir) => {
  mkdirSync(dir, { recursive: true });
  const unzip = spawnSync("unzip", ["-qo", archive, "-d", dir], { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
  if ([0, 1].includes(unzip.status)) {
    process.stderr.write(unzip.stderr);
    return;
  }
  const tar = spawnSync("tar", ["-xf", archive, "-C", dir], { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
  if (tar.status === 0) return;
  console.error(`not extracted: ${archive}\n  unzip: ${unzip.error?.message || unzip.stderr.trim()}\n  tar: ${tar.error?.message || tar.stderr.trim()}`);
};

const hashFile = async (file) => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};

const tagDir = join(outDir, tag);
const downloadDir = join(tagDir, "dl");
const extractDir = join(tagDir, "x");
const releaseFile = join(tagDir, "release.json");
rmSync(tagDir, { recursive: true, force: true });
mkdirSync(downloadDir, { recursive: true });
mkdirSync(extractDir, { recursive: true });

runGh(["release", "download", tag, "-R", repo, "-D", downloadDir, "--clobber", ...assetPatterns.flatMap((pattern) => ["-p", pattern])], "inherit");

const releaseJson = runGh(
  ["api", `repos/${repo}/releases/tags/${tag}`, "--jq", "{tag: .tag_name, draft, prerelease, published_at, author: .author.login, assets: [.assets[] | {name, size, digest, uploader: .uploader.login}]}"],
  "pipe",
);
writeFileSync(releaseFile, releaseJson);

const assetNames = readdirSync(downloadDir).filter((name) => !name.startsWith(".")).sort();
for (const name of assetNames) {
  if (/\.(zip|crx|xpi)$/.test(name)) extractArchive(join(downloadDir, name), join(extractDir, basename(name, extname(name))));
}

const assetHashes = await Promise.all(assetNames.map((name) => hashFile(join(downloadDir, name))));
writeFileSync(join(tagDir, "sha256.txt"), assetNames.map((name, i) => `${assetHashes[i]}  ${name}\n`).join(""));

console.log(`release:   ${releaseFile}`);
console.log(`downloads: ${downloadDir}`);
console.log(`extracted: ${extractDir}`);
process.stdout.write(releaseJson);
