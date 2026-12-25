#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { stripCatalog } from "./lib.mjs";

const args = process.argv.slice(2);
const [oldDir, newDir] = args.filter((a) => !a.startsWith("--"));
if (!oldDir || !newDir) {
  console.error("usage: sweep.mjs <baseline-dir> <candidate-dir> [--all]\n  baseline = the version already installed; only hits new in the candidate are printed (--all prints every hit)");
  process.exit(2);
}
const isAll = args.includes("--all");

const TEXT = /\.(m?js|cjs|jsx|[mc]?tsx?|html?|json|py|sh|ps1|cmd|bat|ya?ml|css|txt|md)$/i;
const isLocale = (rel) => /(^|\/)_locales\//.test(rel);
const isPy = (rel) => /\.py$/i.test(rel);
const isShell = (rel) => /\.(sh|ps1|cmd|bat)$/i.test(rel);
const isJs = (rel) => /\.(m?js|cjs|jsx|tsx?|html?)$/i.test(rel);

const P = [
  ["egress:url", /https?:\/\/[^\s"'`)<>\\,;]+/g, isJs, true],
  ["egress:api", /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\s*\(|\bnew\s+(?:WebSocket|EventSource|XMLHttpRequest|Image)\b/g, isJs],
  ["egress:exfil-endpoint", /discord(?:app)?\.com\/api\/webhooks|api\.telegram\.org\/bot|pastebin\.com|hastebin|termbin|transfer\.sh|file\.io|webhook\.site|requestbin|pipedream\.net|ntfy\.sh|ngrok|workers\.dev|supabase\.co|firebaseio\.com/gi, () => true, true],
  ["egress:ip-literal", /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, (rel) => !isLocale(rel), true],
  ["native:messaging", /\b(?:connectNative|sendNativeMessage)\b/g, isJs],
  ["native:host-name", /["'`](?:com|org|net|io|dev|app)\.[a-z0-9_-]+\.[a-z0-9_.-]+["'`]/g, isJs, true],
  ["exec:eval", /\beval\s*\(|\(\s*0\s*,\s*eval\s*\)|\bnew\s+Function\b|\bFunction\s*\(\s*["'`]|set(?:Timeout|Interval)\s*\(\s*["'`]/g, isJs],
  ["exec:dynamic-code", /\bimport\s*\(|createElement\s*\(\s*["'`]script|\bexecuteScript\b|registerContentScripts|\bworld\s*:\s*["'`]MAIN|userScripts\./g, isJs],
  ["exec:dynamic-property", /\b(?:globalThis|window|self|chrome)\s*\[\s*(?!["'`]?\d)[^\]\s][^\]]{0,60}\]|\bReflect\.(?:apply|construct|get)\b/g, isJs],
  ["conceal:decode", /\batob\s*\(|Buffer\.from\([^)]{0,80}["']base64|\bfromCharCode\b|\bcharCodeAt\b|DecompressionStream|\binflate(?:Sync|Raw)?\s*\(|\bunescape\s*\(/g, isJs],
  ["conceal:long-base64", /[A-Za-z0-9+/]{80,}={0,2}/g, (rel) => !isLocale(rel) && !/(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|npm-shrinkwrap\.json)$/.test(rel), true],
  ["conceal:hex-soup", /(?:\\x[0-9a-fA-F]{2}){6,}/g, (rel) => !isLocale(rel), false, true],
  ["conceal:unicode-soup", /(?:\\u[0-9a-fA-F]{4}){8,}/g, (rel) => !isLocale(rel), false, true],
  ["conceal:string-assembly", /\.split\(\s*["'`].{0,3}["'`]\s*\)\s*\.\s*(?:reverse\(\)\s*\.\s*)?join\(|String\.fromCharCode\s*\(\s*\d{2,3}(?:\s*,\s*\d{2,3}){5,}/g, isJs],
  ["conceal:homoglyph", /[\p{Script=Cyrillic}\p{Script=Greek}]/gu, (rel) => !isLocale(rel) && !/\.md$/i.test(rel), false, true],
  ["conceal:homoglyph-escaped", /\\u0(?:3[7-9a-fA-F]|4[0-9a-fA-F])[0-9a-fA-F]/g, (rel) => !isLocale(rel), false, true],
  ["dormant:date-gate", /\bnew\s+Date\s*\(\s*["'`]?20[2-9]\d|Date\.now\(\)\s*[<>]=?\s*\d{12,}|\d{12,}\s*[<>]=?\s*Date\.now\(\)|getFullYear\(\)\s*[<>]=?\s*20\d\d/g, (rel) => !isLocale(rel)],
  ["dormant:magic-compare", /[!=]==?\s*["'`][A-Za-z0-9_+/=-]{24,}["'`]/g, isJs, true],
  ["dormant:timer-egress", /(?:setInterval|setTimeout|alarms\.create)[^;\n]{0,160}(?:fetch\s*\(|sendBeacon|https?:\/\/)/g, isJs],
  ["data:clipboard-read", /\bclipboard\.read(?:Text)?\b|execCommand\s*\(\s*["'`]paste/g, isJs],
  ["data:storage-sync", /\bstorage\.sync\b/g, isJs],
  ["data:cookies-history", /\bchrome\.(?:cookies|history|downloads|identity|management|debugger|proxy|privacy|webRequest|declarativeNetRequest)\b|document\.cookie/g, isJs],
  ["surface:message", /onMessageExternal|onConnectExternal|externally_connectable|addEventListener\s*\(\s*["'`]message["'`]|\.onmessage\s*=/g, isJs],
  ["surface:dom-sink", /\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write\s*\(|dangerouslySetInnerHTML/g, isJs],
  ["native:py-exec", /\b(?:exec|eval|compile)\s*\(|subprocess\.|os\.(?:system|popen|exec)|urllib\.request|urlopen|requests\.(?:get|post|put)|http\.client|socket\.(?:socket|create_connection)|marshal\.loads|pickle\.loads|base64\.b64decode|codecs\.decode|__import__|ctypes/g, isPy],
  ["native:tls-off", /verify\s*=\s*False|CERT_NONE|_create_unverified_context|rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED/g, () => true],
  ["native:shell-fetch", /\bcurl\b|\bwget\b|Invoke-WebRequest|\biwr\b|Invoke-RestMethod|\birm\b|\|\s*(?:ba|z|da)?sh\b|\biex\b|Invoke-Expression|FromBase64String|-EncodedCommand|DownloadString|Start-BitsTransfer/gi, isShell],
];

const walk = (dir) =>
  existsSync(dir)
    ? readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        return statSync(p).isDirectory() ? (name === "node_modules" || name === ".git" ? [] : walk(p)) : [p];
      })
    : [];

const scan = (root) => {
  const files = new Map();
  for (const file of walk(root)) {
    const rel = relative(root, file).split(sep).join("/");
    if (!TEXT.test(rel)) continue;
    const buf = readFileSync(file);
    if (buf.subarray(0, 8192).includes(0)) continue;
    files.set(rel, buf.toString("utf8"));
  }
  return files;
};


const hitsOf = (rel, text) => {
  const out = new Map();
  const noCatalog = stripCatalog(text);
  for (const [name, re, applies, keepValues, skipCatalog] of P) {
    if (!applies(rel)) continue;
    const body = skipCatalog ? noCatalog : text;
    const found = [];
    for (const m of body.matchAll(re)) found.push({ value: keepValues ? m[0].replace(/\$\{[^}]*\}/g, "${}") : null, at: m.index, body });
    if (found.length) out.set(name, found);
  }
  return out;
};

const context = (body, at) => body.slice(Math.max(0, at - 50), at + 90).replace(/\s+/g, " ");

const oldFiles = scan(oldDir);
const newFiles = scan(newDir);
const report = [];

for (const [rel, text] of newFiles) {
  const oldText = oldFiles.get(rel);
  const isNewFile = oldText === undefined;
  const oldHits = isNewFile ? new Map() : hitsOf(rel, oldText);
  const oldNorm = isNewFile ? "" : oldText.replace(/\s+/g, " ");
  for (const [name, found] of hitsOf(rel, text)) {
    const before = oldHits.get(name) || [];
    const isValued = found[0].value !== null;
    let shown;
    if (isAll || isNewFile) shown = found;
    else if (isValued) {
      const beforeValues = new Set(before.map((h) => h.value));
      shown = found.filter((h) => !beforeValues.has(h.value));
    } else if (found.length > before.length) {
      const unseen = found.filter((h) => !oldNorm.includes(context(h.body, h.at).slice(30, 110)));
      shown = unseen.length ? unseen : found;
    } else shown = [];
    if (!shown.length) continue;
    const samples = shown.slice(0, 4).map((h) => (isValued ? h.value.slice(0, 160) : context(h.body, h.at)));
    report.push({ rel, name, before: before.length, after: found.length, isNewFile, samples: [...new Set(samples)] });
  }
}

report.sort((a, b) => a.name.localeCompare(b.name) || a.rel.localeCompare(b.rel));
console.log(`baseline: ${oldDir} (${oldFiles.size} text files)\ncandidate: ${newDir} (${newFiles.size} text files)`);
const gone = [...oldFiles.keys()].filter((k) => !newFiles.has(k));
if (gone.length) console.log(`files removed: ${gone.join(", ")}`);
if (!report.length) {
  console.log("no new hits against the baseline");
  process.exit(0);
}
for (const r of report) {
  console.log(`\n[${r.name}] ${r.rel}  ${r.isNewFile ? "NEW FILE" : `${r.before} -> ${r.after}`}`);
  for (const s of r.samples) console.log(`    ${s}`);
}
console.log(`\n${report.length} pattern/file groups with new hits; triage each one`);
