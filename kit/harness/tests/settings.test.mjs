import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const setupPath = fileURLToPath(new URL('../../../setup.mjs', import.meta.url));
const isWindows = process.platform === 'win32';

function createMachine(testContext, commands = []) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'settings-test-')));
  testContext.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  for (const command of commands) {
    if (isWindows) writeFileSync(join(bin, `${command}.cmd`), '@exit /b 1');
    else symlinkSync(process.execPath, join(bin, command));
  }
  const env = {
    HOME: home,
    USERPROFILE: home,
    CODEX_HOME: join(home, 'codex-home'),
    XDG_CONFIG_HOME: join(home, 'config'),
    PATH: [bin, isWindows ? join(process.env.SystemRoot, 'System32') : '/usr/bin'].join(delimiter),
  };
  if (isWindows) Object.assign(env, { SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT });
  const runScript = (scriptPath, ...args) => spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: home, env, encoding: 'utf8', timeout: 30000,
  });
  const runSetup = (...args) => runScript(setupPath, ...args);
  function putFile(relativePath, fileText, options) {
    const filePath = join(home, relativePath);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, fileText, options);
  }
  const readFile = (relativePath) => readFileSync(join(home, relativePath), 'utf8');
  return { env, home, runScript, runSetup, putFile, readFile };
}

test('settings options select apps, skip no and preserve local fields', (testContext) => {
  const { home, runSetup, putFile, readFile } = createMachine(testContext, ['agy', 'opencode', 'claude']);
  const cliPath = '.gemini/antigravity-cli/settings.json';
  const appPath = '.gemini/config/config.json';
  const opencodePath = 'config/opencode/opencode.json';
  putFile(cliPath, '{"trustedWorkspaces":["local"],"colorScheme":"light"}');
  putFile(appPath, '{"userSettings":{"contextUsageIndicatorEnabled":false,"remoteControlHostname":"local"}}');
  const localPlugins = ['local-plugin', { package: '@org/other@1', options: { local: true } }];
  putFile(opencodePath, JSON.stringify({ mcp: { custom: { token: 'local-secret' } }, compaction: { auto: false }, plugins: localPlugins }));
  putFile('.claude/settings.json', '{"env":{"LOCAL":"existing"}}');
  const firstRun = runSetup('--antigravity-settings', 'no', '--opencode-settings');
  assert.equal(firstRun.status, 0, firstRun.stderr);
  assert.doesNotMatch(firstRun.stdout, /antigravity|no terminal/);
  assert.doesNotMatch(firstRun.stdout + firstRun.stderr, /local-secret/);
  assert.equal(JSON.parse(readFile(cliPath)).colorScheme, 'light');
  assert.equal(JSON.parse(readFile(cliPath)).showFeedbackSurvey, undefined);
  assert.equal(JSON.parse(readFile(appPath)).userSettings.contextUsageIndicatorEnabled, false);
  assert.equal(JSON.parse(readFile(opencodePath)).compaction.auto, true);
  assert.deepEqual(JSON.parse(readFile(opencodePath)).plugins, localPlugins);
  assert.deepEqual(JSON.parse(readFile('.claude/settings.json')), { env: { LOCAL: 'existing' } });
  assert.equal(existsSync(join(home, '.agents', 'kit')), false);
  assert.equal(existsSync(join(home, '.cc-switch', 'settings.json')), false);
  const secondRun = runSetup('--antigravity-settings=yes', '--opencode-settings', 'no', '--claude-settings', 'yes');
  assert.equal(secondRun.status, 0, secondRun.stderr);
  assert.equal(secondRun.stdout.match(/--antigravity-settings/g)?.length, 1);
  assert.equal(JSON.parse(readFile('.claude/settings.json')).env.LOCAL, 'existing');
  assert.equal(JSON.parse(readFile(cliPath)).colorScheme, 'dark');
  assert.equal(JSON.parse(readFile(cliPath)).showFeedbackSurvey, false);
  assert.deepEqual(JSON.parse(readFile(cliPath)).trustedWorkspaces, ['local']);
  assert.equal(JSON.parse(readFile(appPath)).userSettings.remoteControlHostname, 'local');
  assert.equal(JSON.parse(readFile(opencodePath)).compaction.auto, true);
  assert.deepEqual(JSON.parse(readFile(opencodePath)).plugins, localPlugins);
  assert.equal(JSON.parse(readFile(opencodePath)).mcp.custom.token, 'local-secret');
  assert.equal(JSON.parse(readFile('config/opencode/cli.json')).theme.mode, 'dark');
  const finalRun = runSetup('--antigravity-settings', '--opencode-settings', '--claude-settings');
  assert.equal(finalRun.status, 0, finalRun.stderr);
  assert.doesNotMatch(finalRun.stdout, /^updated/m);
});

test('invalid local settings stay untouched and missing apps are skipped', (testContext) => {
  const { home, runSetup, putFile, readFile } = createMachine(testContext, ['opencode']);
  const settingsPath = 'config/opencode/opencode.json';
  putFile(settingsPath, 'local-secret');
  const setupRun = runSetup('--opencode-settings', '--claude-settings');
  assert.equal(setupRun.status, 1);
  assert.doesNotMatch(setupRun.stderr, /local-secret/);
  assert.equal(readFile(settingsPath), 'local-secret');
  assert.equal(existsSync(join(home, '.gemini')), false);
  assert.equal(existsSync(join(home, '.claude')), false);
});

test('Codex edits only selected TOML keys in CODEX_HOME and keeps unrelated tables and comments', (testContext) => {
  const { env, runSetup, putFile, readFile } = createMachine(testContext);
  const configPath = 'codex-home/config.toml';
  const localSection = '# local settings\n[projects."local"]\ntrust_level = "untrusted"';
  putFile(configPath, `model = "local-model"\n\n${localSection}\n`);
  const codexCommand = spawnSync(isWindows ? 'where' : 'which', ['codex'], { encoding: 'utf8' });
  if (codexCommand.status !== 0) return testContext.skip('Codex CLI is not installed');
  env.PATH += delimiter + process.env.PATH;
  const firstRun = runSetup('--codex-settings', 'no');
  assert.equal(firstRun.status, 0, firstRun.stderr);
  assert.equal(readFile(configPath), `model = "local-model"\n\n${localSection}\n`);
  const secondRun = runSetup('--codex-settings', 'yes');
  assert.equal(secondRun.status, 0, secondRun.stderr);
  assert.match(readFile(configPath), /\[feedback\]\s+enabled = false/);
  assert.doesNotMatch(readFile(configPath), /local-model/);
  assert.ok(readFile(configPath).includes(localSection));
  assert.equal(existsSync(join(env.HOME, '.codex', 'config.toml')), false);
});
