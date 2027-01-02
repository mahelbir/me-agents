import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, dirname, join} from 'node:path';
import {after, beforeEach, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {
  buildCredentialsPayload,
  claudeKeychainServiceNames,
  codexKeyringAccountNames,
  parseCredentialsPayload,
  readAuthToken,
  writeAuthToken,
} from '../auth-token.mjs';

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'auth-token.mjs');
const skipPosixFakeBin = process.platform === 'win32' ? 'fake POSIX binaries are not executable directly on Windows' : false;
const folders = [];

const fakeStoreSource = `#!${process.execPath}
const {appendFileSync, existsSync, readFileSync, writeFileSync} = require('node:fs');
const {basename} = require('node:path');
const args = process.argv.slice(2);
const storePath = process.env.FAKE_STORE_PATH;
const store = storePath && existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : {};
appendFileSync(storePath + '.argv', basename(process.argv[1]) + ' ' + args.join(' ') + '\\n');
const isKeychain = basename(process.argv[1]) === 'security';
if (process.env.FAKE_STORE_LOCKED) {
  process.stderr.write('credential store is locked\\n');
  process.exit(isKeychain ? 36 : 1);
}
const save = (key, value) => writeFileSync(storePath, JSON.stringify({...store, [key]: value}));
if (isKeychain) {
  if (args[0] === '-i') {
    const line = readFileSync(0, 'utf8').trim();
    const match = line.match(/^add-generic-password -U -a "([^"]+)" -s "([^"]+)" -X ([0-9a-f]+)$/);
    if (!match) { process.stderr.write('bad security -i command\\n'); process.exit(2); }
    const [, account, service, hex] = match;
    const text = Buffer.from(hex, 'hex').toString('utf8');
    save(service + '::' + account, text);
    save(service, text);
    process.exit(0);
  }
  const service = args[args.indexOf('-s') + 1];
  const accountIndex = args.indexOf('-a');
  const key = accountIndex !== -1 ? service + '::' + args[accountIndex + 1] : service;
  if (!(key in store)) process.exit(44);
  process.stdout.write(store[key]);
} else if (args[0] === 'store') {
  const service = args[args.indexOf('service') + 1];
  const userIndex = args.indexOf('username');
  const key = userIndex !== -1 ? service + '::' + args[userIndex + 1] : service;
  save(key, readFileSync(0, 'utf8'));
} else {
  const pairs = {};
  for (let i = 1; i < args.length; i += 2) pairs[args[i]] = args[i + 1];
  const account = pairs.username ?? pairs.user;
  const key = account ? pairs.service + '::' + account : pairs.service;
  if (!(key in store)) process.exit(1);
  process.stdout.write(store[key]);
}
`;

let home;
let workdir;
let storePath;

function makeFakeJwt(payload) {
  const encode = obj => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  return `${encode({alg: 'RS256', typ: 'JWT'})}.${encode(payload)}.signature`;
}

function writeJsonFile(filePath, payload) {
  mkdirSync(dirname(filePath), {recursive: true});
  writeFileSync(filePath, typeof payload === 'string' ? payload : JSON.stringify(payload));
}

function runCli(args = [], {cwd = workdir, env = {}, input = ''} = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    input,
    encoding: 'utf8',
    env: {
      PATH: [join(home, 'bin'), dirname(process.execPath), process.env.PATH].join(delimiter),
      HOME: home,
      USERPROFILE: home,
      FAKE_STORE_PATH: storePath,
      ...env,
    },
    timeout: 5000,
  });
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'unified auth token ')));
  folders.push(home);
  workdir = join(home, 'çalışma alanı');
  storePath = join(home, 'store.json');
  mkdirSync(workdir, {recursive: true});
  mkdirSync(join(home, 'bin'), {recursive: true});
  for (const binName of ['security', 'secret-tool']) {
    const binPath = join(home, 'bin', binName);
    writeFileSync(binPath, fakeStoreSource);
    chmodSync(binPath, 0o755);
  }
});

after(() => folders.forEach(folder => rmSync(folder, {recursive: true, force: true})));

test('--help prints usage before any I/O and lists all flags', () => {
  const result = runCli(['--help'], {env: {FAKE_STORE_LOCKED: '1'}});
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--provider claude-code\|codex/);
  assert.match(result.stdout, /--action read\|write/);
  assert.match(result.stdout, /--apply yes\|no/);
  assert.equal(result.stderr, '');
});

test('rejects invalid, duplicate, incompatible and missing noninteractive flags', () => {
  const cases = [
    [['--bogus'], /Unknown option/i],
    [['--provider', 'other'], /expects/],
    [['--provider', 'codex', '--provider', 'claude-code'], /Duplicate/],
    [['--provider', 'codex', '--action', 'read', '--config-dir', ''], /Invalid --config-dir/],
    [['--provider', 'codex', '--action', 'read', '--apply', 'yes'], /only valid with --action write/],
    [['--provider', 'codex', '--action', 'write', '--format', 'json'], /only valid with --action read/],
    [[], /Missing --provider/],
    [['--provider', 'claude-code'], /Missing --action/],
    [['--provider', 'claude-code', '--action', 'write'], /Missing --input/],
    [['--provider', 'claude-code', '--action', 'write', '--input', 'stdin'], /Missing --apply/],
  ];
  for (const [badArgs, pattern] of cases) {
    const result = runCli(badArgs);
    assert.equal(result.status, 1, `expected failure for ${badArgs.join(' ')}`);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, pattern);
  }
});

test('Claude Code reads and writes macOS Keychain (plain/hex) while preserving existing fields and hiding secrets from argv', async () => {
  const customDir = join(home, 'özel claude');
  const [service] = claudeKeychainServiceNames(customDir, {custom: true});
  assert.match(service, /^Claude Code-credentials-[0-9a-f]{8}$/);

  const store = {
    [service]: Buffer.from(JSON.stringify({
      mcpOAuth: {docs: {token: 'keep-me'}},
      claudeAiOauth: {accessToken: 'sk-ant-oat01-old', refreshToken: 'rt-keep'},
    }), 'utf8').toString('hex'),
  };
  const seenArgv = [];
  const fakeRun = (cmd, args, {input} = {}) => {
    seenArgv.push([cmd, ...args].join(' '));
    assert.equal(cmd, 'security');
    if (args[0] === '-i') {
      const match = input.trim().match(/^add-generic-password -U -a "([^"]+)" -s "([^"]+)" -X ([0-9a-f]+)$/);
      assert.ok(match, 'expected -X hex command on stdin');
      store[match[2]] = Buffer.from(match[3], 'hex').toString('utf8');
      return {status: 0, stdout: '', stderr: ''};
    }
    const target = args[args.indexOf('-s') + 1];
    return target in store ? {status: 0, stdout: store[target], stderr: ''} : {status: 44, stdout: '', stderr: ''};
  };

  await writeAuthToken('claude-code', 'sk-ant-oat01-new-secret', {
    platform: 'darwin',
    homeDir: home,
    cwd: workdir,
    configDir: '../özel claude',
    env: {},
    runExternal: fakeRun,
  });

  assert.ok(seenArgv.every(line => !line.includes('sk-ant-oat01-new-secret')), 'secret leaked into argv');

  const updated = readAuthToken('claude-code', {
    platform: 'darwin',
    homeDir: home,
    cwd: workdir,
    configDir: '../özel claude',
    env: {},
    runExternal: fakeRun,
  });
  assert.equal(updated.token, 'sk-ant-oat01-new-secret');
  assert.equal(updated.source, 'macos-keychain');
  assert.equal(updated.rawObject.claudeAiOauth.refreshToken, 'rt-keep');
  assert.deepEqual(updated.rawObject.mcpOAuth, {docs: {token: 'keep-me'}});
});

test('Codex reads and writes Windows Credential Manager and enforces 2560-byte limit', async () => {
  const codexDir = join(home, '.codex');
  mkdirSync(codexDir, {recursive: true});
  writeFileSync(join(codexDir, 'config.toml'), 'cli_auth_credentials_store = "keyring"\n');
  const [account] = codexKeyringAccountNames(codexDir, {platform: 'win32'});
  const expectedTarget = `${account}.Codex Auth`;

  const winStore = {};
  const fakeWinRun = (cmd, args, {env, input} = {}) => {
    assert.equal(cmd, 'powershell.exe');
    assert.ok(!args.join(' ').includes('jwt-win-secret'), 'secret leaked into powershell args');
    if (input != null) {
      winStore[env.AUTH_CREDENTIAL_NAME] = Buffer.from(input, 'utf8').toString('base64');
      return {status: 0, stdout: '', stderr: ''};
    }
    const target = env.AUTH_CREDENTIAL_NAME;
    return target in winStore ? {status: 0, stdout: winStore[target], stderr: ''} : {status: 44, stdout: '', stderr: ''};
  };

  const jwt = makeFakeJwt({exp: 1893456000, 'https://api.openai.com/auth': {chatgpt_account_id: 'acct-win', chatgpt_plan_type: 'plus'}});
  await writeAuthToken('codex', jwt, {
    platform: 'win32',
    homeDir: home,
    env: {},
    runExternal: fakeWinRun,
  });

  const readBack = readAuthToken('codex', {
    platform: 'win32',
    homeDir: home,
    env: {},
    runExternal: fakeWinRun,
  });
  assert.equal(readBack.token, jwt);
  assert.equal(readBack.source, 'windows-credential-manager');
  assert.equal(readBack.target, expectedTarget);
  assert.equal(readBack.accountId, 'acct-win');
  assert.equal(readBack.planType, 'plus');

  const hugeToken = 'x'.repeat(2600);
  await assert.rejects(
    () => writeAuthToken('codex', hugeToken, {platform: 'win32', homeDir: home, env: {}, runExternal: fakeWinRun}),
    /2560-byte limit/,
  );
});

test('Codex and Claude buildCredentialsPayload handle API keys, OAuth tokens, and invalid JSON', () => {
  const apiKeyBuilt = buildCredentialsPayload('codex', 'sk-proj-secret-key');
  assert.equal(apiKeyBuilt.parsed.authType, 'api_key');
  assert.equal(JSON.parse(apiKeyBuilt.payload).OPENAI_API_KEY, 'sk-proj-secret-key');

  const claudeBuilt = buildCredentialsPayload('claude-code', JSON.stringify({
    claudeAiOauth: {accessToken: 'sk-ant-oat01-full', refreshToken: 'rt-1'},
  }));
  assert.equal(claudeBuilt.mode, 'json');
  assert.equal(claudeBuilt.parsed.token, 'sk-ant-oat01-full');

  assert.throws(() => buildCredentialsPayload('claude-code', '{bad json'), /not valid JSON/);
  assert.throws(() => buildCredentialsPayload('claude-code', JSON.stringify({mcpOAuth: {}})), /accessToken/);
  assert.throws(() => buildCredentialsPayload('codex', JSON.stringify({empty: true})), /tokens\.access_token/);
  assert.equal(parseCredentialsPayload('claude-code', JSON.stringify({mcpOAuth: {}})), null);
});

test('Linux secret-tool read/write and env fallbacks work for both providers', async () => {
  const linuxStore = {};
  const fakeLinuxRun = (cmd, args, {input} = {}) => {
    assert.equal(cmd, 'secret-tool');
    if (args[0] === 'store') {
      const service = args[args.indexOf('service') + 1];
      const userIdx = args.indexOf('username');
      const key = userIdx !== -1 ? `${service}::${args[userIdx + 1]}` : service;
      linuxStore[key] = input;
      return {status: 0, stdout: '', stderr: ''};
    }
    const service = args[args.indexOf('service') + 1];
    const userIdx = args.indexOf('username');
    const key = userIdx !== -1 ? `${service}::${args[userIdx + 1]}` : service;
    return key in linuxStore ? {status: 0, stdout: linuxStore[key], stderr: ''} : {status: 1, stdout: '', stderr: ''};
  };

  await writeAuthToken('codex', JSON.stringify({tokens: {access_token: 'linux-codex-tok', refresh_token: 'rt-linux'}}), {
    platform: 'linux',
    homeDir: home,
    target: 'keyring',
    env: {},
    runExternal: fakeLinuxRun,
  });

  const readCodex = readAuthToken('codex', {
    platform: 'linux',
    homeDir: home,
    target: 'keyring',
    env: {},
    runExternal: fakeLinuxRun,
  });
  assert.equal(readCodex.token, 'linux-codex-tok');
  assert.equal(readCodex.source, 'linux-secret-service');

  const envClaude = readAuthToken('claude-code', {
    platform: 'linux',
    homeDir: home,
    env: {ANTHROPIC_AUTH_TOKEN: 'sk-ant-env'},
    runExternal: () => ({error: Object.assign(new Error('missing'), {code: 'ENOENT'})}),
  });
  assert.equal(envClaude.token, 'sk-ant-env');
  assert.equal(envClaude.source, 'env:ANTHROPIC_AUTH_TOKEN');
});

test('CLI write declines changes on --apply no and round-trips raw JSON on --apply yes from a second working directory', {skip: skipPosixFakeBin}, () => {
  const relativeDir = join('..', 'profil dizini');
  const targetDir = join(home, 'profil dizini');
  const originalPayload = {
    claudeAiOauth: {
      accessToken: 'sk-ant-oat01-migrated',
      refreshToken: 'sk-ant-ort01-refresh',
      expiresAt: 1893456000000,
      subscriptionType: 'max',
    },
  };

  const declined = runCli(
    ['--provider', 'claude-code', '--action', 'write', '--target', 'file', '--config-dir', relativeDir, '--input', 'stdin', '--apply', 'no'],
    {input: JSON.stringify(originalPayload)},
  );
  assert.equal(declined.status, 0, declined.stderr);
  assert.match(declined.stderr, /Cancelled/);
  assert.equal(existsSync(join(targetDir, '.credentials.json')), false);

  const applied = runCli(
    ['--provider', 'claude-code', '--action', 'write', '--target', 'file', '--config-dir', relativeDir, '--input', 'stdin', '--apply', 'yes'],
    {input: JSON.stringify(originalPayload)},
  );
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stderr, /Current:\s+not found/);
  assert.match(applied.stderr, /Target:/);
  assert.doesNotMatch(applied.stderr, /sk-ant-oat01-migrated/);

  const readToken = runCli(['--provider', 'claude-code', '--action', 'read', '--target', 'file', '--config-dir', relativeDir]);
  assert.equal(readToken.status, 0, readToken.stderr);
  assert.equal(readToken.stdout, 'sk-ant-oat01-migrated\n');

  const readRaw = runCli(['--provider', 'claude-code', '--action', 'read', '--target', 'file', '--config-dir', relativeDir, '--format', 'raw']);
  assert.equal(readRaw.status, 0, readRaw.stderr);
  assert.deepEqual(JSON.parse(readRaw.stdout), originalPayload);

  const readJson = runCli(['--provider', 'claude-code', '--action', 'read', '--target', 'file', '--config-dir', relativeDir, '--format', 'json']);
  assert.equal(readJson.status, 0, readJson.stderr);
  const summary = JSON.parse(readJson.stdout);
  assert.equal(summary.provider, 'claude-code');
  assert.equal(summary.token, 'sk-ant-oat01-migrated');
  assert.equal(summary.subscriptionType, 'max');
  assert.equal('rawObject' in summary, false);
});

test('CLI keyring write keeps secrets out of fake security/secret-tool argv', {skip: skipPosixFakeBin}, () => {
  const secretToken = 'sk-ant-oat01-never-in-argv';
  const writeResult = runCli(
    ['--provider', 'claude-code', '--action', 'write', '--target', 'keyring', '--input', 'stdin', '--apply', 'yes'],
    {input: secretToken},
  );
  assert.equal(writeResult.status, 0, writeResult.stderr);
  assert.doesNotMatch(writeResult.stderr, new RegExp(secretToken));
  const argvLog = readFileSync(`${storePath}.argv`, 'utf8');
  assert.doesNotMatch(argvLog, new RegExp(secretToken));

  const readResult = runCli(['--provider', 'claude-code', '--action', 'read', '--target', 'keyring']);
  assert.equal(readResult.status, 0, readResult.stderr);
  assert.equal(readResult.stdout, `${secretToken}\n`);
});

test('CLI surfaces partial failure when keyring is locked and no fallback exists', {skip: skipPosixFakeBin}, () => {
  writeJsonFile(join(home, '.codex', 'config.toml'), 'cli_auth_credentials_store = "keyring"\n');
  const result = runCli(['--provider', 'codex', '--action', 'read'], {env: {FAKE_STORE_LOCKED: '1'}});
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /credential store is locked/);
});
