#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { isAbsolute, join } from "node:path";

const args = process.argv.slice(2);
const opt = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args.includes("-h") || args.includes("--help")) {
  console.log("usage: installed.mjs [--id <extension-id>] [--key-from <manifest.json>] [--name <text>]\nwith no filter: lists every unpacked extension in every Chromium profile");
  process.exit(0);
}

const idFromKey = (key) =>
  [...createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32)]
    .map((c) => String.fromCharCode(97 + parseInt(c, 16)))
    .join("");

let wantedId = opt("--id");
const keyFrom = opt("--key-from");
if (!wantedId && keyFrom) {
  const key = JSON.parse(readFileSync(keyFrom, "utf8")).key;
  if (!key) {
    console.error(`no "key" in ${keyFrom}`);
    process.exit(2);
  }
  wantedId = idFromKey(key);
}
const wantedName = opt("--name")?.toLowerCase();

const home = homedir();
const os = platform();
const browserRoots = {
  darwin: [
    ["Chrome", "Library/Application Support/Google/Chrome"],
    ["Chrome Beta", "Library/Application Support/Google/Chrome Beta"],
    ["Chrome Canary", "Library/Application Support/Google/Chrome Canary"],
    ["Chromium", "Library/Application Support/Chromium"],
    ["Brave", "Library/Application Support/BraveSoftware/Brave-Browser"],
    ["Edge", "Library/Application Support/Microsoft Edge"],
    ["Vivaldi", "Library/Application Support/Vivaldi"],
    ["Arc", "Library/Application Support/Arc/User Data"],
  ],
  win32: [
    ["Chrome", "AppData/Local/Google/Chrome/User Data"],
    ["Chromium", "AppData/Local/Chromium/User Data"],
    ["Brave", "AppData/Local/BraveSoftware/Brave-Browser/User Data"],
    ["Edge", "AppData/Local/Microsoft/Edge/User Data"],
    ["Vivaldi", "AppData/Local/Vivaldi/User Data"],
  ],
  linux: [
    ["Chrome", ".config/google-chrome"],
    ["Chromium", ".config/chromium"],
    ["Brave", ".config/BraveSoftware/Brave-Browser"],
    ["Edge", ".config/microsoft-edge"],
    ["Vivaldi", ".config/vivaldi"],
  ],
}[os] || [];

const LOCATIONS = { 1: "store", 2: "external-pref", 3: "external-registry", 4: "unpacked", 5: "component", 6: "external-pref-download", 7: "external-policy-download", 8: "command-line", 9: "external-policy", 10: "external-component" };

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

const localizedName = (dir, manifest) => {
  const raw = String(manifest?.name || "");
  const m = /^__MSG_(\w+)__$/.exec(raw);
  if (!m) return raw;
  const catalog = readJson(join(dir, "_locales", manifest.default_locale || "en", "messages.json")) || {};
  const hit = Object.entries(catalog).find(([k]) => k.toLowerCase() === m[1].toLowerCase());
  return hit?.[1]?.message || raw;
};

const resolveDir = (profileDir, id, entry) => {
  if (entry.path && isAbsolute(entry.path)) return entry.path;
  if (entry.path) return join(profileDir, "Extensions", entry.path);
  const base = join(profileDir, "Extensions", id);
  if (!existsSync(base)) return null;
  const versions = readdirSync(base).sort();
  return versions.length ? join(base, versions[versions.length - 1]) : null;
};

const rows = [];
for (const [browser, rel] of browserRoots) {
  const root = join(home, rel);
  if (!existsSync(root)) continue;
  for (const profile of readdirSync(root)) {
    if (profile !== "Default" && !/^Profile \d+$/.test(profile)) continue;
    const profileDir = join(root, profile);
    const settings = {};
    for (const file of ["Preferences", "Secure Preferences"]) {
      Object.assign(settings, readJson(join(profileDir, file))?.extensions?.settings || {});
    }
    for (const [id, entry] of Object.entries(settings)) {
      if (wantedId && id !== wantedId) continue;
      const location = LOCATIONS[entry.location] || String(entry.location);
      if (!wantedId && !wantedName && location !== "unpacked") continue;
      const dir = resolveDir(profileDir, id, entry);
      const manifest = dir ? readJson(join(dir, "manifest.json")) : entry.manifest || null;
      const name = dir && manifest ? localizedName(dir, manifest) : manifest?.name || "";
      if (wantedName && !name.toLowerCase().includes(wantedName)) continue;
      rows.push({
        browser,
        profile,
        id,
        location,
        path: dir,
        name,
        version: manifest?.version ?? null,
        version_name: manifest?.version_name ?? null,
        isDisabled: Array.isArray(entry.disable_reasons) ? entry.disable_reasons.length > 0 : !!entry.disable_reasons || entry.state === 0,
      });
    }
  }
}

if (wantedId) console.error(`extension id: ${wantedId}`);
if (!rows.length) {
  console.error("no matching extension found in any Chromium profile");
  process.exit(1);
}
for (const r of rows) console.log(JSON.stringify(r));
