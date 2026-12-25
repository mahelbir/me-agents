#!/usr/bin/env node
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";

const [file, sigPath, pubB64, ...rest] = process.argv.slice(2);
if (!file || !sigPath || !pubB64) {
  console.error("usage: verify-ed25519.mjs <file> <file.sig> <raw-ed25519-public-key-base64> [--digest <sha256-hex>]");
  process.exit(2);
}
const digestAt = rest.indexOf("--digest");
const expectedDigest = digestAt >= 0 ? String(rest[digestAt + 1] || "").replace(/^sha256:/i, "").toLowerCase() : null;

const data = readFileSync(file);
const sig = readFileSync(sigPath);
const raw = Buffer.from(pubB64, "base64");
const sha256 = createHash("sha256").update(data).digest("hex");

let isSignatureValid = false;
let error = null;
try {
  if (raw.length !== 32) throw new Error(`public key is ${raw.length} bytes, Ed25519 raw keys are 32`);
  if (sig.length !== 64) throw new Error(`signature is ${sig.length} bytes, Ed25519 signatures are 64`);
  const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw]), format: "der", type: "spki" });
  isSignatureValid = verify(null, data, key, sig);
} catch (e) {
  error = String(e?.message || e);
}

const isDigestMatch = expectedDigest ? expectedDigest === sha256 : null;
console.log(JSON.stringify({ file, sha256, signature: isSignatureValid ? "valid" : "INVALID", digestMatchesRelease: isDigestMatch, error }));
process.exit(isSignatureValid && isDigestMatch !== false ? 0 : 1);
