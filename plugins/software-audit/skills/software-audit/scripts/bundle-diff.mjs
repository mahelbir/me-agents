#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { stripCatalog } from "./lib.mjs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const positional = args.filter((a, i) => !a.startsWith("--") && !["--source", "--max"].includes(args[i - 1]));
const [oldFile, newFile] = positional;
if (!oldFile || !newFile) {
  console.error(
    "usage: bundle-diff.mjs <baseline.js> <candidate.js> [--minified] [--focus] [--source <dir>] [--keep-catalog] [--show-removed] [--max N]\n" +
      "  prints the statements the candidate bundle adds, order-insensitive, comments, whitespace and i18n catalog entries ignored\n" +
      "  --minified    folds 1-3 letter identifiers so renames between builds cancel out\n" +
      "  --focus       lists only added statements that touch network, code loading, decoding, chrome.*, storage, messaging, clipboard or secrets\n" +
      "  --source dir  drops added statements that appear verbatim in that source tree",
  );
  process.exit(2);
}
const isMinified = args.includes("--minified");
const isKeepCatalog = args.includes("--keep-catalog");
const isShowRemoved = args.includes("--show-removed");
const max = Number(flag("--max") || 400);
const sourceDir = flag("--source");

const KEYWORDS = new Set(["if", "in", "do", "of", "let", "var", "new", "for", "try", "get", "set", "NaN"]);
const SENSITIVE =
  /fetch|XMLHttpRequest|WebSocket|sendBeacon|EventSource|import\(|eval|Function\(|atob|btoa|fromCharCode|chrome\.|browser\.|storage|sendMessage|postMessage|connectNative|NativeMessage|clipboard|cookie|https?:|wss?:|Reflect\.|globalThis|self\[|window\[|\.src=|location|document\.write|innerHTML|insertAdjacentHTML|setTimeout\(["'`]|setInterval|Date\.now|newDate\(|password|secret|token/i;
const isFocus = args.includes("--focus");

const statements = (text) => {
  let body = text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((l) => !/^\s*\/\//.test(l))
    .join("\n");
  if (!isKeepCatalog) body = stripCatalog(body);
  const out = [];
  for (const raw of body.replace(/([;{}])/g, "$1\n").split("\n")) {
    const text = raw.replace(/\s+/g, "");
    if (!text || /^[(){};,[\]]+$/.test(text)) continue;
    const key = isMinified ? raw.replace(/(?<![\w$.])[A-Za-z_$][\w$]{0,2}(?![\w$])/g, (id) => (KEYWORDS.has(id) ? id : "§")).replace(/\s+/g, "") : text;
    out.push({ key, text });
  }
  return out;
};

const counts = (list) => {
  const m = new Map();
  for (const s of list) m.set(s.key, (m.get(s.key) || 0) + 1);
  return m;
};

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name === "node_modules" || name === ".git") return [];
    return statSync(p).isDirectory() ? walk(p) : /\.(m?js|cjs|jsx|tsx?)$/.test(name) ? [p] : [];
  });

const oldList = statements(readFileSync(oldFile, "utf8"));
const newList = statements(readFileSync(newFile, "utf8"));
const oldCounts = counts(oldList);
const added = [];
for (const s of newList) {
  const n = oldCounts.get(s.key) || 0;
  if (n > 0) oldCounts.set(s.key, n - 1);
  else added.push(s.text);
}
const removedKeys = new Map(oldCounts);
const removed = oldList.filter((s) => {
  const n = removedKeys.get(s.key) || 0;
  if (n > 0) removedKeys.set(s.key, n - 1);
  return n > 0;
}).map((s) => s.text);

let shown = added;
let fromSource = 0;
if (sourceDir) {
  const known = new Set(walk(sourceDir).flatMap((f) => statements(readFileSync(f, "utf8")).map((s) => s.text)));
  shown = added.filter((s) => !known.has(s));
  fromSource = added.length - shown.length;
}
const sensitiveCount = shown.filter((s) => SENSITIVE.test(s)).length;
if (isFocus) shown = shown.filter((s) => SENSITIVE.test(s));

console.log(`baseline ${oldList.length} statements, candidate ${newList.length}`);
console.log(`added ${added.length}${sourceDir ? ` (${fromSource} found verbatim in ${sourceDir})` : ""}, removed ${removed.length}, touching sensitive APIs ${sensitiveCount}${isFocus ? " (only these are listed)" : ""}`);
for (const s of shown.slice(0, max)) console.log(`+ ${s.length > 220 ? `${s.slice(0, 220)}…` : s}`);
if (shown.length > max) console.log(`… ${shown.length - max} more (raise --max)`);
if (isShowRemoved) for (const s of removed.slice(0, max)) console.log(`- ${s.length > 220 ? `${s.slice(0, 220)}…` : s}`);
