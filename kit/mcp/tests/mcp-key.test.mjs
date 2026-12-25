import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp-key.mjs');
const scriptInstallPath = '.agents/kit/mcp/mcp-key.mjs';
const scriptImport = `import('file:///'+os.homedir()+'/${scriptInstallPath}')`;
const skip = process.platform === 'win32' ? 'the fake credential store is a POSIX script' : false;
const folders = [];

const credentialStoreSource = `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const { basename } = require('node:path');
const args = process.argv.slice(2);
const storePath = process.env.FAKE_STORE_PATH;
const store = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : {};
appendFileSync(storePath + '.args', args.join(' ') + '\\n');
const isKeychain = basename(process.argv[1]) === 'security';
const save = (name, key) => writeFileSync(storePath, JSON.stringify({ ...store, [name]: key }));
const print = (name) => (name in store ? process.stdout.write(store[name]) : process.exit(isKeychain ? 44 : 1));
if (process.env.FAKE_STORE_LOCKED) {
  process.stderr.write('the store is locked\\n');
  process.exit(isKeychain ? 36 : 1);
}
if (isKeychain) {
  if (args[0] === '-i') {
    const [, name, keyHex] = readFileSync(0, 'utf8').match(/-s "([^"]+)" -X ([0-9a-f]+)/);
    save(name, Buffer.from(keyHex, 'hex').toString());
  } else if (args[0] === 'delete-generic-password') save(args[args.indexOf('-s') + 1]);
  else print(args[args.indexOf('-s') + 1]);
} else if (args[0] === 'store') save(args.at(-1), readFileSync(0, 'utf8'));
else if (args[0] === 'clear') save(args.at(-1));
else print(args.at(-1));
`;

let home;
let project;
let storePath;

function writeProjectFile(filePath, text) {
  mkdirSync(dirname(join(project, filePath)), { recursive: true });
  writeFileSync(join(project, filePath), text);
}

function runInProject(command, args, { input = '', cwd = project, env = {} } = {}) {
  return spawnSync(command, args, {
    cwd,
    input,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      PATH: [join(home, 'bin'), dirname(process.execPath), process.env.PATH].join(delimiter),
      FAKE_STORE_PATH: storePath,
      ...env,
    },
  });
}

function runScript(args, options) {
  return runInProject(process.execPath, [join(home, scriptInstallPath), ...args], options);
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'mcp key ')));
  folders.push(home);
  project = join(home, 'projects/shop');
  storePath = join(home, 'store.json');
  mkdirSync(project, { recursive: true });
  mkdirSync(dirname(join(home, scriptInstallPath)), { recursive: true });
  mkdirSync(join(home, 'bin'));
  copyFileSync(scriptPath, join(home, scriptInstallPath));
  for (const commandName of ['security', 'secret-tool']) {
    writeFileSync(join(home, 'bin', commandName), credentialStoreSource);
    chmodSync(join(home, 'bin', commandName), 0o755);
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
  assert.match(stderr, /mcp-key\.mjs" set docs/);
});

test('headers tells a store it cannot read from a missing key', { skip }, () => {
  runScript(['set', 'docs'], { input: 'docs-secret\n' });
  const { status, stdout, stderr } = runScript(['headers', 'Authorization: Bearer {key:docs}'], { env: { FAKE_STORE_LOCKED: '1' } });
  assert.equal(status, 4);
  assert.equal(stdout, '');
  assert.match(stderr, /the store is locked/);
  assert.doesNotMatch(stderr, /Key not found/);
});

test('the import call of the MCP files prints headers through a shell', { skip }, () => {
  runScript(['set', 'docs'], { input: 'docs-secret\n' });
  const { status, stdout, stderr } = runInProject('sh', ['-c', `node -e "${scriptImport}" headers "Authorization: Bearer {key:docs}"`]);
  assert.equal(stderr, '');
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(stdout), { Authorization: 'Bearer docs-secret' });
});

test('the import call of the MCP files starts a server without a shell', { skip }, () => {
  runScript(['set', 'docs'], { input: 'docs-secret\n' });
  const serverSource = 'process.stdin.pipe(process.stdout); process.stdout.write(process.env.DOCS_TOKEN)';
  const { status, stdout } = runInProject(
    'node',
    ['-e', scriptImport, 'run', 'DOCS_TOKEN={key:docs}', '--', process.execPath, '-e', serverSource],
    { input: '{"id":1}\n' },
  );
  assert.equal(stdout, 'docs-secret{"id":1}\n');
  assert.equal(status, 0);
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

test('check stays inside the repository and out of the home folder', { skip }, () => {
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex/config.toml'), '{key:global}');
  writeFileSync(join(home, 'projects/.mcp.json'), '{key:neighbour}');
  mkdirSync(join(project, '.git'));
  assert.equal(runScript(['check']).stdout, `No MCP file in ${project} names a key.\n`);
  rmSync(join(home, 'projects/.mcp.json'));
  rmSync(join(project, '.git'), { recursive: true });
  assert.equal(runScript(['check']).stdout, `No MCP file in ${project} names a key.\n`);
});

test('delete removes a stored key and names one that is not stored', { skip }, () => {
  runScript(['set', 'docs', 'billing'], { input: 'docs-secret\nbilling-secret\n' });
  const { status, stderr } = runScript(['delete', 'docs', 'tickets']);
  assert.equal(status, 0);
  assert.equal(stderr, 'Deleted: docs\nNot stored: tickets\n');
  assert.deepEqual(JSON.parse(readFileSync(storePath, 'utf8')), { 'billing-mcp': 'billing-secret' });
  assert.equal(runScript(['delete']).status, 2);
});

test('set without a name asks only for the missing keys, from a folder inside the project', { skip }, () => {
  writeProjectFile('.mcp.json', '{key:docs} {key:billing} {key:tickets}');
  writeProjectFile('src/api/index.js', '');
  runScript(['set', 'billing'], { input: 'billing-secret\n' });
  const { stderr } = runScript(['set'], { input: 'docs-secret\ntickets-secret\n', cwd: join(project, 'src/api') });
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

test('an unknown command prints the usage', { skip }, () => {
  const { status, stderr } = runScript(['bogus']);
  assert.equal(status, 2);
  assert.match(stderr, /^Usage:/);
  assert.equal(runInProject('node', ['-e', scriptImport, 'bogus']).status, 2);
  assert.equal(runInProject('node', ['-e', scriptImport]).status, 2);
  assert.match(runScript(['--help']).stdout, /^Usage:/);
});
