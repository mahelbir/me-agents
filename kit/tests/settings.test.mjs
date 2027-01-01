import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { windowsLauncher } from '../agents/install.mjs';

const setupPath = fileURLToPath(new URL('../../setup.mjs', import.meta.url));
const isWindows = process.platform === 'win32';
const impeccableLauncher = '.cc-switch/skills/impeccable/scripts/impeccable';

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

function createPluginMachine(testContext, extraCommands = []) {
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
const recordCall = (...parts) => require('node:fs').appendFileSync('calls', [app, ...parts].join(' ') + '\\n');
if (app === 'agent-reach' || app === 'git') {
  recordCall(command, ...args);
  reply(command === 'doctor' ? { result: { channels: [] } } : { ok: true });
} else if (command === 'app-server') {
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id } = JSON.parse(line);
    if (id) reply({ id, result: { layers: [{ name: { type: 'user' }, config: {}, version: '1' }] } });
  });
} else if (command === 'plugin') {
  recordCall(...args);
  if (args[0] === 'marketplace' && args[1] === 'list') reply([{ name: 'me-agents' }]);
  else if (app === 'claude' && args[0] === 'list') reply(JSON.parse(process.env.CLAUDE_PLUGINS || '[]'));
  else if (app === 'codex' && args[0] === 'list') reply(JSON.parse(process.env.INSTALLED_PLUGINS || '[]'));
  else if (app === 'codex' && args[0] === 'add') reply({ version: '2.0.0' });
  else reply([]);
}`);
  for (const app of ['claude', 'codex', 'agy', 'opencode', ...extraCommands]) {
    if (isWindows) putFile(`bin/${app}.cmd`, `@"${process.execPath}" client.cjs ${app} %*`);
    else putFile(`bin/${app}`, `#!/bin/sh\nexec "${process.execPath}" client.cjs ${app} "$@"\n`, { mode: 0o755 });
  }
  const addPlugin = (name, files) => {
    for (const [file, contents] of Object.entries(files)) putFile(`repo/plugins/${name}/${file}`, JSON.stringify(contents));
  };
  const publishPlugins = (...names) => putFile('repo/.claude-plugin/marketplace.json', JSON.stringify({
    name: 'me-agents', plugins: names.map((name) => ({ name, source: `./plugins/${name}` })),
  }));
  const runPlugins = (...args) => machine.runScript(join(repo, 'setup.mjs'), ...args);
  return { ...machine, repo, addPlugin, publishPlugins, runPlugins };
}

test('no options run the full setup using prompt defaults without a terminal', (testContext) => {
  const { home, repo, runPlugins, readFile, putFile } = createPluginMachine(testContext, ['agent-reach']);
  if (!isWindows) putFile(impeccableLauncher, '', { mode: 0o600 });
  const setupRun = runPlugins();
  assert.equal(setupRun.status, 0, setupRun.stderr);
  assert.match(setupRun.stdout, /Install missing plugins .*yes \(no terminal\)/);
  assert.equal(realpathSync(join(home, '.agents/kit')), realpathSync(join(repo, 'kit')));
  assert.equal(JSON.parse(readFile('config/opencode/opencode.json')).compaction.auto, true);
  assert.match(readFile('calls'), /^agent-reach doctor$/m);
  assert.match(readFile('calls'), /^claude install /m);
  if (!isWindows) assert.equal(statSync(join(home, impeccableLauncher)).mode & 0o777, 0o700);
});

test('bare actions use their defaults, explicit no skips and invalid arguments fail before setup', (testContext) => {
  const { home, repo, runPlugins, readFile } = createPluginMachine(testContext, ['git', 'agent-reach']);
  mkdirSync(join(repo, '.git'));
  const help = runPlugins('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /--repo-hooks .*default: no/);
  assert.doesNotMatch(help.stdout, /-only/);
  for (const args of [['--settings-only'], ['--plugins-only'], ['--links', 'maybe'], ['--missing-tools', 'yes', 'typo']]) {
    assert.equal(runPlugins(...args).status, 1);
  }
  const skipped = runPlugins('--repo-hooks', '--links=no', '--agent-reach', 'no', '--missing-tools', 'no', '--opencode-settings', 'no');
  assert.equal(skipped.status, 0, skipped.stderr);
  assert.equal(skipped.stdout, '');
  for (const path of ['.agents', 'calls', 'config', '.claude']) assert.equal(existsSync(join(home, path)), false);
  const linked = runPlugins('--links');
  assert.equal(linked.status, 0, linked.stderr);
  assert.equal(realpathSync(join(home, '.agents/kit')), realpathSync(join(repo, 'kit')));
  assert.equal(existsSync(join(home, 'calls')), false);
  const selected = runPlugins('--agent-reach', '--opencode-settings', 'yes');
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(readFile('calls'), /^agent-reach skill link /m);
  assert.match(readFile('calls'), /^agent-reach doctor$/m);
  assert.doesNotMatch(readFile('calls'), /^(git|claude|agy|codex) /m);
  assert.equal(JSON.parse(readFile('config/opencode/opencode.json')).plugins, undefined);
});

test('Impeccable setup restores only the launcher owner execute bit', { skip: isWindows }, (testContext) => {
  const { home, putFile, runSetup } = createMachine(testContext);
  const launcherMode = () => statSync(join(home, impeccableLauncher)).mode & 0o777;
  putFile(impeccableLauncher, '', { mode: 0o640 });
  const originalMode = launcherMode();
  assert.equal(runSetup('--impeccable', 'no').status, 0);
  assert.equal(launcherMode(), originalMode);
  const repair = runSetup('--impeccable');
  assert.equal(repair.status, 0, repair.stderr);
  assert.equal(launcherMode(), originalMode | 0o100);
  assert.equal(runSetup('--impeccable').stdout, '');
});

test('Impeccable setup skips missing launchers and symbolic links', { skip: isWindows }, (testContext) => {
  const { home, putFile, runSetup } = createMachine(testContext);
  assert.equal(runSetup('--impeccable').status, 0);
  const launcherPath = join(home, impeccableLauncher);
  assert.equal(existsSync(launcherPath), false);
  putFile('other', '', { mode: 0o600 });
  mkdirSync(dirname(launcherPath), { recursive: true });
  symlinkSync(join(home, 'other'), launcherPath);
  assert.equal(runSetup('--impeccable').status, 0);
  assert.equal(statSync(launcherPath).mode & 0o777, 0o600);
});

test('retired plugins run independently of installations and updates', (testContext) => {
  const { env, home, runPlugins, readFile } = createPluginMachine(testContext);
  env.CLAUDE_PLUGINS = JSON.stringify([{ id: 'typescript-lsp@claude-plugins-official', scope: 'user' }]);
  const setupRun = runPlugins('--retired-plugins');
  assert.equal(setupRun.status, 0, setupRun.stderr);
  assert.match(readFile('calls'), /^claude uninstall typescript-lsp@claude-plugins-official/m);
  assert.doesNotMatch(readFile('calls'), / (install|add|update|upgrade) /);
  assert.doesNotMatch(setupRun.stdout, /Install missing plugins|Update installed plugins|no terminal/);
  assert.equal(existsSync(join(home, 'config')), false);
});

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
  const setupRun = runPlugins('--missing-plugins', 'yes');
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
  const setupRun = runPlugins('--missing-plugins', 'yes');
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

test('missing plugins cover all apps without syncing preferences or installing tools', (testContext) => {
  const { home, runPlugins, readFile } = createPluginMachine(testContext);
  const setupRun = runPlugins('--missing-plugins');
  assert.equal(setupRun.status, 0, setupRun.stderr);
  for (const app of ['claude', 'codex', 'agy', 'opencode']) assert.ok(setupRun.stdout.includes(`for ${app}`));
  assert.doesNotMatch(setupRun.stdout, /Update installed plugins|no terminal/);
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
  const setupRun = runPlugins('--installed-plugins', 'yes');
  assert.equal(setupRun.status, 0, setupRun.stderr);
  assert.deepEqual(readFile('calls').split('\n').filter((line) => line.startsWith('codex add ') && line.includes('@me-agents')).sort(), [
    'codex add codex-only@me-agents --json',
    'codex add legacy@me-agents --json',
    'codex add portable@me-agents --json',
    'codex add shared@me-agents --json',
  ]);
});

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

test('OpenCode plugin installs and updates require separate approvals and preserve local settings', (testContext) => {
  const { home, runSetup, putFile, readFile } = createMachine(testContext, ['opencode']);
  const settingsPath = 'config/opencode/opencode.json';
  const localPlugin = { package: '@org/other@1', options: { local: true } };
  const localSettings = { plugins: ['local-plugin', localPlugin], mcp: { custom: { token: 'local-secret' } } };
  const runOpencode = (install, update) => {
    const setupRun = runSetup('--missing-plugins', install, '--installed-plugins', update);
    assert.equal(setupRun.status, 0, setupRun.stderr);
    assert.doesNotMatch(setupRun.stdout + setupRun.stderr, /local-secret/);
    return setupRun.stdout;
  };
  putFile(settingsPath, JSON.stringify(localSettings));
  assert.doesNotMatch(runOpencode('no', 'yes'), /Install missing plugins/);
  assert.deepEqual(JSON.parse(readFile(settingsPath)), localSettings);
  runOpencode('yes', 'no');
  const bridge = {
    package: 'opencode-plugin-bridge@1.0.0',
    options: { codex: false, copilot: false, commands: false, agents: false, mcp: false, hooks: false, shell: false },
  };
  assert.deepEqual(JSON.parse(readFile(settingsPath)), { ...localSettings, plugins: [...localSettings.plugins, bridge] });
  const unpinnedSettings = { ...localSettings, plugins: ['local-plugin', 'opencode-plugin-bridge@latest', localPlugin, bridge] };
  putFile(settingsPath, JSON.stringify(unpinnedSettings));
  assert.doesNotMatch(runOpencode('yes', 'no'), /Update installed plugins for opencode/);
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

function createAgentMachine(t, apps = [], commandMode = 0o755) {
  const machine = createMachine(t, apps);
  const {home, env, putFile, runScript} = machine;
  const repo = join(home, 'repo');
  const bin = join(home, '.local', 'bin');
  env.PATH = [bin, env.PATH].join(delimiter);
  putFile('repo/agents/sample.local.json', JSON.stringify({
    root: '../../external project', instructions: 'role.md', command: 'tool.mjs', mcp: '.mcp.json',
  }));
  putFile('external project/role.md', '# Örnek\n\nCheck samples.\n\nPrivate instructions.');
  putFile('external project/.mcp.json', '{"mcpServers":{}}');
  putFile('external project/tool.mjs', '#!/usr/bin/env node\nconsole.log(process.cwd());\n', {mode: commandMode});
  copyFileSync(setupPath, join(repo, 'setup.mjs'));
  const kit = join(repo, 'kit');
  mkdirSync(join(kit, 'agents'), {recursive: true});
  copyFileSync(join(dirname(setupPath), 'kit/agents/install.mjs'), join(kit, 'agents/install.mjs'));
  for (const folder of ['scripts', 'codex']) {
    symlinkSync(join(dirname(setupPath), 'kit', folder), join(kit, folder), 'junction');
  }
  mkdirSync(join(home, '.agents'), {recursive: true});
  symlinkSync(kit, join(home, '.agents/kit'), 'junction');
  return {
    ...machine,
    runSetup: (...args) => runScript(join(repo, 'setup.mjs'), ...args),
    syncMcp: (...files) => runScript(join(home, '.agents/kit/agents/install.mjs'), ...files),
  };
}

test('first setup finds clients in the user bin even when the shell PATH omits it', {skip: isWindows}, t => {
  const {home, env, readFile, runSetup} = createAgentMachine(t);
  const bin = join(home, '.local/bin');
  mkdirSync(bin, {recursive: true});
  symlinkSync(process.execPath, join(bin, 'agy'));
  env.PATH = env.PATH.split(delimiter).filter(entry => entry !== bin).join(delimiter);
  const setup = runSetup('--links', '--agents');
  assert.equal(setup.status, 0, setup.stderr);
  assert.match(readFile('.gemini/config/agents/sample.md'), /Örnek/);
  assert.ok(setup.stdout.includes('Add ' + bin + ' to PATH'));
});

test('incompatible agent flags fail before setup creates any link', t => {
  const {home, runSetup} = createMachine(t);
  const setup = runSetup('--links', '--agents', '--remove-agents', 'yes');
  assert.equal(setup.status, 1);
  assert.match(setup.stderr, /Choose either/);
  assert.equal(existsSync(join(home, '.agents/kit')), false);
});

test('rerunning setup after a partial install recovers without losing ownership', t => {
  const {home, env, readFile, runSetup} = createAgentMachine(t, ['claude', 'agy']);
  const failure = `
    import fs from 'node:fs/promises';
    import {syncBuiltinESMExports} from 'node:module';
    const rename = fs.rename;
    fs.rename = (source, target) => {
      if (target.includes('.gemini')) throw new Error('Simulated write failure');
      return rename(source, target);
    };
    syncBuiltinESMExports();
  `;
  env.NODE_OPTIONS = '--import=data:text/javascript;base64,' + Buffer.from(failure).toString('base64');
  const partial = runSetup('--agents');
  delete env.NODE_OPTIONS;
  assert.equal(partial.status, 1);
  assert.match(partial.stderr, /Simulated write failure/);
  assert.equal(existsSync(join(home, '.gemini/config/agents/sample.md')), false);
  const retry = runSetup('--agents');
  assert.equal(retry.status, 0, retry.stderr);
  assert.match(readFile('.claude/agents/sample.md'), /Örnek/);
  assert.match(readFile('.gemini/config/agents/sample.md'), /Örnek/);
  assert.equal(runSetup('--remove-agents', 'yes').status, 0);
  assert.equal(existsSync(join(home, '.claude/agents/sample.md')), false);
});

test('Windows launchers preserve spaces, percent signs and user arguments', () => {
  const launcher = windowsLauncher('C:/Test Path/%demo%/app.mjs');
  assert.ok(launcher.includes('node "C:/Test Path/%%demo%%/app.mjs" %*'));
  assert.match(launcher, /DisableDelayedExpansion/);
});

test('skill refresh follows the exact MCP source and only updates installed personal roles', t => {
  const {home, putFile, readFile, runSetup, syncMcp} = createAgentMachine(t, ['claude', 'agy', 'codex']);
  const source = 'external project/.mcp.json';
  const claude = '.claude/agents/sample.md';
  const agy = '.gemini/config/agents/sample.md';
  const codex = 'codex-home/agents/sample.toml';
  putFile('repo/agents/other/agent.md', '# Other\n\nUnrelated role.');
  const setup = runSetup('--agents');
  assert.equal(setup.status, 0, setup.stderr);
  const before = readFile(claude);
  putFile('.claude/agents/other.md', 'handwritten');
  putFile(codex, 'keep my edits');
  putFile('repo/agents/new.local.json', readFile('repo/agents/sample.local.json'));
  putFile('unrelated/.mcp.json', '{"mcpServers":{}}');
  putFile(source, '{"mcpServers":{"added":{"url":"https://added.invalid/mcp"}}}');
  assert.equal(syncMcp('unrelated/.mcp.json').status, 0);
  assert.equal(readFile(claude), before);
  const updated = syncMcp(join(home, source));
  assert.equal(updated.status, 0, updated.stderr);
  for (const file of [claude, agy]) assert.match(readFile(file), /added\.invalid/);
  assert.equal(readFile(codex), 'keep my edits');
  assert.equal(readFile('.claude/agents/other.md'), 'handwritten');
  assert.equal(existsSync(join(home, '.claude/agents/new.md')), false);
  assert.equal(syncMcp(source).status, 0);
  putFile(source, '{"mcpServers":{}}');
  assert.equal(syncMcp(source).status, 0);
  assert.equal(readFile(claude), before);
  assert.doesNotMatch(readFile(agy), /mcpServers/);
});

test('a failed refresh preserves existing role files and does not reveal project credentials', t => {
  const {putFile, readFile, runSetup, syncMcp} = createAgentMachine(t, ['claude', 'agy']);
  const source = 'external project/.mcp.json';
  const claude = '.claude/agents/sample.md';
  const agy = '.gemini/config/agents/sample.md';
  assert.equal(runSetup('--agents').status, 0);
  const before = readFile(claude);
  putFile(source, '{"mcpServers":private-fixture}');
  const malformed = syncMcp(source);
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /Invalid JSON/);
  assert.doesNotMatch(malformed.stderr, /private-fixture/);
  for (const server of [
    {command: 'node', args: ['private-fixture']},
    {url: 'https://example.invalid/mcp', headersHelper: 'private-fixture'},
    {url: 'https://private-fixture@example.invalid/mcp'},
  ]) {
    putFile(source, JSON.stringify({mcpServers: {demo: server}}));
    const failed = syncMcp(source);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /plain HTTPS/);
    assert.doesNotMatch(failed.stdout + failed.stderr, /private-fixture/);
    assert.equal(readFile(claude), before);
  }
  putFile(source, '{"mcpServers":{"demo":{"url":"https://example.invalid/mcp"}}}');
  putFile(agy, 'user edit');
  const blocked = syncMcp(source);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /Preserving unmanaged or edited/);
  assert.equal(readFile(agy), 'user edit');
  assert.equal(readFile(claude), before);
});

test('agent setup targets installed apps only, preserves unrelated files and keeps data on removal', (t) => {
  const machine = createAgentMachine(t, ['claude', 'codex', 'agy']);
  const {home, env, readFile, putFile, runSetup} = machine;
  const bin = join(home, '.local', 'bin');
  env.PATH = [env.PATH, dirname(process.execPath)].join(delimiter);
  env.CLAUDE_CONFIG_DIR = join(home, '.claude');
  const privateFile = 'external project/.mcp.json';
  const endpoint = 'https://example.invalid/mcp';
  const server = {type: 'http', url: endpoint};
  putFile(privateFile, JSON.stringify({mcpServers: {demo: server}}));
  putFile('.claude/agents/other.md', 'handwritten');
  const setup = runSetup('--agents');
  assert.equal(setup.status, 0, setup.stderr);
  const claude = readFile('.claude/agents/sample.md');
  const codex = readFile('codex-home/agents/sample.toml');
  const agy = readFile('.gemini/config/agents/sample.md');
  for (const definition of [claude, codex, agy]) {
    assert.match(definition, /Örnek/);
    assert.match(definition, /external project/);
    assert.match(definition, /role\.md/);
  }
  assert.ok(claude.includes(JSON.stringify({demo: server})));
  assert.ok(agy.includes(JSON.stringify({name: 'demo', serverUrl: endpoint})));
  assert.doesNotMatch(codex, /example\.invalid|mcp_servers|mcpServers/);
  const command = join(bin, isWindows ? 'sample.cmd' : 'sample');
  const launched = spawnSync('sample', ['--help'], {cwd: home, env, shell: isWindows, encoding: 'utf8'});
  assert.equal(launched.status, 0, launched.stderr);
  assert.equal(launched.stdout.trim(), home);
  const repeated = runSetup('--agents');
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.doesNotMatch(repeated.stdout, /Installed /);
  assert.equal(runSetup('--remove-agents', 'yes').status, 0);
  assert.equal(readFile('.claude/agents/other.md'), 'handwritten');
  assert.ok(readFile(privateFile).includes(endpoint));
  assert.equal(existsSync(command), false);
  assert.equal(existsSync(join(home, 'codex-home/agents/sample.toml')), false);
});

test('omitting mcp removes extra servers and ignores user files for private and shared roles', t => {
  const {readFile, putFile, runSetup} = createAgentMachine(t, ['claude', 'agy']);
  const reference = 'repo/agents/sample.local.json';
  const config = JSON.parse(readFile(reference));
  const serverFile = JSON.stringify({mcpServers: {demo: {url: 'https://example.invalid/mcp'}}});
  putFile('external project/.mcp.json', serverFile);
  const first = runSetup('--agents');
  assert.equal(first.status, 0, first.stderr);
  assert.match(readFile('.claude/agents/sample.md'), /mcpServers/);

  delete config.mcp;
  putFile(reference, JSON.stringify(config));
  putFile('repo/agents/shared/agent.md', '# Shared\n\nCheck shared files.');
  putFile('.agents/data/agents/sample/mcp.json', serverFile);
  putFile('.agents/data/agents/shared/mcp.json', serverFile);
  const updated = runSetup('--agents');
  assert.equal(updated.status, 0, updated.stderr);
  for (const id of ['sample', 'shared']) {
    for (const folder of ['.claude/agents', '.gemini/config/agents']) {
      assert.doesNotMatch(readFile(`${folder}/${id}.md`), /mcpServers|example\.invalid/);
    }
    assert.equal(readFile(`.agents/data/agents/${id}/mcp.json`), serverFile);
  }
});

test('setup preserves existing personal roles before installing any command', t => {
  const {home, env, putFile, readFile, runSetup} = createAgentMachine(t, ['claude']);
  env.CLAUDE_CONFIG_DIR = join(home, '.claude');
  const file = '.claude/agents/sample.md';
  putFile(file, 'local role');
  const result = runSetup('--agents');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Preserving unmanaged/);
  assert.equal(readFile(file), 'local role');
  assert.equal(existsSync(join(home, '.local/bin/sample')), false);
});

test('setup skips missing apps and refuses to replace an edited role on update or removal', t => {
  const {home, env, readFile, putFile, runSetup} = createAgentMachine(t, ['codex']);
  const file = 'codex-home/agents/sample.toml';
  const first = runSetup('--agents');
  assert.equal(first.status, 0, first.stderr);
  assert.equal(existsSync(join(home, '.claude/agents/sample.md')), false);
  assert.equal(existsSync(join(home, '.gemini/config/agents/sample.md')), false);
  putFile(file, 'edited role');
  for (const args of [['--agents'], ['--remove-agents', 'yes']]) {
    const outcome = runSetup(...args);
    assert.equal(outcome.status, 1);
    assert.equal(readFile(file), 'edited role');
  }
});

test('setup does not replace a manually installed sample executable', t => {
  const {putFile, readFile, runSetup} = createAgentMachine(t);
  const file = '.local/bin/' + (isWindows ? 'sample.cmd' : 'sample');
  putFile(file, 'my other command');
  assert.equal(runSetup('--agents').status, 1);
  assert.equal(readFile(file), 'my other command');
});

test('agent setup leaves a non-executable external command untouched', {skip: isWindows}, t => {
  const {home, runSetup} = createAgentMachine(t, ['codex'], 0o600);
  const script = join(home, 'external project/tool.mjs');
  assert.equal(runSetup('--agents').status, 1);
  assert.equal(statSync(script).mode & 0o777, 0o600);
  assert.equal(existsSync(join(home, '.local/bin/sample')), false);
});

test('an unavailable external source does not remove the last installed role', t => {
  const {readFile, putFile, runSetup} = createAgentMachine(t, ['codex']);
  assert.equal(runSetup('--agents').status, 0);
  const file = 'codex-home/agents/sample.toml';
  const before = readFile(file);
  assert.doesNotMatch(before, /Private instructions/);
  putFile('repo/agents/sample.local.json', '{"root":"../../missing"}');
  assert.equal(runSetup('--agents').status, 1);
  assert.equal(readFile(file), before);
});

test('regular and external agents coexist but duplicate identifiers fail before writing', t => {
  const {readFile, putFile, runSetup} = createAgentMachine(t, ['codex']);
  putFile('repo/agents/local/agent.md', '# Local\n\nCheck local files.');
  const first = runSetup('--agents');
  assert.equal(first.status, 0, first.stderr);
  assert.match(readFile('codex-home/agents/local.toml'), /Check local files/);
  putFile('repo/agents/sample/agent.md', '# Duplicate\n\nOther agent.');
  assert.match(runSetup('--agents').stderr, /Duplicate agent ID/);
  assert.match(readFile('codex-home/agents/sample.toml'), /Check samples/);
});
