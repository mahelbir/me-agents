#!/usr/bin/env node
// Agents: to use this script, run `node kur.mjs --help` instead of reading this file.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const isWindows = process.platform === 'win32';
const homePath = homedir();
const repoPath = dirname(fileURLToPath(import.meta.url));
const repoKitPath = join(repoPath, 'kit');
const settingsTemplates = [
  {
    templatePath: join(repoKitPath, 'claude', 'settings.json'),
    settingsPath: join(homePath, '.claude', 'settings.json'),
    answerOptionName: 'claude-settings',
    appCommand: 'claude',
  },
  {
    templatePath: join(repoKitPath, 'cc-switch', 'settings.json'),
    settingsPath: join(homePath, '.cc-switch', 'settings.json'),
    answerOptionName: 'cc-switch-settings',
    ownerProcessName: 'cc-switch',
    ownerAppName: 'CC Switch',
    confirmQuestion: 'CC Switch ayarları kit/cc-switch/settings.json şablonundan uygulansın mı?',
  },
];
const agentsKitPath = join(homePath, '.agents', 'kit');
const ccSwitchSkillsPath = join(homePath, '.cc-switch', 'skills');
const agySkillsPath = join(homePath, '.gemini', 'config', 'skills');
const agyPluginsPath = join(homePath, '.gemini', 'config', 'plugins');
const t3AgyProfilesPath = join(homePath, '.t3', 'userdata', 'providers', 'antigravity');
const opencodePluginsPath = join(homePath, '.config', 'opencode', 'plugins');
const codexConfigPath = join(process.env.CODEX_HOME ?? join(homePath, '.codex'), 'config.toml');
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
  winget: "winget (Microsoft Store'daki Uygulama Yükleyicisi)",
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
    failureHint: 'Python 3.10 veya üstü gerekir, onu elle kur',
    setupCommands: [['agent-reach', 'setup']],
    setupEnv: agentReachEnv,
  },
  {
    toolCommand: 'firecrawl-local',
    installCommands: { any: ['cargo', 'install', 'firecrawl-local'] },
    prerequisiteNames: { darwin: ['xcodeTools'] },
    failureHint: "C derleyicisi gerekir, Windows'ta Microsoft C++ Build Tools",
  },
  {
    toolCommand: 'opencli',
    installCommands: { any: buildNpmCommand('@jackwener/opencli', true) },
    setupCheck: {
      checkCommand: ['opencli', 'doctor'],
      isSetupDone: (doctorOutput) => JSON.parse(doctorOutput).data?.extensionConnected === true,
    },
    setupNote:
      "Chrome eklentisi bağlı değil, https://chromewebstore.google.com/detail/opencli/ildkmabpimmkaediidaifkhjpohdnifk adresinden kur ya da kuruluysa Chrome'u aç",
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
    failureHint: "Go sürümü gopls için eskiyse Go'yu elle güncelle",
  },
  {
    pluginId: 'jdtls-lsp@claude-plugins-official',
    toolCommand: 'jdtls',
    installCommands: { win32: ['scoop', 'install', 'jdtls'] },
    prerequisiteNames: { win32: ['java', 'python'] },
    manualCommands: { darwin: "brew install jdtls, OpenJDK'yı da kurar" },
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
const repoHooksFilePathParts = ['hooks', 'hooks.json'];
const isRepoMod = (pluginName) => 'modules' in JSON.parse(readFileSync(join(repoPluginsPath, pluginName, ...repoHooksFilePathParts), 'utf8'));
const repoHooksFilePluginNames = listDirectoryNames(repoPluginsPath, ...repoHooksFilePathParts);
const repoModNames = repoHooksFilePluginNames.filter(isRepoMod);
const repoHookPluginNames = repoHooksFilePluginNames.filter((pluginName) => !isRepoMod(pluginName));
const listRepoModNames = (...markerPathParts) => repoModNames.filter((modName) => existsSync(join(repoPluginsPath, modName, ...markerPathParts)));
const repoCodexModNames = listRepoModNames('.codex-plugin', 'plugin.json');
const repoAgyModNames = listRepoModNames('.antigravity-plugin', 'plugin.json');
const repoOpencodeModNames = listRepoModNames('package.json');
const claudeCatalog = {
  marketplaces: [
    repoMarketplace,
    { marketplaceName: 'claude-code-warp', marketplaceSource: 'warpdotdev/claude-code-warp' },
    { marketplaceName: 'typescript-native-lsp', marketplaceSource: 'rubberduck-studio/typescript-native-lsp@v2.2.0' },
  ],
  pluginIds: [
    ...new Set(lspServers.map(({ pluginId }) => pluginId)),
    ...[...repoModNames, ...repoHookPluginNames].map(buildRepoPluginId),
    'mattpocock-skills@claude-plugins-official',
    'warp@claude-code-warp',
  ],
  retiredPluginIds: ['typescript-lsp@claude-plugins-official'],
};
const codexHookPluginIds = [...repoHookPluginNames, ...repoCodexModNames].map(buildRepoPluginId);
const codexCatalog = {
  marketplaces: [repoMarketplace, { marketplaceName: 'mattpocock', marketplaceSource: 'mattpocock/skills' }],
  pluginIds: [...codexHookPluginIds, 'mattpocock-skills@mattpocock'],
  retiredPluginIds: [],
};
const agyCatalog = {
  plugins: [
    ...[...repoHookPluginNames, ...repoAgyModNames].map(buildRepoAgyPlugin),
    { pluginId: 'mattpocock-skills', pluginSource: 'https://github.com/mattpocock/skills' },
  ],
  retiredPluginIds: [],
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
    updatablePluginIds: [],
    listAppPlugins: listOpencodePlugins,
    listMissingPluginIds: listMissingOpencodePluginIds,
    installAppPlugins: installOpencodePlugins,
  },
];
const pluginUpdateStdio = ['inherit', 'pipe', 'inherit'];

const windowsPathScript =
  "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')";
const desktopApps = [
  { appName: 'CC Switch', appUrl: 'https://github.com/farion1231/cc-switch/releases' },
  { appName: 'Warp', appUrl: 'https://www.warp.dev' },
  { appName: 'CodexBar', appUrl: 'https://github.com/steipete/CodexBar/releases', platforms: ['darwin'] },
];
const answerOptions = [
  { answerOptionName: 'cc-switch-settings', answerOptionHelp: 'CC Switch ayarlarını kit/cc-switch/settings.json şablonundan uygular' },
  {
    answerOptionName: 'claude-settings',
    answerOptionHelp: '~/.claude/settings.json içinde şablondan farklı ayarları şablonla değiştirir, no derse yalnızca eksikleri ekler',
  },
  { answerOptionName: 'installed-plugins', answerOptionHelp: 'kurulu pluginleri günceller' },
  { answerOptionName: 'missing-plugins', answerOptionHelp: 'eksik pluginleri kurar' },
  { answerOptionName: 'missing-tools', answerOptionHelp: 'eksik araçları kurar' },
  { answerOptionName: 'repo-hooks', answerOptionHelp: "macOS'ta bu reponun git hook'larını açar, varsayılan yanıtı no" },
  { answerOptionName: 'retired-plugins', answerOptionHelp: "artık kullanılmayan pluginleri ve Codex'te başka marketplace'ten gelmiş kopyaları kaldırır" },
];
const answerOptionValues = ['yes', 'no'];

const statusLabels = {
  check: 'denetleniyor',
  error: 'hata',
  install: 'kuruluyor',
  keep: 'korundu',
  link: 'bağlandı',
  manual: 'elle',
  ok: 'tamam',
  relink: 'yenilendi',
  remove: 'kaldırılıyor',
  setup: 'ayarlanıyor',
  skip: 'atlandı',
  update: 'güncellendi',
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
    reportLinkFailure(`${linkPath} bağlantı değil, onu başka yere taşıyıp bu scripti yeniden çalıştır`);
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

function runCommand(commandParts, stdio = 'inherit', commandEnv = {}) {
  const [command, ...args] = commandParts;
  return spawnSync(command, args, { stdio, env: { ...process.env, ...commandEnv }, shell: isWindows, encoding: 'utf8' });
}

function hasCommand(command) {
  return runCommand([isWindows ? 'where' : 'which', command], 'ignore').status === 0;
}

function isAppPresent(appCommand, skippedLabel) {
  if (hasCommand(appCommand)) return true;
  printStatus('skip', `${skippedLabel}, ${appCommand} komutu yok`);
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
  const repoHooksLabel = `git hook'ları ${repoHooksPath}`;
  const gitConfigCommand = ['git', '-C', repoPath, 'config'];
  const currentHooksPath = runCommand([...gitConfigCommand, '--get', 'core.hooksPath'], 'pipe').stdout?.trim();
  if (currentHooksPath === repoHooksPath) {
    printStatus('ok', repoHooksLabel);
    return;
  }
  if (currentHooksPath) {
    setupNotes.push(`${repoHooksLabel}: git şu an ${currentHooksPath} klasörünü kullanıyor, değiştirmek için repoda git config core.hooksPath ${repoHooksPath} çalıştır`);
    return;
  }
  if (!(await askYesNo("Bu repodaki her commit'e CC Switch skill listesini ekleyen git hook'u açılsın mı?", 'repo-hooks', false))) {
    printStatus('skip', repoHooksLabel);
    return;
  }
  printStatus('setup', repoHooksLabel);
  if (runCommand([...gitConfigCommand, 'core.hooksPath', repoHooksPath]).status !== 0) reportInstallFailure(`${repoHooksLabel} açılamadı`);
}

function listDesktopAppSteps() {
  return desktopApps
    .filter(({ platforms }) => !platforms || platforms.includes(process.platform))
    .filter(({ appName }) => process.platform !== 'darwin' || !existsSync(join('/Applications', `${appName}.app`)))
    .map(({ appName, appUrl }) => `${appName}: ${process.platform === 'darwin' ? 'uygulamayı' : 'uygulama yoksa'} ${appUrl} adresinden kur`);
}

function printManualSteps() {
  const formatManualStep = (stepSubject, manualCommand) => (manualCommand ? `${stepSubject} kur (${manualCommand})` : `${stepSubject} kur`);
  const installerSteps = [...blockedToolsByInstaller].map(([installerLabel, toolCommands]) => {
    const installerStep = formatManualStep(installerLabel, manualCommandsByTool.get(installerLabel));
    manualCommandsByTool.delete(installerLabel);
    return `${installerStep}, sonra ${toolCommands.join(', ')} için bu scripti yeniden çalıştır`;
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
  setupNotes.push(`${toolCommand}: skill'i araçla gelmiyor, CC Switch'in Skills sayfasında ${skillRepo} reposundan ${missingSkillNames.join(', ')} kur`);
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
    reportInstallFailure(`${toolCommand}: ${installCommand.join(' ')} başarısız oldu${failureHint ? ` (${failureHint})` : ''}`);
    return;
  }
  refreshPath();
  if (!hasCommand(toolCommand)) {
    reportInstallFailure(`${toolCommand} kuruldu ama PATH'te yok, yeni bir terminal açıp bu scripti yeniden çalıştır`);
    return;
  }
  for (const setupCommand of setupCommands) {
    printStatus('setup', `${toolCommand}: ${setupCommand.join(' ')}`);
    if (runCommand(setupCommand, 'inherit', setupEnv).status !== 0) reportInstallFailure(`${toolCommand}: ${setupCommand.join(' ')} başarısız oldu`);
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
      reportInstallFailure(`agent-reach skill'i CC Switch'e bağlanamadı${formatAgentReachError(linkReply)}`);
      return;
    }
    printStatus('link', ccSwitchSkillPath);
  }
  if (hasCommand('agy') && !existsSync(join(agySkillsPath, 'agent-reach'))) {
    setupNotes.push("agent-reach: skill'i Antigravity'de yok, CC Switch'in Skills sayfasında içe aktarıp Antigravity'yi aç");
  }
}

function syncAgentReachChannels() {
  if (!hasCommand('agent-reach')) return;
  const doctorReply = runAgentReach(['doctor']);
  const channelReports = doctorReply.result?.channels;
  if (!Array.isArray(channelReports)) {
    reportInstallFailure(`agent-reach kanalları okunamadı${formatAgentReachError(doctorReply)}`);
    return;
  }
  const addedChannelNames = new Set(channelReports.filter(({ status }) => status !== 'not_added').map(({ channel }) => channel));
  const listedChannelNames = new Set(agentReachChannels.map(({ channelName }) => channelName));
  for (const channelName of [...addedChannelNames].filter((addedChannelName) => !listedChannelNames.has(addedChannelName))) {
    printStatus('remove', `agent-reach ${channelName}`);
    const removeReply = runAgentReach(['remove', channelName]);
    if (!removeReply.ok) reportInstallFailure(`agent-reach ${channelName} kaldırılamadı${formatAgentReachError(removeReply)}`);
  }
  for (const { channelName, isLoginNeeded } of agentReachChannels) {
    if (addedChannelNames.has(channelName)) {
      printStatus('ok', `agent-reach ${channelName}`);
      continue;
    }
    printStatus('install', `agent-reach ${channelName}`);
    const addReply = runAgentReach(['add', channelName]);
    if (!addReply.ok) {
      reportInstallFailure(`agent-reach ${channelName} eklenemedi${formatAgentReachError(addReply)}`);
      continue;
    }
    if (isLoginNeeded && !runAgentReach(['login', channelName, '--import-existing']).ok) {
      setupNotes.push(`agent-reach ${channelName}: agent-reach login ${channelName} çalıştır, açılan pencerede siteye giriş yap`);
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
  return pluginId.split('@')[0];
}

function readPluginMarketplaceName(pluginId) {
  return pluginId.split('@')[1];
}

function addMarketplaces(clientCommand, marketplaces) {
  const addedMarketplaces = listMarketplaces(clientCommand);
  if (!addedMarketplaces) {
    reportInstallFailure(`${clientCommand} marketplace listesi okunamadı`);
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
    if (runCommand([clientCommand, 'plugin', 'marketplace', 'add', marketplaceSource]).status !== 0) reportInstallFailure(`${marketplaceLabel} eklenemedi`);
  }
}

function refreshMarketplaces(clientCommand, refreshVerb, marketplaceNames) {
  for (const marketplaceName of new Set(marketplaceNames)) {
    const marketplaceLabel = `${clientCommand} marketplace ${marketplaceName}`;
    printStatus('check', marketplaceLabel);
    const refreshRun = runCommand([clientCommand, 'plugin', 'marketplace', refreshVerb, marketplaceName, '--json'], pluginUpdateStdio);
    if (refreshRun.status !== 0) reportInstallFailure(`${marketplaceLabel} güncellenemedi`);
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
  reportInstallFailure(`${pluginLabel} kurulamadı`);
  return false;
}

function removePlugin(pluginLabel, removeCommand) {
  printStatus('remove', pluginLabel);
  if (runCommand(removeCommand).status === 0) return true;
  reportInstallFailure(`${pluginLabel} kaldırılamadı`);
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
    if (await askYesNo(`${appCommand} ${pluginId} artık kullanılmıyor, kaldırılsın mı?`, 'retired-plugins')) removeAppPlugin(pluginId);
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
  reportInstallFailure(`${pluginLabel} güncellenemedi`);
  return false;
}

function updateClaudePlugins(pluginIds) {
  refreshMarketplaces('claude', 'update', pluginIds.map(readPluginMarketplaceName));
  const updatedPluginIds = pluginIds.filter(updateClaudePlugin);
  if (updatedPluginIds.length > 0) setupNotes.push('claude: güncellenen pluginler yüklensin diye açık sohbetleri yeniden başlat');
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
  setupNotes.push(`codex ${pluginId}: ChatGPT uygulamasında Settings > Hooks sayfasını aç, bu pluginin hook'unu onayla`);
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
  const sourceManifestPath = join(codexPlugin.source.path, '.claude-plugin', 'plugin.json');
  if (!existsSync(sourceManifestPath)) {
    reportInstallFailure(`${pluginLabel} güncellenemedi, ${sourceManifestPath} yok`);
    return false;
  }
  const { version: sourceVersion } = readJsonFile(sourceManifestPath);
  if (sourceVersion === installedVersion) return reportPluginUpdate(pluginLabel, installedVersion, sourceVersion);
  if (codexPlugin.enabled === false) {
    printStatus('keep', `${pluginLabel} ${installedVersion}, kapalı olduğu için güncellenmedi`);
    return false;
  }
  const addReply = readPluginCommandReply('codex', ['add', pluginId], pluginUpdateStdio);
  if (addReply) return reportPluginUpdate(pluginLabel, installedVersion, addReply.version);
  reportInstallFailure(`${pluginLabel} güncellenemedi`);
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
    if (copyPluginIds.length > 0 && !(await askYesNo(`codex ${copyPluginsText} kaldırılıp yerine ${pluginId} kurulsun mu?`, 'retired-plugins'))) {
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
  const installedPluginNames = [...repoHookPluginNames, ...repoAgyModNames].filter((pluginName) => existsSync(join(agyPluginsPath, pluginName)));
  for (const profileName of listDirectoryNames(t3AgyProfilesPath, 'config')) {
    for (const pluginName of installedPluginNames) {
      createLink(join(t3AgyProfilesPath, profileName, 'config', 'plugins', pluginName), join(agyPluginsPath, pluginName));
    }
  }
}

function listOpencodePlugins() {
  return repoOpencodeModNames.filter((modName) => readLinkStat(join(opencodePluginsPath, modName)));
}

function listMissingOpencodePluginIds(opencodePluginNames) {
  return repoOpencodeModNames.filter((modName) => !opencodePluginNames.includes(modName));
}

async function installOpencodePlugins(opencodePluginNames, isInstallApproved) {
  const missingPluginIds = listMissingOpencodePluginIds(opencodePluginNames);
  for (const modName of repoOpencodeModNames) {
    const isInstalled = !missingPluginIds.includes(modName);
    if (!isInstalled && !isInstallApproved) continue;
    createLink(join(opencodePluginsPath, modName), join(repoPluginsPath, modName));
    if (!isInstalled) setupNotes.push(`opencode ${modName}: OpenCode uygulamasını yeniden başlat, bu plugini sorduğunda Enable'a bas`);
  }
}

function readPluginPlan({ appCommand, updatablePluginIds, listAppPlugins, listMissingPluginIds, installAppPlugins }) {
  if (!isAppPresent(appCommand, `${appCommand} pluginleri`)) return null;
  const appPlugins = listAppPlugins();
  if (!appPlugins) {
    reportInstallFailure(`${appCommand} plugin listesi okunamadı`);
    return null;
  }
  const missingPluginIds = listMissingPluginIds(appPlugins);
  const isUpdatable = updatablePluginIds.some((pluginId) => !missingPluginIds.includes(pluginId));
  return { appCommand, appPlugins, installAppPlugins, missingPluginIds, isUpdatable };
}

async function installPlugins() {
  const pluginPlans = pluginApps.map(readPluginPlan).filter(Boolean);
  const missingPluginsText = pluginPlans
    .filter(({ missingPluginIds }) => missingPluginIds.length > 0)
    .map(({ appCommand, missingPluginIds }) => `${appCommand} için ${missingPluginIds.map(readPluginName).join(', ')}`)
    .join('; ');
  const isInstallApproved = missingPluginsText === '' || (await askYesNo(`Eksik pluginler: ${missingPluginsText}. Kurulsun mu?`, 'missing-plugins'));
  if (!isInstallApproved) setupNotes.push(`Eksik pluginler kurulmadı (${missingPluginsText}), kurmak için bu scripti yeniden çalıştır`);
  const updatableAppsText = pluginPlans
    .filter(({ isUpdatable }) => isUpdatable)
    .map(({ appCommand }) => appCommand)
    .join(', ');
  const isUpdateApproved = updatableAppsText !== '' && (await askYesNo(`Kurulu pluginler güncellensin mi (${updatableAppsText})?`, 'installed-plugins'));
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
    console.log(`${questionText} ${isYesDefault ? 'yes' : 'no'} (terminal yok)`);
    return isYesDefault;
  }
  const questionInterface = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answerText = (await questionInterface.question(`${questionText} ${isYesDefault ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
    return answerText === '' ? isYesDefault : ['y', 'yes', 'e', 'evet'].includes(answerText);
  } catch {
    console.log('');
    return false;
  } finally {
    questionInterface.close();
  }
}

function listChangedSettingKeys(currentSettings, templateSettings, settingKeyPrefix = '') {
  return Object.entries(templateSettings).flatMap(([settingKey, templateValue]) => {
    const settingKeyPath = `${settingKeyPrefix}${settingKey}`;
    const currentValue = currentSettings[settingKey];
    if (isPlainObject(templateValue) && isPlainObject(currentValue)) return listChangedSettingKeys(currentValue, templateValue, `${settingKeyPath}.`);
    return currentValue !== undefined && !isDeepStrictEqual(currentValue, templateValue) ? [settingKeyPath] : [];
  });
}

async function applySettingsTemplate({ templatePath, settingsPath, answerOptionName, appCommand, ownerProcessName, ownerAppName, confirmQuestion }) {
  if (appCommand && !isAppPresent(appCommand, settingsPath)) return;
  try {
    const { platformSettings = {}, ...sharedSettings } = readJsonFile(templatePath);
    const templateSettings = mergeSettings(sharedSettings, platformSettings[process.platform] ?? {});
    const currentSettings = existsSync(settingsPath) ? readJsonFile(settingsPath) : {};
    const mergedSettings = mergeSettings(currentSettings, templateSettings);
    if (isDeepStrictEqual(mergedSettings, currentSettings)) {
      printStatus('ok', settingsPath);
      return;
    }
    if (ownerProcessName && isProcessRunning(ownerProcessName)) {
      setupNotes.push(`${ownerAppName}: ${settingsPath} güncellenmedi, uygulamayı kapatıp bu scripti yeniden çalıştır`);
      return;
    }
    const changedSettingKeys = listChangedSettingKeys(currentSettings, templateSettings);
    const changedSettingsText = changedSettingKeys.length > 0 ? ` Değişecek ayarlar: ${changedSettingKeys.join(', ')}.` : '';
    let settingsToWrite = mergedSettings;
    if (confirmQuestion) {
      if (!(await askYesNo(`${confirmQuestion}${changedSettingsText}`, answerOptionName))) {
        printStatus('skip', settingsPath);
        return;
      }
    } else if (
      changedSettingKeys.length > 0 &&
      !(await askYesNo(`${settingsPath} içinde ${changedSettingKeys.join(', ')} ayarları şablondaki değerlerle değiştirilsin mi?`, answerOptionName))
    ) {
      settingsToWrite = mergeSettings(mergedSettings, currentSettings);
      if (isDeepStrictEqual(settingsToWrite, currentSettings)) {
        printStatus('keep', settingsPath);
        return;
      }
    }
    mkdirSync(dirname(settingsPath), { recursive: true });
    writeFileSync(settingsPath, `${JSON.stringify(settingsToWrite, null, 2)}\n`);
    printStatus('update', settingsPath);
  } catch (settingsError) {
    reportInstallFailure(`${settingsPath}: ${settingsError.message}`);
  }
}

function formatHelpText() {
  const helpRows = [
    ...answerOptions.map(({ answerOptionName, answerOptionHelp }) => [`--${answerOptionName} ${answerOptionValues.join('|')}`, answerOptionHelp]),
    ['-h, --help', 'bu yardımı gösterir'],
  ];
  const helpColumnWidth = Math.max(...helpRows.map(([helpOptionText]) => helpOptionText.length));
  return [
    'Kullanım: node kur.mjs [seçenekler]',
    '',
    'Makineyi kurar, defalarca çalıştırmak güvenlidir. kit/ klasörünü bağlar, ayar şablonlarını uygular,',
    'eksik araçları ve pluginleri kurar, kurulu pluginleri günceller, agent-reach kanallarını listesiyle eşitler,',
    'elle yapılacak adımları en sonda yazar.',
    'codex komutu yoksa ChatGPT uygulamasının içindekini ~/.local/bin klasörüne bağlar.',
    'claude, codex ve agy komutlarından hangisi varsa onun kendi plugin listesini kurar, olmayanı atlar.',
    'claude yoksa Claude ayar şablonunu ve LSP araçlarını da atlar.',
    '',
    'Bir şey kurmadan, kaldırmadan ya da var olan bir değeri değiştirmeden önce Y/n diye sorar. Terminal yoksa',
    "(örneğin onu bir ajan çalıştırıyorsa) soramaz ve yes sayar. Yalnızca repo-hooks sorusunun varsayılanı no'dur.",
    'agent-reach kanallarını eşitlerken sormaz.',
    'Bir soruyu önceden yanıtlamak için seçeneğini ver:',
    '',
    ...helpRows.map(([helpOptionText, helpDescription]) => `  ${helpOptionText.padEnd(helpColumnWidth)}  ${helpDescription}`),
  ].join('\n');
}

function readCommandOptions() {
  try {
    const { values: parsedOptions } = parseArgs({
      options: {
        help: { type: 'boolean', short: 'h' },
        ...Object.fromEntries(answerOptions.map(({ answerOptionName }) => [answerOptionName, { type: 'string' }])),
      },
    });
    const invalidOptionNames = answerOptions
      .map(({ answerOptionName }) => answerOptionName)
      .filter((answerOptionName) => parsedOptions[answerOptionName] !== undefined && !answerOptionValues.includes(parsedOptions[answerOptionName]));
    if (invalidOptionNames.length > 0) {
      throw new Error(`${invalidOptionNames.map((answerOptionName) => `--${answerOptionName}`).join(', ')} yalnızca ${answerOptionValues.join(' ya da ')} alır`);
    }
    return parsedOptions;
  } catch (optionError) {
    console.error(`hata: ${optionError.message}\n\n${formatHelpText()}`);
    process.exit(1);
  }
}

const commandOptions = readCommandOptions();
if (commandOptions.help) {
  console.log(formatHelpText());
  process.exit(0);
}

createLink(agentsKitPath, repoKitPath);
await enableRepoHooks();

refreshPath();
for (const { commandName, commandPath } of bundledCommands) {
  if (!hasCommand(commandName) && existsSync(commandPath)) createLink(join(userBinPath, commandName), commandPath);
}
for (const settingsTemplate of settingsTemplates) await applySettingsTemplate(settingsTemplate);
const tools = [...baseTools, ...(isAppPresent('claude', 'LSP araçları') ? lspServers : []), ...agentTools];
const installableToolCommands = listInstallableToolCommands(tools);
const isToolInstallApproved =
  installableToolCommands.length === 0 || (await askYesNo(`${installableToolCommands.join(', ')} eksik, kurulsun mu?`, 'missing-tools'));
for (const tool of tools) installTool(tool, isToolInstallApproved);
for (const tool of tools) noteToolSkills(tool);
if (declinedToolCommands.length > 0) setupNotes.push(`${declinedToolCommands.join(', ')} kurulmadı, kurmak için bu scripti yeniden çalıştır`);
linkAgentReachSkill();
syncAgentReachChannels();
await installPlugins();
printManualSteps();

process.exitCode = linkFailureCount + installFailureCount > 0 ? 1 : 0;
