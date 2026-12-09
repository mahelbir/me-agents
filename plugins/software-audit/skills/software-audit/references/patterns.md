# Judging what the audit finds

## The triangle

Malice is judged on three legs, not on a pattern match:

1. **Capability**: does it do something dangerous? Sends data out, runs decoded data, loads code, reads secrets, weakens a check, writes to a synced store.
2. **Concealment**: did the author work to keep a reviewer from seeing it? Encoded strings, split-and-join names, homoglyph identifiers, a dormant gate, code that exists in the bundle but not in the source, a "refactor" commit that also changes behaviour.
3. **Purpose**: is there a legitimate reason traceable to a commit message, issue, PR or doc that matches what the code does?

One leg alone is usually noise: bundled React has `fromCharCode`, an updater has `fetch`. Two legs, or capability with no purpose, escalate. Hunt pairs in the same file: decode next to exec, secret read next to egress, timer next to egress, clipboard read next to send.

## Verdicts

| Verdict | Bar |
|---|---|
| Benign | Matches a documented mechanism and the commit that introduced it says so |
| Suspicious | Capability or concealment without a traceable purpose, or reachability unproven; the user decides with the evidence |
| Likely malicious | Capability plus concealment plus no purpose, or a secret-to-egress path reachable in the shipped code; tell the user not to install, keep the artifact and its hash |

Every verdict cites `file:line` (or the bundle statement) and, for encoded strings, the decoded value. Decode offline only (`printf '%s' '<b64>' | base64 -d | xxd | head`), never by running project code.

## Sweep pattern groups

| Group | Benign when | Escalate when |
|---|---|---|
| `egress:url`, `egress:api` | A new endpoint is the project's own update/API host or a documented service the feature needs | Unknown host, host built from parts, endpoint receives page or vault data |
| `egress:exfil-endpoint`, `egress:ip-literal` | Test fixtures only | Anything in shipped code |
| `native:*` | Same host names as baseline, helper code change matches a commit | New host name, helper gains network, exec, base64 or TLS-off |
| `exec:eval`, `exec:dynamic-code` | Bundler runtime already in baseline, `import()` inside a JSDoc type comment | New eval/Function, new `executeScript` with a string or remote file, new MAIN-world script |
| `exec:dynamic-property`, `conceal:*` | Library code already in baseline, i18n text | Names assembled from pieces, base64 that decodes to a URL or code, Cyrillic/Greek inside an identifier |
| `dormant:*` | Expiry checks with a documented reason | Date or exact-token gates around egress, storage, or auth |
| `data:clipboard-read`, `data:storage-sync`, `data:cookies-history` | Feature the user sees (paste a setup key, synced settings) | Secret material written to `storage.sync` (it leaves the machine through the browser account), clipboard read without a user action |
| `surface:message`, `surface:dom-sink` | Handler checks `event.source`/token/origin, text sinks | New external handler, a check removed, page data into an HTML sink |

## Surface checklist for the source diff

- **Manifest**: `permissions`, `optional_permissions` (moving one to required means Chrome grants it silently on an unpacked reload), `host_permissions`, `content_security_policy` (any key here loosens MV3's default ban on eval and remote code), `externally_connectable`, `web_accessible_resources`, `content_scripts` (new `world: "MAIN"` runs under the page's rules), `key` (a changed key is a different extension id), `update_url`.
- **Message boundary**: the list of message types a content script may send to the background, every `onMessage` handler that returns secrets, `postMessage` listeners in content scripts and extension iframes (they must check `event.source` and a token). A deliberate weakening here looks like an ordinary bug: a new message type that returns a password, a sender check dropped, an allowlist widened. Read these as if the author wanted plausible deniability.
- **Secrets flow**: where passwords, codes, keys and vault records go after they are read. Each new destination needs a reason.
- **Update and signature path**: verifier code, pinned key, digest check, download host. Any change here changes what the next update can do without review.
- **Remote input**: data the extension already fetches (release JSON, release notes, config) and every new place that data steers behaviour. An existing legitimate fetch is the cheapest channel for a hidden trigger.
- **Native helpers**: what they do with input, any new network, process or file access, install/uninstall script changes, OS policy changes they apply.
- **Defaults**: new settings that turn a sensitive feature on by default, or a gate (platform, opt-in) that gets removed.

## Dependencies

A new or bumped runtime dependency ships inside the bundles. Confirm the bundled version matches the lockfile, read what the dependency's code adds to the bundle diff, and check whether the package has install scripts (`npm view <pkg>@<version> scripts`). A lockfile integrity change for an unchanged `name@version` means the registry content or the lockfile was swapped; treat it as a finding until explained.

## Limits to state in the report

- Minified bundles are diffed with identifier folding and a sensitive-API focus; a statement that hides egress without any sensitive token can still slip past a skim.
- Encoded strings are flagged, not all decoded.
- Behaviour is read, never executed; a payload fetched at runtime from a host the code already talks to is only visible as that fetch.
