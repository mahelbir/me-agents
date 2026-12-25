import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'mcp-key.mjs');
const skip = process.platform === 'win32' ? 'the fake credential store is a POSIX script' : false;
const folders = [];

const credentialStoreSource = `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { basename } = require('node:path');
const args = process.argv.slice(2);
const storePath = process.env.FAKE_STORE_PATH;
const store = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : {};
appendFileSync(storePath + '.args', args.join(' ') + '\\n');
const save = (name, key) => writeFileSync(storePath, JSON.stringify({ ...store, [name]: key }));
const print = (name) => (name in store ? process.stdout.write(store[name]) : process.exit(44));
if (basename(process.argv[1]) === 'security') {
  if (args[0] === '-i') {
    const [, name, keyHex] = readFileSync(0, 'utf8').match(/-s "([^"]+)" -X ([0-9a-f]+)/);
    save(name, Buffer.from(keyHex, 'hex').toString());
  } else print(args[args.indexOf('-s') + 1]);
} else if (args[0] === 'store') save(args.at(-1), readFileSync(0, 'utf8'));
else print(args.at(-1));
`;

let project;
let storePath;

function writeProjectFile(filePath, text) {
  mkdirSync(dirname(join(project, filePath)), { recursive: true });
  writeFileSync(join(project, filePath), text);
}

function runScript(args, { input = '', cwd = project } = {}) {
  return spawnSync(process.execPath, [join(project, '.agents/mcp/mcp-key.mjs'), ...args], {
    cwd,
    input,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(project, 'bin')}${delimiter}${process.env.PATH}`,
      FAKE_STORE_PATH: storePath,
    },
  });
}

beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'mcp-key-'));
  folders.push(project);
  storePath = join(project, 'store.json');
  mkdirSync(join(project, '.agents/mcp'), { recursive: true });
  mkdirSync(join(project, 'bin'));
  copyFileSync(scriptPath, join(project, '.agents/mcp/mcp-key.mjs'));
  for (const commandName of ['security', 'secret-tool']) {
    writeFileSync(join(project, 'bin', commandName), credentialStoreSource);
    chmodSync(join(project, 'bin', commandName), 0o755);
  }
});

after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

test('headers fills each key reference and prints one JSON object', { skip }, () => {
  runScript(['set', 'docs', 'billing'], { input: 'docs-secret\nbilling-secret\n' });
  const { status, stdout } = runScript(['headers', 'Authorization: Bearer {key:docs}', 'X-Api-Key: {key:billing}', 'X-Region: eu']);
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(stdout), {
    Authorization: 'Bearer docs-secret',
    'X-Api-Key': 'billing-secret',
    'X-Region': 'eu',
  });
});

test('headers names the command that stores a missing key and prints no headers', { skip }, () => {
  const { status, stdout, stderr } = runScript(['headers', 'Authorization: Bearer {key:docs}']);
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.match(stderr, /mcp-key\.mjs set docs/);
});

test('run hands the key to the server and returns its exit code', { skip }, () => {
  runScript(['set', 'docs'], { input: 'docs-secret\n' });
  const serverSource = 'process.stdout.write(process.env.DOCS_TOKEN + process.argv[1]); process.exit(7)';
  const { status, stdout } = runScript(['run', 'DOCS_TOKEN={key:docs}', '--', process.execPath, '-e', serverSource, ' --flag']);
  assert.equal(stdout, 'docs-secret --flag');
  assert.equal(status, 7);
});

test('run passes the client messages through to the server', { skip }, () => {
  const { stdout } = runScript(['run', 'MODE=x', '--', 'cat'], { input: '{"id":1}\n' });
  assert.equal(stdout, '{"id":1}\n');
});

test('check lists the keys of every project file without showing them', { skip }, () => {
  writeProjectFile('.mcp.json', '{"headersHelper":"node x headers \\"Authorization: Bearer {key:docs}\\""}');
  writeProjectFile('.codex/config.toml', "http_headers_helper = 'node x headers \"Authorization: Bearer {key:docs}\"'");
  writeProjectFile('.agents/mcp_config.json', '{"args":["run","TOKEN={key:tickets}"]}');
  writeProjectFile('opencode.jsonc', '{"command":["run","TOKEN={key:billing}"]}');
  runScript(['set', 'docs'], { input: 'docs-secret\n' });
  const { status, stdout } = runScript(['check']);
  assert.equal(status, 1);
  assert.equal(stdout, 'missing billing\nok      docs\nmissing tickets\n');
});

test('set without a name asks only for the missing keys, from any folder', { skip }, () => {
  writeProjectFile('.mcp.json', '{key:docs} {key:billing} {key:tickets}');
  runScript(['set', 'billing'], { input: 'billing-secret\n' });
  const { stderr } = runScript(['set'], { input: 'docs-secret\ntickets-secret\n', cwd: tmpdir() });
  assert.doesNotMatch(stderr, /Key for billing/);
  assert.deepEqual(JSON.parse(readFileSync(storePath, 'utf8')), {
    'billing-mcp': 'billing-secret',
    'docs-mcp': 'docs-secret',
    'tickets-mcp': 'tickets-secret',
  });
  assert.equal(runScript(['check']).status, 0);
});

test('set keeps the key out of command arguments and its own output', { skip }, () => {
  const { stdout, stderr } = runScript(['set', 'docs'], { input: 'docs-secret\n' });
  assert.doesNotMatch(readFileSync(`${storePath}.args`, 'utf8'), /docs-secret/);
  assert.doesNotMatch(stdout + stderr, /docs-secret/);
});

test('set skips an empty answer and rejects a malformed name', { skip }, () => {
  assert.equal(runScript(['set', 'docs'], { input: '\n' }).status, 0);
  assert.equal(existsSync(storePath), false);
  assert.equal(runScript(['set', 'docs" -w'], { input: 'x\n' }).status, 2);
});
