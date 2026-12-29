#!/usr/bin/env node
// Agents: to use this script, run `node setup.mjs --help` instead of reading this file.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { readCodexSettings } from './kit/codex/settings.mjs';

const isWindows = process.platform === 'win32';
const homePath = homedir();
const repoPath = dirname(fileURLToPath(import.meta.url));
const repoKitPath = join(repoPath, 'kit');
const codexConfigPath = join(process.env.CODEX_HOME ?? join(homePath, '.codex'), 'config.toml');
const opencodeConfigPath = join(process.env.XDG_CONFIG_HOME || join(homePath, '.config'), 'opencode');
const opencodeSettingsPath = join(opencodeConfigPath, 'opencode.json');
const settingsTemplates = [
  {
    name: 'claude',
    appCommand: 'claude',
    files: [{ templateName: 'settings.json', settingsPath: join(homePath, '.claude', 'settings.json') }],
  },
  {
    name: 'codex',
    appCommand: 'codex',
    files: [{ templateName: 'settings.json', settingsPath: codexConfigPath, readSettings: readCodexSettings }],
  },
  {
    name: 'antigravity',
    appCommand: 'agy',
    files: [
      { templateName: 'config.json', settingsPath: join(homePath, '.gemini', 'config', 'config.json') },
      { templateName: 'settings.json', settingsPath: join(homePath, '.gemini', 'antigravity-cli', 'settings.json') },
    ],
  },
  {
    name: 'opencode',
    appCommand: 'opencode',
    files: [
      { templateName: 'opencode.json', settingsPath: opencodeSettingsPath },
      { templateName: 'cli.json', settingsPath: join(opencodeConfigPath, 'cli.json') },
    ],
  },
  {
    name: 'cc-switch',
    files: [{ templateName: 'settings.json', settingsPath: join(homePath, '.cc-switch', 'settings.json') }],
    ownerProcessName: 'cc-switch',
    ownerAppName: 'CC Switch',
    confirmQuestion: 'Apply the CC Switch settings from kit/cc-switch/settings.json?',
  },
];
const agentsKitPath = join(homePath, '.agents', 'kit');
const ccSwitchSkillsPath = join(homePath, '.cc-switch', 'skills');
const agySkillsPath = join(homePath, '.gemini', 'config', 'skills');
const agyPluginsPath = join(homePath, '.gemini', 'config', 'plugins');
const t3AgyProfilesPath = join(homePath, '.t3', 'userdata', 'providers', 'antigravity');
const opencodePluginsPath = join(opencodeConfigPath, 'plugins');
const userBinPath = join(homePath, '.local', 'bin');
const bundledCommands = [
  { commandName: 'codex', commandPath: '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex' },
  { commandName: 'opencode', commandPath: '/Applications/OpenCode.app/Contents/Resources/opencode-cli' },
];

const repoHooksPath = '.githooks';
const repoMarketplaceName = 'me-agents';
const repoPluginsPath = join(repoPath, 'plugins');
const typescriptPluginId = 'typescript-native-lsp@typescript-native-lsp';
const toolPrerequisites = {
  java: { prerequisiteLabel: 'Java (https://adoptium.net)', checkCommand: ['java', '-version'] },
  python: { prerequisiteLabel: 'Python 3.10+ (https://www.python.org/downloads)', checkCommand: [isWindows ? 'python' : 'python3', '--version'] },
  xcodeTools: { prerequisiteLabel: 'Xcode Command Line Tools', checkCommand: ['xcode-select', '-p'], manualCommand: 'xcode-select --install' },
};
const installerLabels = {
  brew: 'Homebrew (https://brew.sh)',
  cargo: 'rustup',
  npm: 'Node.js (https://nodejs.org)',
  scoop: 'Scoop (https://scoop.sh)',
  winget: 'winget (App Installer from the Microsoft Store)',
};
const rustupPosixManualCommand = "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh";
const buildWingetCommand = (wingetPackageId) => ['winget', 'install', '--id', wingetPackageId, '-e'];
const buildNpmCommand = (npmPackageName, isScriptAllowed = false) => [
  'npm',
  'install',
  '--global',
  npmPackageName,
  ...(isScriptAllowed ? [`--allow-scripts=${npmPackageName}`] : []),
];
const baseTools = [
  { toolCommand: 'gh', installCommands: { darwin: ['brew', 'install', 'gh'], win32: buildWingetCommand('GitHub.cli') } },
  {
    toolCommand: 'rustup',
    manualCommands: { darwin: rustupPosixManualCommand, linux: rustupPosixManualCommand, win32: buildWingetCommand('Rustlang.Rustup').join(' ') },
  },
  {
    toolCommand: 'uv',
    installCommands: { darwin: ['brew', 'install', 'uv'], win32: buildWingetCommand('astral-sh.uv') },
    manualCommands: { linux: 'curl -LsSf https://astral.sh/uv/install.sh | sh' },
  },
  { toolCommand: 'go', manualCommands: { darwin: 'brew install go', linux: 'https://go.dev/dl', win32: buildWingetCommand('GoLang.Go').join(' ') } },
  { toolCommand: 'glab', installCommands: { darwin: ['brew', 'install', 'glab'], win32: buildWingetCommand('GLab.GLab') } },
];
const agentReachEnv = { AGENT_REACH_LANG: 'en' };
const agentTools = [
  {
    toolCommand: 'agent-reach',
    installCommands: { any: ['uv', 'tool', 'install', 'https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip'] },
    installEnv: { UV_PYTHON_DOWNLOADS: 'never' },
    prerequisiteNames: { any: ['python'] },
    failureHint: 'install Python 3.10 or later manually',
    setupCommands: [['agent-reach', 'setup']],
    setupEnv: agentReachEnv,
  },
  {
    toolCommand: 'firecrawl-local',
    installCommands: { any: ['cargo', 'install', 'firecrawl-local'] },
    prerequisiteNames: { darwin: ['xcodeTools'] },
    failureHint: 'a C compiler is required, such as Microsoft C++ Build Tools on Windows',
  },
  {
    toolCommand: 'opencli',
    installCommands: { any: buildNpmCommand('@jackwener/opencli', true) },
    setupCheck: {
      checkCommand: ['opencli', 'doctor'],
      isSetupDone: (doctorOutput) => JSON.parse(doctorOutput).data?.extensionConnected === true,
    },
    setupNote:
      'The Chrome extension is disconnected. Install it from https://chromewebstore.google.com/detail/opencli/ildkmabpimmkaediidaifkhjpohdnifk or open Chrome if it is already installed.',
    skillRepo: 'jackwener/OpenCLI',
    skillNames: ['opencli-adapter-author', 'opencli-autofix', 'opencli-browser', 'opencli-usage'],
  },
  {
    toolCommand: 'agent-desktop',
    installCommands: { any: buildNpmCommand('agent-desktop', true) },
    skillRepo: 'vercel-labs/agent-desktop',
    skillNames: ['agent-desktop'],
  },
  { toolCommand: 'cf', installCommands: { any: buildNpmCommand('cf') } },
];
const agentReachChannels = [
  { channelName: 'github' },
  { channelName: 'youtube' },
  { channelName: 'web' },
  { channelName: 'reddit' },
  { channelName: 'v2ex' },
  { channelName: 'twitter', isLoginNeeded: true },
  { channelName: 'facebook', isLoginNeeded: true },
  { channelName: 'linkedin', isLoginNeeded: true },
];
const lspServers = [
  {
    pluginId: 'clangd-lsp@claude-plugins-official',
    toolCommand: 'clangd',
    installCommands: { win32: buildWingetCommand('LLVM.clangd') },
    manualCommands: { darwin: 'xcode-select --install' },
  },
  {
    pluginId: 'gopls-lsp@claude-plugins-official',
    toolCommand: 'gopls',
    installCommands: { any: ['go', 'install', 'golang.org/x/tools/gopls@latest'] },
    installEnv: { GOTOOLCHAIN: 'local' },
    failureHint: 'update Go manually if your version is too old for gopls',
  },
  {
    pluginId: 'jdtls-lsp@claude-plugins-official',
    toolCommand: 'jdtls',
    installCommands: { win32: ['scoop', 'install', 'jdtls'] },
    prerequisiteNames: { win32: ['java', 'python'] },
    manualCommands: { darwin: 'brew install jdtls also installs OpenJDK' },
  },
  {
    pluginId: 'kotlin-lsp@claude-plugins-official',
    toolCommand: 'kotlin-lsp',
    installCommands: { darwin: ['brew', 'install', 'jetbrains/utils/kotlin-lsp'], win32: ['scoop', 'install', 'kotlin-lsp'] },
  },
  {
    pluginId: 'lua-lsp@claude-plugins-official',
    toolCommand: 'lua-language-server',
    installCommands: { darwin: ['brew', 'install', 'lua-language-server'], win32: buildWingetCommand('LuaLS.lua-language-server') },
  },
  { pluginId: 'php-lsp@claude-plugins-official', toolCommand: 'intelephense', installCommands: { any: buildNpmCommand('intelephense') } },
  { pluginId: 'pyright-lsp@claude-plugins-official', toolCommand: 'pyright-langserver', installCommands: { any: buildNpmCommand('pyright') } },
  { pluginId: 'rust-analyzer-lsp@claude-plugins-official', toolCommand: 'rust-analyzer', installCommands: { any: ['rustup', 'component', 'add', 'rust-analyzer'] } },
  {
    pluginId: 'swift-lsp@claude-plugins-official',
    toolCommand: 'sourcekit-lsp',
    manualCommands: { darwin: 'xcode-select --install', win32: buildWingetCommand('Swift.Toolchain').join(' ') },
  },
  { pluginId: typescriptPluginId, toolCommand: 'tsc', manualCommands: { any: buildNpmCommand('typescript').join(' ') } },
  { pluginId: typescriptPluginId, toolCommand: 'typescript-language-server', installCommands: { any: buildNpmCommand('typescript-language-server') } },
];

const repoMarketplace = { marketplaceName: repoMarketplaceName, marketplaceSource: repoPath };
const buildRepoPluginId = (pluginName) => `${pluginName}@${repoMarketplaceName}`;
const buildRepoAgyPlugin = (pluginName) => ({ pluginId: pluginName, pluginSource: join(repoPluginsPath, pluginName) });
const claudeManifestFile = join('.claude-plugin', 'plugin.json');
const codexManifestFile = join('.codex-plugin', 'plugin.json');
const repoPlugins = discoverRepoPlugins();
const claudeCatalog = {
  marketplaces: [
    ...(repoPlugins.claude.length ? [repoMarketplace] : []),
    { marketplaceName: 'claude-code-warp', marketplaceSource: 'warpdotdev/claude-code-warp' },
    { marketplaceName: 'typescript-native-lsp', marketplaceSource: 'rubberduck-studio/typescript-native-lsp@v2.2.0' },
  ],
  pluginIds: [
    ...new Set(lspServers.map(({ pluginId }) => pluginId)),
    ...repoPlugins.claude.map(buildRepoPluginId),
    'mattpocock-skills@claude-plugins-official',
    'warp@claude-code-warp',
  ],
  retiredPluginIds: ['typescript-lsp@claude-plugins-official'],
};
const codexHookPluginIds = repoPlugins.codex.filter(({ hasHooks }) => hasHooks).map(({ name }) => buildRepoPluginId(name));
const codexCatalog = {
  marketplaces: [repoMarketplace, { marketplaceName: 'mattpocock', marketplaceSource: 'mattpocock/skills' }],
  pluginIds: [...repoPlugins.codex.map(({ name }) => buildRepoPluginId(name)), 'mattpocock-skills@mattpocock'],
  retiredPluginIds: [],
};
const agyCatalog = {
  plugins: [
    ...repoPlugins.agy.map(buildRepoAgyPlugin),
    { pluginId: 'mattpocock-skills', pluginSource: 'https://github.com/mattpocock/skills' },
  ],
  retiredPluginIds: [],
};
const opencodeCatalog = {
  packages: [
    {
      package: 'opencode-plugin-bridge@1.0.0',
      options: { codex: false, copilot: false, commands: false, agents: false, mcp: false, hooks: false, shell: false },
    },
  ],
};
const pluginApps = [
  {
    appCommand: 'claude',
    updatablePluginIds: claudeCatalog.pluginIds,
    listAppPlugins: listClaudePlugins,
    listMissingPluginIds: listMissingClaudePluginIds,
    installAppPlugins: installClaudePlugins,
  },
  {
    appCommand: 'codex',
    updatablePluginIds: codexCatalog.pluginIds,
    listAppPlugins: listCodexPlugins,
    listMissingPluginIds: listMissingCodexPluginIds,
    installAppPlugins: installCodexPlugins,
  },
  {
    appCommand: 'agy',
    updatablePluginIds: agyCatalog.plugins.map(({ pluginId }) => pluginId),
    listAppPlugins: listAgyPlugins,
    listMissingPluginIds: listMissingAgyPluginIds,
    installAppPlugins: installAgyPlugins,
  },
  {
    appCommand: 'opencode',
    updatablePluginIds: opencodeCatalog.packages.map(readOpencodePackageName),
    listAppPlugins: listOpencodePlugins,
    listMissingPluginIds: listMissingOpencodePluginIds,
    installAppPlugins: installOpencodePlugins,
  },
];
const pluginAppCommands = pluginApps.map(({ appCommand }) => appCommand);
const pluginUpdateStdio = ['inherit', 'pipe', 'inherit'];

const windowsPathScript =
  "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
const desktopApps = [
  { appName: 'CC Switch', appUrl: 'https://github.com/farion1231/cc-switch/releases' },
  { appName: 'Warp', appUrl: 'https://www.warp.dev' },
  { appName: 'CodexBar', appUrl: 'https://github.com/steipete/CodexBar/releases', platforms: ['darwin'] },
];
const answerOptions = [
  ...settingsTemplates.map(({ name, confirmQuestion }) => ({
    answerOptionName: `${name}-settings`,
    answerOptionHelp: confirmQuestion
      ? 'Apply CC Switch settings from kit/cc-switch/settings.json.'
      : `Apply settings from kit/${name}/. Use "no" to add only missing settings.`,
  })),
  { answerOptionName: 'installed-plugins', answerOptionHelp: 'Update installed plugins.' },
  { answerOptionName: 'missing-plugins', answerOptionHelp: 'Install missing plugins.' },
  { answerOptionName: 'missing-tools', answerOptionHelp: 'Install missing tools.' },
  { answerOptionName: 'repo-hooks', answerOptionHelp: 'Enable Git hooks for this repository on macOS (default: no).' },
  { answerOptionName: 'retired-plugins', answerOptionHelp: 'Remove retired plugins and duplicate Codex plugins from other marketplaces.' },
];
const answerOptionValues = ['yes', 'no'];

const statusLabels = {
  check: 'checking',
  error: 'error',
  install: 'installing',
  keep: 'kept',
  link: 'linked',
  manual: 'manual',
  ok: 'ok',
  relink: 'relinked',
  remove: 'removing',
  setup: 'setting up',
  skip: 'skipped',
  update: 'updated',
};
const statusLabelWidth = Math.max(...Object.values(statusLabels).map((statusLabel) => statusLabel.length));

let linkFailureCount = 0;
let installFailureCount = 0;
const setupNotes = [];
const manualCommandsByTool = new Map();
const blockedToolsByInstaller = new Map();
const prerequisiteResults = new Map();
const declinedToolCommands = [];

function normalizePath(pathValue) {
  const resolvedPath = resolve(pathValue.replace(/^\\\\\?\\/, ''));
  return isWindows ? resolvedPath.toLowerCase() : resolvedPath;
}

function readLinkStat(linkPath) {
  try {
    return lstatSync(linkPath);
  } catch {
    return null;
  }
}

function readLinkTarget(linkPath) {
  return normalizePath(resolve(dirname(linkPath), readlinkSync(linkPath)));
}

function removeLink(linkPath) {
  try {
    unlinkSync(linkPath);
  } catch {
    rmdirSync(linkPath);
  }
}

function printStatus(statusName, statusMessage) {
  const statusLine = `${statusLabels[statusName].padEnd(statusLabelWidth)} ${statusMessage}`;
  if (statusName === 'error') console.error(statusLine);
  else console.log(statusLine);
}

function reportLinkFailure(message) {
  printStatus('error', message);
  linkFailureCount += 1;
}

function createLink(linkPath, targetPath) {
  const linkStat = readLinkStat(linkPath);
  if (linkStat && !linkStat.isSymbolicLink()) {
    reportLinkFailure(`${linkPath} is not a symbolic link. Move it elsewhere and rerun this script.`);
    return;
  }
  if (linkStat && readLinkTarget(linkPath) === normalizePath(targetPath)) {
    printStatus('ok', linkPath);
    return;
  }
  try {
    if (linkStat) removeLink(linkPath);
    mkdirSync(dirname(linkPath), { recursive: true });
    symlinkSync(targetPath, linkPath, 'junction');
    printStatus(linkStat ? 'relink' : 'link', `${linkPath} -> ${targetPath}`);
  } catch (linkError) {
    reportLinkFailure(`${linkPath} -> ${targetPath}: ${linkError.message}`);
  }
}

function listDirectoryNames(parentPath, ...markerPathParts) {
  if (!existsSync(parentPath)) return [];
  return readdirSync(parentPath, { withFileTypes: true })
    .filter((directoryEntry) => directoryEntry.isDirectory() && existsSync(join(parentPath, directoryEntry.name, ...markerPathParts)))
    .map((directoryEntry) => directoryEntry.name);
}

function discoverRepoPlugins() {
  const marketplacePath = join(repoPath, '.claude-plugin', 'marketplace.json');
  const marketplaceEntries = existsSync(marketplacePath) ? readJsonFile(marketplacePath).plugins : [];
  const listedPaths = new Map(marketplaceEntries
    .filter(({ source }) => typeof source === 'string')
    .map(({ name, source }) => [name, resolve(repoPath, source)]));
  const plugins = { claude: [], codex: [], agy: [], opencode: [] };
  for (const name of listDirectoryNames(repoPluginsPath)) {
    const pluginPath = join(repoPluginsPath, name);
    const isListed = listedPaths.get(name) === pluginPath;
    const hasFile = (...parts) => existsSync(join(pluginPath, ...parts));
    if (isListed && hasFile(claudeManifestFile) && hasFile('hooks', 'hooks.json')) plugins.claude.push(name);
    if (isListed && hasFile(codexManifestFile)) {
      const manifest = readJsonFile(join(pluginPath, codexManifestFile));
      plugins.codex.push({ name, hasHooks: Boolean(manifest.hooks) || hasFile('.codex-plugin', 'hooks.json') });
    }
    if (hasFile('.antigravity-plugin', 'plugin.json')) plugins.agy.push(name);
    if (hasFile('package.json')) {
      const { exports } = readJsonFile(join(pluginPath, 'package.json'));
      if (exports?.['./server']) plugins.opencode.push({ name, hasGui: Boolean(exports['./gui-experimental']) });
    }
  }
  return plugins;
}

function runCommand(commandParts, stdio = 'inherit', commandEnv = {}) {
  const [command, ...args] = commandParts;
  return spawnSync(command, args, { stdio, env: { ...process.env, ...commandEnv }, shell: isWindows, encoding: 'utf8' });
}

function hasCommand(command) {
  return runCommand([isWindows ? 'where' : 'which', command], 'ignore').status === 0;
}

function isAppPresent(appCommand, skippedLabel) {
  if (hasCommand(appCommand)) return true;
  printStatus('skip', `${skippedLabel} (${appCommand} command not found)`);
  return false;
}

function reportInstallFailure(message) {
  printStatus('error', message);
  installFailureCount += 1;
}

function addPathEntries(pathEntries) {
  const currentEntries = (process.env.PATH ?? '').split(delimiter);
  const newEntries = pathEntries.filter((pathEntry) => pathEntry && !currentEntries.includes(pathEntry));
  if (newEntries.length > 0) process.env.PATH = [...currentEntries, ...newEntries].join(delimiter);
}

function refreshPath() {
  addPathEntries([join(homePath, '.cargo', 'bin'), userBinPath]);
  if (isWindows) {
    const windowsPathRun = runCommand(['powershell', '-NoProfile', '-Command', windowsPathScript], 'pipe');
    if (windowsPathRun.status === 0) addPathEntries(windowsPathRun.stdout.trim().split(';'));
  }
  if (hasCommand('go')) {
    const goPathRun = runCommand(['go', 'env', 'GOPATH'], 'pipe');
    if (goPathRun.status === 0) addPathEntries([join(goPathRun.stdout.trim(), 'bin')]);
  }
}

async function enableRepoHooks() {
  if (process.platform !== 'darwin' || !existsSync(join(repoPath, '.git'))) return;
  const repoHooksLabel = `Git hooks in ${repoHooksPath}`;
  const gitConfigCommand = ['git', '-C', repoPath, 'config'];
  const currentHooksPath = runCommand([...gitConfigCommand, '--get', 'core.hooksPath'], 'pipe').stdout?.trim();
  if (currentHooksPath === repoHooksPath) {
    printStatus('ok', repoHooksLabel);
    return;
  }
  if (currentHooksPath) {
    setupNotes.push(`Git currently uses ${currentHooksPath}. To switch to ${repoHooksPath}, run git config core.hooksPath ${repoHooksPath} in this repository.`);
    return;
  }
  if (!(await askYesNo('Enable the Git hook that includes the CC Switch skill list in every commit in this repository?', 'repo-hooks', false))) {
    printStatus('skip', repoHooksLabel);
    return;
  }
  printStatus('setup', repoHooksLabel);
  if (runCommand([...gitConfigCommand, 'core.hooksPath', repoHooksPath]).status !== 0) reportInstallFailure(`Could not enable ${repoHooksLabel}`);
}

function listDesktopAppSteps() {
  return desktopApps
    .filter(({ platforms }) => !platforms || platforms.includes(process.platform))
    .filter(({ appName }) => process.platform !== 'darwin' || !existsSync(join('/Applications', `${appName}.app`)))
    .map(({ appName, appUrl }) => `Install ${appName} from ${appUrl}${process.platform === 'darwin' ? '' : ' if it is missing'}`);
}

function printManualSteps() {
  const formatManualStep = (stepSubject, manualCommand) => `Install ${stepSubject}${manualCommand ? ` (${manualCommand})` : ''}`;
  const installerSteps = [...blockedToolsByInstaller].map(([installerLabel, toolCommands]) => {
    const installerStep = formatManualStep(installerLabel, manualCommandsByTool.get(installerLabel));
    manualCommandsByTool.delete(installerLabel);
    return `${installerStep}, then rerun this script to install ${toolCommands.join(', ')}.`;
  });
  const toolSteps = [...manualCommandsByTool].map(([toolCommand, manualCommand]) => formatManualStep(toolCommand, manualCommand));
  for (const manualStep of [...installerSteps, ...toolSteps, ...setupNotes, ...listDesktopAppSteps()]) printStatus('manual', manualStep);
}

function hasPrerequisite({ prerequisiteLabel, checkCommand }) {
  if (!prerequisiteResults.has(prerequisiteLabel)) prerequisiteResults.set(prerequisiteLabel, runCommand(checkCommand, 'ignore').status === 0);
  return prerequisiteResults.get(prerequisiteLabel);
}

function blockTool(blockerLabel, toolCommand) {
  blockedToolsByInstaller.set(blockerLabel, [...(blockedToolsByInstaller.get(blockerLabel) ?? []), toolCommand]);
}

function isToolSetUp({ checkCommand, isSetupDone }) {
  const checkRun = runCommand(checkCommand, 'pipe');
  try {
    return checkRun.status === 0 && isSetupDone(checkRun.stdout);
  } catch {
    return false;
  }
}

function noteToolSetup({ toolCommand, setupCheck, setupNote }, isFreshInstall) {
  if (!setupNote) return;
  if (setupCheck ? !isToolSetUp(setupCheck) : isFreshInstall) setupNotes.push(`${toolCommand}: ${setupNote}`);
}

function noteToolSkills({ toolCommand, skillRepo, skillNames = [] }) {
  if (!skillRepo || !hasCommand(toolCommand)) return;
  const missingSkillNames = skillNames.filter((skillName) => !existsSync(join(ccSwitchSkillsPath, skillName)));
  if (missingSkillNames.length === 0) return;
  setupNotes.push(`${toolCommand} does not include its skills. In CC Switch, open Skills and install ${missingSkillNames.join(', ')} from ${skillRepo}.`);
}

function readToolPlan({ toolCommand, installCommands = {}, prerequisiteNames = {} }, plannedToolCommands = new Set()) {
  if (hasCommand(toolCommand)) return { planStage: 'present' };
  const installCommand = installCommands[process.platform] ?? installCommands.any;
  if (!installCommand) return { planStage: 'manual' };
  const missingPrerequisites = [...(prerequisiteNames.any ?? []), ...(prerequisiteNames[process.platform] ?? [])]
    .map((prerequisiteName) => toolPrerequisites[prerequisiteName])
    .filter((toolPrerequisite) => !hasPrerequisite(toolPrerequisite));
  const isInstallerMissing = !hasCommand(installCommand[0]) && !plannedToolCommands.has(installCommand[0]);
  const planStage = missingPrerequisites.length > 0 || isInstallerMissing ? 'blocked' : 'installable';
  return { planStage, installCommand, missingPrerequisites, isInstallerMissing };
}

function listInstallableToolCommands(tools) {
  const plannedToolCommands = new Set();
  for (const tool of tools) {
    if (readToolPlan(tool, plannedToolCommands).planStage === 'installable') plannedToolCommands.add(tool.toolCommand);
  }
  return [...plannedToolCommands];
}

function installTool(tool, isInstallApproved) {
  const { toolCommand, installEnv = {}, manualCommands = {}, setupCommands = [], setupEnv = {}, failureHint } = tool;
  const { planStage, installCommand, missingPrerequisites, isInstallerMissing } = readToolPlan(tool);
  if (planStage === 'present') {
    printStatus('ok', toolCommand);
    noteToolSetup(tool, false);
    return;
  }
  if (planStage === 'manual') {
    manualCommandsByTool.set(toolCommand, manualCommands[process.platform] ?? manualCommands.any);
    return;
  }
  if (planStage === 'blocked') {
    for (const { prerequisiteLabel, manualCommand } of missingPrerequisites) {
      blockTool(prerequisiteLabel, toolCommand);
      if (manualCommand) manualCommandsByTool.set(prerequisiteLabel, manualCommand);
    }
    if (isInstallerMissing) blockTool(installerLabels[installCommand[0]] ?? installCommand[0], toolCommand);
    return;
  }
  if (!isInstallApproved) {
    declinedToolCommands.push(toolCommand);
    return;
  }
  printStatus('install', `${toolCommand}: ${installCommand.join(' ')}`);
  if (runCommand(installCommand, 'inherit', installEnv).status !== 0) {
    reportInstallFailure(`${toolCommand}: ${installCommand.join(' ')} failed${failureHint ? ` (${failureHint})` : ''}`);
    return;
  }
  refreshPath();
  if (!hasCommand(toolCommand)) {
    reportInstallFailure(`${toolCommand} is installed but missing from PATH. Open a new terminal and rerun this script.`);
    return;
  }
  for (const setupCommand of setupCommands) {
    printStatus('setup', `${toolCommand}: ${setupCommand.join(' ')}`);
    if (runCommand(setupCommand, 'inherit', setupEnv).status !== 0) reportInstallFailure(`${toolCommand}: ${setupCommand.join(' ')} failed`);
  }
  noteToolSetup(tool, true);
}

function runAgentReach(agentReachArgs) {
  const agentReachRun = runCommand(['agent-reach', ...agentReachArgs], 'pipe', agentReachEnv);
  try {
    return JSON.parse(agentReachRun.stdout);
  } catch {
    const outputLines = `${agentReachRun.stderr ?? ''}${agentReachRun.stdout ?? ''}`.trim().split('\n');
    return { ok: false, error: { message: outputLines.at(-1) } };
  }
}

function formatAgentReachError(agentReachReply) {
  return agentReachReply.error?.message ? `: ${agentReachReply.error.message}` : '';
}

function linkAgentReachSkill() {
  if (!hasCommand('agent-reach')) return;
  const ccSwitchSkillPath = join(ccSwitchSkillsPath, 'agent-reach');
  if (!existsSync(ccSwitchSkillPath)) {
    const linkReply = runAgentReach(['skill', 'link', ccSwitchSkillsPath]);
    if (!linkReply.ok) {
      reportInstallFailure(`Could not link the agent-reach skill to CC Switch${formatAgentReachError(linkReply)}`);
      return;
    }
    printStatus('link', ccSwitchSkillPath);
  }
  if (hasCommand('agy') && !existsSync(join(agySkillsPath, 'agent-reach'))) {
    setupNotes.push('Antigravity is missing the agent-reach skill. In CC Switch, open Skills, import agent-reach and enable it for Antigravity.');
  }
}

function syncAgentReachChannels() {
  if (!hasCommand('agent-reach')) return;
  const doctorReply = runAgentReach(['doctor']);
  const channelReports = doctorReply.result?.channels;
  if (!Array.isArray(channelReports)) {
    reportInstallFailure(`Could not read the agent-reach channel list${formatAgentReachError(doctorReply)}`);
    return;
  }
  const addedChannelNames = new Set(channelReports.filter(({ status }) => status !== 'not_added').map(({ channel }) => channel));
  const listedChannelNames = new Set(agentReachChannels.map(({ channelName }) => channelName));
  for (const channelName of [...addedChannelNames].filter((addedChannelName) => !listedChannelNames.has(addedChannelName))) {
    printStatus('remove', `agent-reach ${channelName}`);
    const removeReply = runAgentReach(['remove', channelName]);
    if (!removeReply.ok) reportInstallFailure(`Could not remove the ${channelName} channel from agent-reach${formatAgentReachError(removeReply)}`);
  }
  for (const { channelName, isLoginNeeded } of agentReachChannels) {
    if (addedChannelNames.has(channelName)) {
      printStatus('ok', `agent-reach ${channelName}`);
      continue;
    }
    printStatus('install', `agent-reach ${channelName}`);
    const addReply = runAgentReach(['add', channelName]);
    if (!addReply.ok) {
      reportInstallFailure(`Could not add the ${channelName} channel to agent-reach${formatAgentReachError(addReply)}`);
      continue;
    }
    if (isLoginNeeded && !runAgentReach(['login', channelName, '--import-existing']).ok) {
      setupNotes.push(`Run agent-reach login ${channelName} and sign in to the site in the window that opens.`);
    }
  }
}

function readPluginCommandReply(clientCommand, pluginArgs, stdio = 'pipe') {
  const pluginCommandRun = runCommand([clientCommand, 'plugin', ...pluginArgs, '--json'], stdio);
  if (pluginCommandRun.status !== 0) return null;
  try {
    return JSON.parse(pluginCommandRun.stdout);
  } catch {
    return null;
  }
}

function readPluginCommandList(clientCommand, listArgs, listFieldName) {
  const pluginCommandReply = readPluginCommandReply(clientCommand, listArgs);
  if (!pluginCommandReply) return null;
  return Array.isArray(pluginCommandReply) ? pluginCommandReply : pluginCommandReply[listFieldName] ?? [];
}

function listMarketplaces(clientCommand) {
  return readPluginCommandList(clientCommand, ['marketplace', 'list'], 'marketplaces');
}

function listClaudePlugins() {
  return readPluginCommandList('claude', ['list'], 'plugins')?.filter((claudePlugin) => claudePlugin.scope === 'user') ?? null;
}

function listAgyPlugins() {
  return readPluginCommandList('agy', ['list'], 'plugins');
}

function listCodexPlugins() {
  const codexPluginLists = listMarketplaces('codex')?.map((marketplace) =>
    readPluginCommandList('codex', ['list', '--marketplace', marketplace.name], 'installed'),
  );
  return codexPluginLists?.every(Boolean) ? codexPluginLists.flat() : null;
}

function readPluginName(pluginId) {
  return pluginId.replace(/@[^/]+$/, '');
}

function readPluginMarketplaceName(pluginId) {
  return pluginId.split('@')[1];
}

function addMarketplaces(clientCommand, marketplaces) {
  const addedMarketplaces = listMarketplaces(clientCommand);
  if (!addedMarketplaces) {
    reportInstallFailure(`Could not read the ${clientCommand} marketplace list`);
    return;
  }
  const addedMarketplaceNames = new Set(addedMarketplaces.map((marketplace) => marketplace.name));
  for (const { marketplaceName, marketplaceSource } of marketplaces) {
    const marketplaceLabel = `${clientCommand} marketplace ${marketplaceName}`;
    if (addedMarketplaceNames.has(marketplaceName)) {
      printStatus('ok', marketplaceLabel);
      continue;
    }
    printStatus('install', marketplaceLabel);
    if (runCommand([clientCommand, 'plugin', 'marketplace', 'add', marketplaceSource]).status !== 0) reportInstallFailure(`Could not add ${marketplaceLabel}`);
  }
}

function refreshMarketplaces(clientCommand, refreshVerb, marketplaceNames) {
  for (const marketplaceName of new Set(marketplaceNames)) {
    const marketplaceLabel = `${clientCommand} marketplace ${marketplaceName}`;
    printStatus('check', marketplaceLabel);
    const refreshRun = runCommand([clientCommand, 'plugin', 'marketplace', refreshVerb, marketplaceName, '--json'], pluginUpdateStdio);
    if (refreshRun.status !== 0) reportInstallFailure(`Could not update ${marketplaceLabel}`);
  }
}

function reportPluginUpdate(pluginLabel, installedVersion, updatedVersion) {
  const isUpdated = installedVersion !== updatedVersion;
  if (isUpdated) printStatus('update', `${pluginLabel} ${installedVersion} -> ${updatedVersion}`);
  else printStatus('ok', pluginLabel);
  return isUpdated;
}

function installPlugin(pluginLabel, isInstalled, installCommand) {
  if (isInstalled) {
    printStatus('ok', pluginLabel);
    return true;
  }
  printStatus('install', pluginLabel);
  if (runCommand(installCommand).status === 0) return true;
  reportInstallFailure(`Could not install ${pluginLabel}`);
  return false;
}

function removePlugin(pluginLabel, removeCommand) {
  printStatus('remove', pluginLabel);
  if (runCommand(removeCommand).status === 0) return true;
  reportInstallFailure(`Could not remove ${pluginLabel}`);
  return false;
}

function removeClaudePlugin(pluginId) {
  removePlugin(`claude ${pluginId}`, ['claude', 'plugin', 'uninstall', pluginId, '--scope', 'user']);
}

function removeAgyPlugin(pluginId) {
  removePlugin(`agy ${pluginId}`, ['agy', 'plugin', 'uninstall', pluginId]);
}

async function removeRetiredPlugins(appCommand, retiredPluginIds, installedPluginIds, removeAppPlugin) {
  for (const pluginId of retiredPluginIds.filter((retiredPluginId) => installedPluginIds.includes(retiredPluginId))) {
    if (await askYesNo(`${appCommand} no longer uses ${pluginId}. Remove it?`, 'retired-plugins')) removeAppPlugin(pluginId);
    else printStatus('keep', `${appCommand} ${pluginId}`);
  }
}

function listMissingClaudePluginIds(claudePlugins) {
  const installedPluginNames = new Set(claudePlugins.map((claudePlugin) => readPluginName(claudePlugin.id)));
  return claudeCatalog.pluginIds.filter((pluginId) => !installedPluginNames.has(readPluginName(pluginId)));
}

function updateClaudePlugin(pluginId) {
  const pluginLabel = `claude ${pluginId}`;
  const updateReply = readPluginCommandReply('claude', ['update', pluginId, '--scope', 'user'], pluginUpdateStdio);
  if (updateReply) return reportPluginUpdate(pluginLabel, updateReply.oldVersion, updateReply.newVersion);
  reportInstallFailure(`Could not update ${pluginLabel}`);
  return false;
}

function updateClaudePlugins(pluginIds) {
  refreshMarketplaces('claude', 'update', pluginIds.map(readPluginMarketplaceName));
  const updatedPluginIds = pluginIds.filter(updateClaudePlugin);
  if (updatedPluginIds.length > 0) setupNotes.push('Restart open Claude chats to load the updated plugins.');
}

async function installClaudePlugins(claudePlugins, isInstallApproved, isUpdateApproved) {
  const missingPluginIds = listMissingClaudePluginIds(claudePlugins);
  if (isInstallApproved) addMarketplaces('claude', claudeCatalog.marketplaces);
  const installedPluginIds = claudePlugins.map((claudePlugin) => claudePlugin.id);
  await removeRetiredPlugins('claude', claudeCatalog.retiredPluginIds, installedPluginIds, removeClaudePlugin);
  const catalogPluginNames = claudeCatalog.pluginIds.map(readPluginName);
  if (isUpdateApproved) updateClaudePlugins(installedPluginIds.filter((pluginId) => catalogPluginNames.includes(readPluginName(pluginId))));
  for (const pluginId of claudeCatalog.pluginIds) {
    const isInstalled = !missingPluginIds.includes(pluginId);
    if (isInstalled ? isUpdateApproved : !isInstallApproved) continue;
    installPlugin(`claude ${pluginId}`, isInstalled, ['claude', 'plugin', 'install', pluginId, '--scope', 'user']);
  }
}

function readCodexConfigText() {
  return existsSync(codexConfigPath) ? readFileSync(codexConfigPath, 'utf8') : '';
}

function noteCodexHookReview(pluginId, isUpdated) {
  if (!codexHookPluginIds.includes(pluginId)) return;
  if (!isUpdated && readCodexConfigText().includes(`[hooks.state."${pluginId}:`)) return;
  setupNotes.push(`In ChatGPT, open Settings > Hooks and approve the hook for the Codex plugin ${pluginId}.`);
}

function blockCodexPluginImport(pluginId) {
  const pluginConfigHeader = `[plugins."${pluginId}"]`;
  if (!readCodexConfigText().includes(pluginConfigHeader)) appendFileSync(codexConfigPath, `\n${pluginConfigHeader}\nenabled = false\n`);
}

function removeCodexPlugin(pluginId) {
  if (removePlugin(`codex ${pluginId}`, ['codex', 'plugin', 'remove', pluginId])) blockCodexPluginImport(pluginId);
}

function listCodexPluginCopyIds(codexPlugins, pluginId) {
  return codexPlugins
    .filter((codexPlugin) => codexPlugin.name === readPluginName(pluginId) && codexPlugin.pluginId !== pluginId && codexPlugin.enabled !== false)
    .map((codexPlugin) => codexPlugin.pluginId);
}

function listMissingCodexPluginIds(codexPlugins) {
  const installedPluginIds = codexPlugins.map((codexPlugin) => codexPlugin.pluginId);
  return codexCatalog.pluginIds.filter((pluginId) => !installedPluginIds.includes(pluginId) && listCodexPluginCopyIds(codexPlugins, pluginId).length === 0);
}

function isCodexPluginLocal(codexPlugin) {
  return codexPlugin.marketplaceSource?.sourceType === 'local';
}

function upgradeCodexMarketplaces(codexPlugins) {
  const upgradablePlugins = codexPlugins.filter((codexPlugin) => codexCatalog.pluginIds.includes(codexPlugin.pluginId) && !isCodexPluginLocal(codexPlugin));
  if (upgradablePlugins.length === 0) return codexPlugins;
  refreshMarketplaces('codex', 'upgrade', upgradablePlugins.map((codexPlugin) => codexPlugin.marketplaceName));
  return listCodexPlugins() ?? codexPlugins;
}

function updateCodexPlugin(codexPlugin, upgradedPlugins) {
  const { pluginId, version: installedVersion } = codexPlugin;
  const pluginLabel = `codex ${pluginId}`;
  if (!isCodexPluginLocal(codexPlugin)) {
    const upgradedPlugin = upgradedPlugins.find((candidatePlugin) => candidatePlugin.pluginId === pluginId) ?? codexPlugin;
    return reportPluginUpdate(pluginLabel, installedVersion, upgradedPlugin.version);
  }
  const sourceManifestPath = ['plugin.json', codexManifestFile, claudeManifestFile]
    .map((manifestFile) => join(codexPlugin.source.path, manifestFile))
    .find(existsSync);
  if (!sourceManifestPath) {
    reportInstallFailure(`Could not find a plugin manifest for ${pluginLabel} in ${codexPlugin.source.path}.`);
    return false;
  }
  const { version: sourceVersion } = readJsonFile(sourceManifestPath);
  if (sourceVersion === installedVersion) return reportPluginUpdate(pluginLabel, installedVersion, sourceVersion);
  if (codexPlugin.enabled === false) {
    printStatus('keep', `${pluginLabel} ${installedVersion} (update skipped because the plugin is disabled)`);
    return false;
  }
  const addReply = readPluginCommandReply('codex', ['add', pluginId], pluginUpdateStdio);
  if (addReply) return reportPluginUpdate(pluginLabel, installedVersion, addReply.version);
  reportInstallFailure(`Could not update ${pluginLabel}`);
  return false;
}

async function installCodexPlugins(codexPlugins, isInstallApproved, isUpdateApproved) {
  const missingPluginIds = listMissingCodexPluginIds(codexPlugins);
  const installedPluginIds = codexPlugins.map((codexPlugin) => codexPlugin.pluginId);
  await removeRetiredPlugins('codex', codexCatalog.retiredPluginIds, installedPluginIds, removeCodexPlugin);
  const upgradedPlugins = isUpdateApproved ? upgradeCodexMarketplaces(codexPlugins) : codexPlugins;
  for (const pluginId of codexCatalog.pluginIds) {
    if (!isInstallApproved && missingPluginIds.includes(pluginId)) continue;
    const installedPlugin = codexPlugins.find((codexPlugin) => codexPlugin.pluginId === pluginId);
    const isInstalled = Boolean(installedPlugin);
    const copyPluginIds = listCodexPluginCopyIds(codexPlugins, pluginId);
    const copyPluginsText = copyPluginIds.join(', ');
    if (copyPluginIds.length > 0 && !(await askYesNo(`Replace ${copyPluginsText} with ${pluginId} in Codex?`, 'retired-plugins'))) {
      printStatus('keep', `codex ${copyPluginsText}`);
      continue;
    }
    const pluginMarketplaces = codexCatalog.marketplaces.filter(({ marketplaceName }) => pluginId.endsWith(`@${marketplaceName}`));
    if (!isInstalled) addMarketplaces('codex', pluginMarketplaces);
    const isUpdatable = isInstalled && isUpdateApproved;
    if (!isUpdatable && !installPlugin(`codex ${pluginId}`, isInstalled, ['codex', 'plugin', 'add', pluginId])) continue;
    const isUpdated = isUpdatable && updateCodexPlugin(installedPlugin, upgradedPlugins);
    copyPluginIds.forEach(removeCodexPlugin);
    noteCodexHookReview(pluginId, isUpdated);
  }
}

function listMissingAgyPluginIds(agyPlugins) {
  const installedPluginIds = agyPlugins.map((agyPlugin) => agyPlugin.name);
  return agyCatalog.plugins.map(({ pluginId }) => pluginId).filter((pluginId) => !installedPluginIds.includes(pluginId));
}

async function installAgyPlugins(agyPlugins, isInstallApproved, isUpdateApproved) {
  const missingPluginIds = listMissingAgyPluginIds(agyPlugins);
  const installedPluginIds = agyPlugins.map((agyPlugin) => agyPlugin.name);
  await removeRetiredPlugins('agy', agyCatalog.retiredPluginIds, installedPluginIds, removeAgyPlugin);
  for (const { pluginId, pluginSource } of agyCatalog.plugins) {
    const isInstalled = !missingPluginIds.includes(pluginId);
    if (!isInstalled && !isInstallApproved) continue;
    installPlugin(`agy ${pluginId}`, isInstalled && !isUpdateApproved, ['agy', 'plugin', 'install', pluginSource]);
  }
  linkT3AgyPlugins();
}

function linkT3AgyPlugins() {
  const installedPluginNames = repoPlugins.agy.filter((pluginName) => existsSync(join(agyPluginsPath, pluginName)));
  for (const profileName of listDirectoryNames(t3AgyProfilesPath, 'config')) {
    for (const pluginName of installedPluginNames) {
      createLink(join(t3AgyProfilesPath, profileName, 'config', 'plugins', pluginName), join(agyPluginsPath, pluginName));
    }
  }
}

function readOpencodePackageName(plugin) {
  return readPluginName(typeof plugin === 'string' ? plugin : plugin.package);
}

function listOpencodePlugins() {
  try {
    const settings = readSettingsObject(opencodeSettingsPath);
    const { plugins = [] } = settings;
    if (!Array.isArray(plugins)) return null;
    const linked = repoPlugins.opencode.filter(({ name }) => readLinkStat(join(opencodePluginsPath, name))).map(({ name }) => name);
    return { settings, linked, packages: plugins.map(readOpencodePackageName) };
  } catch {
    return null;
  }
}

function listMissingOpencodePluginIds({ linked, packages }) {
  return [
    ...repoPlugins.opencode.map(({ name }) => name).filter((name) => !linked.includes(name)),
    ...opencodeCatalog.packages.map(readOpencodePackageName).filter((name) => !packages.includes(name)),
  ];
}

async function installOpencodePlugins({ settings, linked, packages }, isInstallApproved, isUpdateApproved) {
  for (const { name, hasGui } of repoPlugins.opencode) {
    const isInstalled = linked.includes(name);
    if (!isInstalled && !isInstallApproved) continue;
    const pluginPath = join(opencodePluginsPath, name);
    createLink(pluginPath, join(repoPluginsPath, name));
    if (!isInstalled && readLinkStat(pluginPath)) {
      setupNotes.push(hasGui ? `Restart OpenCode and click Enable when prompted about ${name}.` : `Restart OpenCode to load ${name}.`);
    }
  }
  const plugins = (settings.plugins ?? []).flatMap((plugin, index) => {
    if (!isUpdateApproved) return [plugin];
    const managed = opencodeCatalog.packages.find((entry) => readOpencodePackageName(entry) === packages[index]);
    if (!managed) return [plugin];
    if (packages.indexOf(packages[index]) !== index) return [];
    return [isPlainObject(plugin) ? mergeSettings(plugin, managed) : managed];
  });
  if (isInstallApproved) {
    plugins.push(...opencodeCatalog.packages.filter((plugin) => !packages.includes(readOpencodePackageName(plugin))));
  }
  if (isDeepStrictEqual(plugins, settings.plugins ?? [])) return;
  try {
    writeJsonSettings(opencodeSettingsPath, { ...settings, plugins });
    printStatus('update', opencodeSettingsPath);
    setupNotes.push('Restart OpenCode to load the configured packages.');
  } catch (writeError) {
    reportInstallFailure(`Could not configure OpenCode plugins: ${writeError.message}`);
  }
}

function readPluginPlan({ appCommand, updatablePluginIds, listAppPlugins, listMissingPluginIds, installAppPlugins }) {
  if (!isAppPresent(appCommand, `${appCommand} plugins`)) return null;
  const appPlugins = listAppPlugins();
  if (!appPlugins) {
    reportInstallFailure(`Could not read the ${appCommand} plugin list`);
    return null;
  }
  const missingPluginIds = listMissingPluginIds(appPlugins);
  const isUpdatable = updatablePluginIds.some((pluginId) => !missingPluginIds.includes(pluginId));
  return { appCommand, appPlugins, installAppPlugins, missingPluginIds, isUpdatable };
}

async function installPlugins(appCommand) {
  const apps = appCommand ? pluginApps.filter((app) => app.appCommand === appCommand) : pluginApps;
  const pluginPlans = apps.map(readPluginPlan).filter(Boolean);
  const missingPluginsText = pluginPlans
    .filter(({ missingPluginIds }) => missingPluginIds.length > 0)
    .map(({ appCommand, missingPluginIds }) => `${missingPluginIds.map(readPluginName).join(', ')} for ${appCommand}`)
    .join('; ');
  const isInstallApproved = missingPluginsText === '' || (await askYesNo(`Install missing plugins (${missingPluginsText})?`, 'missing-plugins'));
  if (!isInstallApproved) setupNotes.push(`Rerun this script to install the skipped plugins (${missingPluginsText}).`);
  const updatableAppsText = pluginPlans
    .filter(({ isUpdatable }) => isUpdatable)
    .map(({ appCommand }) => appCommand)
    .join(', ');
  const isUpdateApproved = updatableAppsText !== '' && (await askYesNo(`Update installed plugins for ${updatableAppsText}?`, 'installed-plugins'));
  for (const { appPlugins, installAppPlugins } of pluginPlans) await installAppPlugins(appPlugins, isInstallApproved, isUpdateApproved);
}

function isPlainObject(settingValue) {
  return typeof settingValue === 'object' && settingValue !== null && !Array.isArray(settingValue);
}

function mergeSettings(currentSettings, templateSettings) {
  const mergedSettings = { ...currentSettings };
  for (const [settingKey, templateValue] of Object.entries(templateSettings)) {
    const currentValue = currentSettings[settingKey];
    mergedSettings[settingKey] = isPlainObject(templateValue) && isPlainObject(currentValue) ? mergeSettings(currentValue, templateValue) : templateValue;
  }
  return mergedSettings;
}

function isProcessRunning(processName) {
  if (isWindows) {
    const taskListRun = runCommand(['tasklist', '/FI', `"IMAGENAME eq ${processName}.exe"`, '/NH'], 'pipe');
    return taskListRun.stdout?.toLowerCase().includes(`${processName}.exe`) ?? false;
  }
  return runCommand(['pgrep', '-x', processName], 'ignore').status === 0;
}

function readJsonFile(filePath) {
  const fileText = readFileSync(filePath, 'utf8');
  return JSON.parse(fileText.charCodeAt(0) === 0xfeff ? fileText.slice(1) : fileText);
}

async function askYesNo(questionText, answerOptionName, isYesDefault = true) {
  const answerOptionValue = commandOptions[answerOptionName];
  if (answerOptionValue !== undefined) {
    console.log(`${questionText} ${answerOptionValue} (--${answerOptionName})`);
    return answerOptionValue === 'yes';
  }
  if (!process.stdin.isTTY) {
    console.log(`${questionText} ${isYesDefault ? 'yes' : 'no'} (no terminal)`);
    return isYesDefault;
  }
  const questionInterface = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answerText = (await questionInterface.question(`${questionText} ${isYesDefault ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
    return answerText === '' ? isYesDefault : ['y', 'yes'].includes(answerText);
  } catch {
    console.log('');
    return false;
  } finally {
    questionInterface.close();
  }
}

function listSettingChanges(currentSettings, templateSettings, settingKeyPrefix = '') {
  return Object.entries(templateSettings).flatMap(([settingKey, templateValue]) => {
    const keyPath = `${settingKeyPrefix}${settingKey}`;
    const currentValue = currentSettings[settingKey];
    if (isPlainObject(templateValue) && (currentValue === undefined || isPlainObject(currentValue))) {
      return listSettingChanges(currentValue ?? {}, templateValue, `${keyPath}.`);
    }
    if (isDeepStrictEqual(currentValue, templateValue)) return [];
    return [{ keyPath, value: templateValue, isMissing: currentValue === undefined }];
  });
}

function readSettingsObject(settingsPath) {
  const settings = existsSync(settingsPath) ? readJsonFile(settingsPath) : {};
  if (!isPlainObject(settings)) throw new Error('Expected a JSON object.');
  return settings;
}

function writeJsonSettings(settingsPath, settings) {
  mkdirSync(dirname(settingsPath), { recursive: true });
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
}

function readJsonSettings(settingsPath, templateSettings) {
  const settings = readSettingsObject(settingsPath);
  return {
    settings,
    write({ overwrite }) {
      const mergedSettings = overwrite ? mergeSettings(settings, templateSettings) : mergeSettings(templateSettings, settings);
      writeJsonSettings(settingsPath, mergedSettings);
    },
  };
}

async function applySettingsTemplate({ name, files, appCommand, ownerProcessName, ownerAppName, confirmQuestion }) {
  if (appCommand && !isAppPresent(appCommand, `${name} settings`)) return;
  const plans = [];
  const answerOptionName = `${name}-settings`;
  try {
    for (const { templateName, settingsPath, readSettings = readJsonSettings } of files) {
      const { platformSettings = {}, ...sharedSettings } = readJsonFile(join(repoKitPath, name, templateName));
      const templateSettings = mergeSettings(sharedSettings, platformSettings[process.platform] ?? {});
      const { settings, write } = await readSettings(settingsPath, templateSettings);
      const changes = listSettingChanges(settings, templateSettings);
      if (changes.length === 0) printStatus('ok', settingsPath);
      else plans.push({ settingsPath, changes, write });
    }
    if (!plans.length) return;
    if (ownerProcessName && isProcessRunning(ownerProcessName)) {
      setupNotes.push(`Close ${ownerAppName} and rerun this script to update its settings.`);
      return;
    }
    const replacements = plans.flatMap(({ settingsPath, changes }) => {
      const changedKeys = changes.filter(({ isMissing }) => !isMissing).map(({ keyPath }) => keyPath);
      return changedKeys.length ? [`${settingsPath} (${changedKeys.join(', ')})`] : [];
    });
    const question = confirmQuestion
      ? `${confirmQuestion}${replacements.length ? ` This will change ${replacements.join(', ')}.` : ''}`
      : `Replace existing settings in ${replacements.join(', ')} with the template values?`;
    const overwrite = (!confirmQuestion && !replacements.length) || (await askYesNo(question, answerOptionName));
    for (const { settingsPath, changes, write } of plans) {
      const approvedChanges = changes.filter(({ isMissing }) => overwrite || (!confirmQuestion && isMissing));
      if (!approvedChanges.length) {
        printStatus(confirmQuestion ? 'skip' : 'keep', settingsPath);
        continue;
      }
      await write({ changes: approvedChanges, overwrite });
      printStatus('update', settingsPath);
    }
  } catch (settingsError) {
    reportInstallFailure(`${name} settings: ${settingsError instanceof SyntaxError ? 'Invalid JSON. Check the settings files.' : settingsError.message}`);
  }
}

function formatHelpText() {
  const helpRows = [
    ['--settings-only', 'Apply settings templates without installing tools, plugins or Git hooks.'],
    ['--plugins-only [app]', `Set up only plugins for all apps or one of ${pluginAppCommands.join(', ')}.`],
    ...answerOptions.map(({ answerOptionName, answerOptionHelp }) => [`--${answerOptionName} ${answerOptionValues.join('|')}`, answerOptionHelp]),
    ['-h, --help', 'Show this help.'],
  ];
  const helpColumnWidth = Math.max(...helpRows.map(([helpOptionText]) => helpOptionText.length));
  return [
    'Usage: node setup.mjs [options]',
    '',
    'Set up this machine. You can safely rerun the script. It links kit/, applies settings templates,',
    'installs missing tools and plugins, updates installed plugins and syncs agent-reach channels',
    'with the list in this script. It prints any remaining manual steps at the end.',
    'If the codex command is missing, the script links the copy in the ChatGPT app to ~/.local/bin.',
    'The script installs plugins for each available command (claude, codex, agy and opencode).',
    'Without claude, it also skips the Claude settings template and LSP tools.',
    '',
    'The script asks before installing or removing software or overwriting existing settings.',
    'Without a terminal, it uses the default answer of "yes" except for --repo-hooks, which defaults to "no".',
    'It syncs agent-reach channels without asking.',
    'Use these options to answer prompts in advance.',
    '',
    ...helpRows.map(([helpOptionText, helpDescription]) => `  ${helpOptionText.padEnd(helpColumnWidth)}  ${helpDescription}`),
  ].join('\n');
}

function readCommandOptions() {
  try {
    const { values: parsedOptions, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        'settings-only': { type: 'boolean' },
        'plugins-only': { type: 'boolean' },
        ...Object.fromEntries(answerOptions.map(({ answerOptionName }) => [answerOptionName, { type: 'string' }])),
      },
    });
    if (parsedOptions['plugins-only'] && parsedOptions['settings-only']) throw new Error('Choose either --plugins-only or --settings-only.');
    if (positionals.length) {
      if (!parsedOptions['plugins-only'] || positionals.length !== 1 || !pluginAppCommands.includes(positionals[0])) {
        throw new Error(`Only --plugins-only accepts an app. Choose one of ${pluginAppCommands.join(', ')}.`);
      }
      parsedOptions.pluginApp = positionals[0];
    }
    const invalidOptionNames = answerOptions
      .map(({ answerOptionName }) => answerOptionName)
      .filter((answerOptionName) => parsedOptions[answerOptionName] !== undefined && !answerOptionValues.includes(parsedOptions[answerOptionName]));
    if (invalidOptionNames.length > 0) {
      throw new Error(`Use ${answerOptionValues.join(' or ')} for ${invalidOptionNames.map((answerOptionName) => `--${answerOptionName}`).join(', ')}.`);
    }
    return parsedOptions;
  } catch (optionError) {
    console.error(`error: ${optionError.message}\n\n${formatHelpText()}`);
    process.exit(1);
  }
}

const commandOptions = readCommandOptions();
if (commandOptions.help) {
  console.log(formatHelpText());
  process.exit(0);
}

if (commandOptions['plugins-only']) {
  await installPlugins(commandOptions.pluginApp);
} else if (!commandOptions['settings-only']) {
  createLink(agentsKitPath, repoKitPath);
  await enableRepoHooks();
  refreshPath();
  for (const { commandName, commandPath } of bundledCommands) {
    if (!hasCommand(commandName) && existsSync(commandPath)) createLink(join(userBinPath, commandName), commandPath);
  }
}
if (!commandOptions['plugins-only']) {
  for (const settingsTemplate of settingsTemplates) await applySettingsTemplate(settingsTemplate);
}
if (commandOptions['settings-only'] || commandOptions['plugins-only']) {
  for (const setupNote of setupNotes) printStatus('manual', setupNote);
  process.exit(linkFailureCount + installFailureCount > 0 ? 1 : 0);
}
const tools = [...baseTools, ...(isAppPresent('claude', 'LSP tools') ? lspServers : []), ...agentTools];
const installableToolCommands = listInstallableToolCommands(tools);
const isToolInstallApproved =
  installableToolCommands.length === 0 || (await askYesNo(`Install missing tools (${installableToolCommands.join(', ')})?`, 'missing-tools'));
for (const tool of tools) installTool(tool, isToolInstallApproved);
for (const tool of tools) noteToolSkills(tool);
if (declinedToolCommands.length > 0) setupNotes.push(`Rerun this script to install the skipped tools (${declinedToolCommands.join(', ')}).`);
linkAgentReachSkill();
syncAgentReachChannels();
await installPlugins();
printManualSteps();

process.exitCode = linkFailureCount + installFailureCount > 0 ? 1 : 0;
