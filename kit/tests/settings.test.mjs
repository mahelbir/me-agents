import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const setupPath = fileURLToPath(new URL('../../setup.mjs', import.meta.url));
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
  const runSetup = (...args) => spawnSync(process.execPath, [setupPath, '--settings-only', '--cc-switch-settings', 'no', ...args], {
    cwd: home, env, encoding: 'utf8', timeout: 30000,
  });
  function putFile(relativePath, fileText, options) {
    const filePath = join(home, relativePath);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, fileText, options);
  }
  const readFile = (relativePath) => readFileSync(join(home, relativePath), 'utf8');
  return { env, home, runSetup, putFile, readFile };
}

function createPluginMachine(testContext) {
  const machine = createMachine(testContext);
  const { home, env, putFile } = machine;
  const repo = join(home, 'repo');
  env.PATH = join(home, 'bin');
  mkdirSync(repo);
  copyFileSync(setupPath, join(repo, 'setup.mjs'));
  symlinkSync(join(dirname(setupPath), 'kit'), join(repo, 'kit'), 'junction');
  if (isWindows) putFile('bin/where.cmd', '@if not exist "%~dp0%1.cmd" exit /b 1');
  else putFile('bin/which', '#!/bin/sh\ntest -x "$HOME/bin/$1"\n', { mode: 0o755 });
  putFile('client.cjs', `
const [app, command, ...args] = process.argv.slice(2);
const reply = (payload) => console.log(JSON.stringify(payload));
if (command === 'app-server') {
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id } = JSON.parse(line);
    if (id) reply({ id, result: { layers: [{ name: { type: 'user' }, config: {}, version: '1' }] } });
  });
} else if (command === 'plugin') {
  require('node:fs').appendFileSync('calls', [app, ...args].join(' ') + '\\n');
  if (args[0] === 'marketplace' && args[1] === 'list') reply([{ name: 'me-agents' }]);
  else if (app === 'codex' && args[0] === 'list') reply(JSON.parse(process.env.INSTALLED_PLUGINS || '[]'));
  else if (app === 'codex' && args[0] === 'add') reply({ version: '2.0.0' });
  else reply([]);
}`);
  for (const app of ['claude', 'codex', 'agy', 'opencode']) {
    if (isWindows) putFile(`bin/${app}.cmd`, `@"${process.execPath}" client.cjs ${app} %*`);
    else putFile(`bin/${app}`, `#!/bin/sh\nexec "${process.execPath}" client.cjs ${app} "$@"\n`, { mode: 0o755 });
  }
  const addPlugin = (name, files) => {
    for (const [file, contents] of Object.entries(files)) putFile(`repo/plugins/${name}/${file}`, JSON.stringify(contents));
  };
  const publishPlugins = (...names) => putFile('repo/.claude-plugin/marketplace.json', JSON.stringify({
    name: 'me-agents', plugins: names.map((name) => ({ name, source: `./plugins/${name}` })),
  }));
  const runPlugins = (...args) => spawnSync(process.execPath, [
    join(repo, 'setup.mjs'), ...args, '--missing-tools', 'no',
    '--cc-switch-settings', 'no', '--repo-hooks', 'no',
  ], { cwd: home, env, encoding: 'utf8', timeout: 30000 });
  return { ...machine, repo, addPlugin, publishPlugins, runPlugins };
}

test('setup selects plugins by app and requires a listing only for marketplace installs', (testContext) => {
  const { home, repo, addPlugin, publishPlugins, runPlugins, readFile, putFile } = createPluginMachine(testContext);
  addPlugin('claude-only', { '.claude-plugin/plugin.json': {}, 'hooks/hooks.json': { hooks: {} } });
  addPlugin('codex-only', { '.codex-plugin/plugin.json': { hooks: './.codex-plugin/hooks.json' }, '.codex-plugin/hooks.json': {} });
  addPlugin('agy-only', { '.antigravity-plugin/plugin.json': {}, 'hooks.json': {} });
  addPlugin('opencode-only', { 'package.json': { exports: { './server': './server.mjs' } } });
  addPlugin('unrelated', { 'package.json': { name: 'unrelated' } });
  addPlugin('skill-only', { '.claude-plugin/plugin.json': {}, 'skills/demo/SKILL.md': 'Demo' });
  addPlugin('unlisted', { '.claude-plugin/plugin.json': {}, '.codex-plugin/plugin.json': {}, 'hooks/hooks.json': {} });
  publishPlugins('claude-only', 'codex-only', 'skill-only');
  putFile('.t3/userdata/providers/antigravity/example/config/keep', '');
  putFile('.gemini/config/plugins/agy-only/installed', '');
  const setupRun = runPlugins();
  assert.equal(setupRun.status, 0, setupRun.stderr);
  const calls = readFile('calls').split('\n');
  assert.deepEqual(calls.filter((line) => line.includes('@me-agents')).sort(), [
    'claude install claude-only@me-agents --scope user',
    'codex add codex-only@me-agents',
  ]);
  assert.deepEqual(calls.filter((line) => line.startsWith('agy install ') && line.includes(repo)), [
    `agy install ${join(repo, 'plugins', 'agy-only')}`,
  ]);
  const pluginsPath = join(home, 'config/opencode/plugins');
  assert.equal(realpathSync(join(pluginsPath, 'opencode-only')), realpathSync(join(repo, 'plugins/opencode-only')));
  assert.equal(existsSync(join(pluginsPath, 'unrelated')), false);
  assert.doesNotMatch(setupRun.stdout, /Enable when prompted about opencode-only/);
  assert.equal(existsSync(join(home, '.t3/userdata/providers/antigravity/example/config/plugins/agy-only/installed')), true);
});

test('setup keeps IDE Selection in all four apps and Token Weather Usage in Claude alone', (testContext) => {
  const { home, repo, runPlugins, readFile } = createPluginMachine(testContext);
  for (const folder of ['plugins', '.claude-plugin']) symlinkSync(join(dirname(setupPath), folder), join(repo, folder), 'junction');
  const setupRun = runPlugins();
  assert.equal(setupRun.status, 0, setupRun.stderr);
  const calls = readFile('calls');
  assert.match(calls, /claude install ide-selection@me-agents/);
  assert.match(calls, /claude install token-weather-usage@me-agents/);
  assert.match(calls, /codex add ide-selection@me-agents/);
  assert.ok(calls.includes(`agy install ${join(repo, 'plugins', 'ide-selection')}`));
  assert.doesNotMatch(calls, /^(codex|agy) .*token-weather-usage/m);
  assert.doesNotMatch(calls, /code-me@me-agents/);
  const pluginsPath = join(home, 'config/opencode/plugins');
  assert.ok(existsSync(join(pluginsPath, 'ide-selection')));
  assert.ok(!existsSync(join(pluginsPath, 'token-weather-usage')));
  assert.match(setupRun.stdout, /Enable when prompted about ide-selection/);
  assert.match(setupRun.stdout, /Install missing plugins .*opencode-plugin-bridge.* for opencode/);
  assert.equal(JSON.parse(readFile('config/opencode/opencode.json')).plugins[0].package, 'opencode-plugin-bridge@1.0.0');
});

test('plugins-only covers all apps without syncing preferences or installing tools', (testContext) => {
  const { home, runPlugins, readFile } = createPluginMachine(testContext);
  for (const args of [['--settings-only'], ['unknown'], ['opencode', 'claude']]) {
    assert.equal(runPlugins('--plugins-only', ...args).status, 1);
  }
  const setupRun = runPlugins('--plugins-only', '--missing-plugins', 'yes');
  assert.equal(setupRun.status, 0, setupRun.stderr);
  for (const app of ['claude', 'codex', 'agy', 'opencode']) assert.ok(setupRun.stdout.includes(`for ${app}`));
  assert.deepEqual(Object.keys(JSON.parse(readFile('config/opencode/opencode.json'))), ['plugins']);
  for (const file of ['.agents/kit', '.claude/settings.json', '.gemini/config/config.json', 'config/opencode/cli.json', 'codex-home/config.toml']) {
    assert.equal(existsSync(join(home, file)), false);
  }
});

test('local Codex updates read the Codex version even without a Claude manifest', (testContext) => {
  const { repo, env, addPlugin, publishPlugins, runPlugins, readFile, putFile } = createPluginMachine(testContext);
  const names = ['codex-only', 'shared', 'disabled', 'current', 'legacy', 'portable'];
  publishPlugins(...names);
  for (const name of names) {
    addPlugin(name, { '.codex-plugin/plugin.json': { version: name === 'current' ? '1.0.0' : '2.0.0' } });
  }
  addPlugin('shared', { '.claude-plugin/plugin.json': { version: '1.0.0' }, 'hooks/hooks.json': { modules: [] } });
  putFile('legacy/.claude-plugin/plugin.json', '{"version":"2.0.0"}');
  putFile('portable/plugin.json', '{"version":"2.0.0"}');
  env.INSTALLED_PLUGINS = JSON.stringify(names.map((name) => ({
    name, pluginId: `${name}@me-agents`, version: '1.0.0', enabled: name !== 'disabled',
    marketplaceSource: { sourceType: 'local' },
    source: { path: ['legacy', 'portable'].includes(name) ? join(env.HOME, name) : join(repo, 'plugins', name) },
  })));
  const setupRun = runPlugins();
  assert.equal(setupRun.status, 0, setupRun.stderr);
  assert.deepEqual(readFile('calls').split('\n').filter((line) => line.startsWith('codex add ') && line.includes('@me-agents')).sort(), [
    'codex add codex-only@me-agents --json',
    'codex add legacy@me-agents --json',
    'codex add portable@me-agents --json',
    'codex add shared@me-agents --json',
  ]);
});

test('settings-only preserves local fields, asks once per app and adds missing settings on no', (testContext) => {
  const { home, runSetup, putFile, readFile } = createMachine(testContext, ['agy', 'opencode', 'claude']);
  const cliPath = '.gemini/antigravity-cli/settings.json';
  const appPath = '.gemini/config/config.json';
  const opencodePath = 'config/opencode/opencode.json';
  putFile(cliPath, '{"trustedWorkspaces":["local"],"colorScheme":"light"}');
  putFile(appPath, '{"userSettings":{"contextUsageIndicatorEnabled":false,"remoteControlHostname":"local"}}');
  const localPlugins = ['local-plugin', { package: '@org/other@1', options: { local: true } }];
  putFile(opencodePath, JSON.stringify({ mcp: { custom: { token: 'local-secret' } }, compaction: { auto: false }, plugins: localPlugins }));
  putFile('.claude/settings.json', '{"env":{"LOCAL":"existing"}}');
  const firstRun = runSetup('--antigravity-settings', 'no', '--opencode-settings', 'no');
  assert.equal(firstRun.status, 0, firstRun.stderr);
  assert.equal(firstRun.stdout.match(/--antigravity-settings/g)?.length, 1);
  assert.doesNotMatch(firstRun.stdout + firstRun.stderr, /local-secret/);
  assert.equal(JSON.parse(readFile(cliPath)).colorScheme, 'light');
  assert.equal(JSON.parse(readFile(cliPath)).showFeedbackSurvey, false);
  assert.equal(JSON.parse(readFile(appPath)).userSettings.contextUsageIndicatorEnabled, false);
  assert.equal(JSON.parse(readFile(opencodePath)).compaction.auto, false);
  assert.deepEqual(JSON.parse(readFile(opencodePath)).plugins, localPlugins);
  assert.equal(JSON.parse(readFile('.claude/settings.json')).env.LOCAL, 'existing');
  assert.equal(existsSync(join(home, '.agents', 'kit')), false);
  assert.equal(existsSync(join(home, '.cc-switch', 'settings.json')), false);
  const secondRun = runSetup('--antigravity-settings', 'yes', '--opencode-settings', 'yes');
  assert.equal(secondRun.status, 0, secondRun.stderr);
  assert.equal(JSON.parse(readFile(cliPath)).colorScheme, 'dark');
  assert.deepEqual(JSON.parse(readFile(cliPath)).trustedWorkspaces, ['local']);
  assert.equal(JSON.parse(readFile(appPath)).userSettings.remoteControlHostname, 'local');
  assert.equal(JSON.parse(readFile(opencodePath)).compaction.auto, true);
  assert.deepEqual(JSON.parse(readFile(opencodePath)).plugins, localPlugins);
  assert.equal(JSON.parse(readFile(opencodePath)).mcp.custom.token, 'local-secret');
  assert.equal(JSON.parse(readFile('config/opencode/cli.json')).theme.mode, 'dark');
  const finalRun = runSetup();
  assert.equal(finalRun.status, 0, finalRun.stderr);
  assert.doesNotMatch(finalRun.stdout, /^updated/m);
});

test('OpenCode plugin installs and updates require separate approvals and preserve local settings', (testContext) => {
  const { home, runPlugins, putFile, readFile } = createPluginMachine(testContext);
  const settingsPath = 'config/opencode/opencode.json';
  const localPlugin = { package: '@org/other@1', options: { local: true } };
  const localSettings = { plugins: ['local-plugin', localPlugin], mcp: { custom: { token: 'local-secret' } } };
  const runOpencode = (install, update) => {
    const setupRun = runPlugins('--plugins-only', 'opencode', '--missing-plugins', install, '--installed-plugins', update);
    assert.equal(setupRun.status, 0, setupRun.stderr);
    assert.doesNotMatch(setupRun.stdout + setupRun.stderr, /local-secret/);
    return setupRun.stdout;
  };
  putFile(settingsPath, JSON.stringify(localSettings));
  assert.match(runOpencode('no', 'yes'), /Install missing plugins .*opencode-plugin-bridge/);
  assert.deepEqual(JSON.parse(readFile(settingsPath)), localSettings);
  runOpencode('yes', 'no');
  const bridge = {
    package: 'opencode-plugin-bridge@1.0.0',
    options: { codex: false, copilot: false, commands: false, agents: false, mcp: false, hooks: false, shell: false },
  };
  assert.deepEqual(JSON.parse(readFile(settingsPath)), { ...localSettings, plugins: [...localSettings.plugins, bridge] });
  const unpinnedSettings = { ...localSettings, plugins: ['local-plugin', 'opencode-plugin-bridge@latest', localPlugin, bridge] };
  putFile(settingsPath, JSON.stringify(unpinnedSettings));
  assert.match(runOpencode('yes', 'no'), /Update installed plugins for opencode/);
  assert.deepEqual(JSON.parse(readFile(settingsPath)), unpinnedSettings);
  assert.equal(existsSync(join(home, 'calls')), false);
  assert.doesNotMatch(runOpencode('no', 'yes'), /Install missing plugins/);
  assert.deepEqual(JSON.parse(readFile(settingsPath)), { ...localSettings, plugins: ['local-plugin', bridge, localPlugin] });
  assert.doesNotMatch(runOpencode('yes', 'yes'), /Install missing plugins/);
  assert.deepEqual(JSON.parse(readFile(settingsPath)), { ...localSettings, plugins: ['local-plugin', bridge, localPlugin] });
  assert.equal(existsSync(join(home, 'calls')), false);
  for (const folder of ['.agents', '.cc-switch', '.claude', '.gemini', 'codex-home', 'config/opencode/cli.json', 'config/opencode/skills']) {
    assert.equal(existsSync(join(home, folder)), false);
  }
});

test('invalid local settings stay untouched and missing apps are skipped', (testContext) => {
  const { home, runSetup, putFile, readFile } = createMachine(testContext, ['opencode']);
  const settingsPath = 'config/opencode/opencode.json';
  putFile(settingsPath, 'local-secret');
  const setupRun = runSetup();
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
  assert.match(readFile(configPath), /^model = "local-model"/m);
  assert.match(readFile(configPath), /\[feedback\]\s+enabled = false/);
  const secondRun = runSetup('--codex-settings', 'yes');
  assert.equal(secondRun.status, 0, secondRun.stderr);
  assert.doesNotMatch(readFile(configPath), /local-model/);
  assert.ok(readFile(configPath).includes(localSection));
  assert.equal(existsSync(join(env.HOME, '.codex', 'config.toml')), false);
});
