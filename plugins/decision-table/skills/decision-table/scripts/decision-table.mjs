#!/usr/bin/env node
import { execFile, spawn, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const tableAssetDir = fileURLToPath(new URL('../assets/', import.meta.url));
const tableAssetNames = ['index.html', 'index.css', 'index.js'];
const tablePollSeconds = 2;
const tableMaxAgeDays = 7;
const tableUsageText = 'usage: decision-table.mjs ask <table.json> [minutes] | wait <table-dir> [minutes] | open <table-dir>';
const linuxBrowserCommands = ['wslview', 'sensible-browser', 'x-www-browser', 'xdg-open'];
const windowsBrowserKey = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https';
const macBrowserScript = 'ObjC.import("AppKit"); const browserUrl = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString("https://example.com")); browserUrl.isNil() ? "" : browserUrl.path.js';
const powerShellClipboardScript = [
  "$ErrorActionPreference = 'Stop'",
  '$clipboardEncoding = [Text.UTF8Encoding]::new($false)',
  'while ($true) {',
  '  try { $clipboardText = Get-Clipboard -Raw } catch { $clipboardText = $null }',
  '  [Console]::Out.WriteLine([Convert]::ToBase64String($clipboardEncoding.GetBytes("$clipboardText")))',
  `  Start-Sleep -Seconds ${tablePollSeconds}`,
  '}',
].join('\n');
const execFileAsync = promisify(execFile);

class TableError extends Error {
  constructor(errorText, exitCode) {
    super(errorText);
    this.exitCode = exitCode;
  }
}

export function resolveTableRoot(platform = process.platform, env = process.env) {
  const tableParentDir = platform === 'linux' ? env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache') : os.tmpdir();
  return path.join(tableParentDir, 'decision-table');
}

export function createTableId(tableFilePath, tableTime = new Date()) {
  const tableFileName = path.basename(tableFilePath);
  const extensionIndex = tableFileName.lastIndexOf('.');
  const tableLabel = extensionIndex === -1 ? tableFileName : tableFileName.slice(0, extensionIndex);
  const timeParts = [
    tableTime.getFullYear(),
    tableTime.getMonth() + 1,
    tableTime.getDate(),
    tableTime.getHours(),
    tableTime.getMinutes(),
    tableTime.getSeconds(),
  ].map((timePart) => String(timePart).padStart(2, '0'));
  return [
    (tableLabel || 'table').toLowerCase().replace(/[^a-z0-9-]/g, '-'),
    timeParts.slice(0, 3).join(''),
    timeParts.slice(3).join(''),
    randomInt(32768),
  ].join('-');
}

export function removeOldTables(tableRoot, tableTime = new Date()) {
  const tableCutoffMs = tableTime.getTime() - tableMaxAgeDays * 24 * 60 * 60 * 1000;
  let tableEntries;
  try {
    tableEntries = fs.readdirSync(tableRoot, { withFileTypes: true });
  } catch {
    return;
  }
  for (const tableEntry of tableEntries) {
    if (!tableEntry.isDirectory()) continue;
    const tableEntryPath = path.join(tableRoot, tableEntry.name);
    try {
      if (fs.statSync(tableEntryPath).mtimeMs < tableCutoffMs) fs.rmSync(tableEntryPath, { recursive: true, force: true });
    } catch {}
  }
}

function moveTableFile(sourcePath, targetPath) {
  try {
    fs.renameSync(sourcePath, targetPath);
  } catch (moveError) {
    if (moveError.code !== 'EXDEV') throw moveError;
    fs.copyFileSync(sourcePath, targetPath);
    fs.rmSync(sourcePath);
  }
}

export function prepareTable(tableFilePath, tableRoot, tableTime = new Date()) {
  const tableDir = path.join(tableRoot, createTableId(tableFilePath, tableTime));
  removeOldTables(tableRoot, tableTime);
  fs.mkdirSync(tableDir, { recursive: true });
  for (const assetName of tableAssetNames) fs.copyFileSync(path.join(tableAssetDir, assetName), path.join(tableDir, assetName));
  const tableJsonPath = path.join(tableDir, 'table.json');
  moveTableFile(tableFilePath, tableJsonPath);
  fs.writeFileSync(path.join(tableDir, 'table.js'), [
    `window.decisionTableId = ${JSON.stringify(path.basename(tableDir))};`,
    `window.decisionTable = ${fs.readFileSync(tableJsonPath, 'utf8')};\n`,
  ].join('\n'));
  return tableDir;
}

function formatTablePath(tablePath) {
  return process.platform === 'win32' ? tablePath.replaceAll('\\', '/') : tablePath;
}

async function launchBrowser(browserCommand, pagePath) {
  const browserProcess = spawn(browserCommand, [pagePath], { detached: true, stdio: 'ignore' });
  const isBrowserLaunched = await Promise.race([
    new Promise((resolve) => {
      browserProcess.once('error', () => resolve(false));
      browserProcess.once('exit', (exitCode) => resolve(exitCode === 0));
    }),
    sleep(1000, true, { ref: false }),
  ]);
  browserProcess.unref();
  return isBrowserLaunched;
}

function openMacPage(pagePath) {
  const browserApp = spawnSync('osascript', ['-l', 'JavaScript', '-e', macBrowserScript], { encoding: 'utf8' }).stdout?.trim();
  return Boolean(browserApp) && spawnSync('open', ['-a', browserApp, pagePath], { stdio: 'ignore' }).status === 0;
}

function readRegistryText(registryKey, registryArgs) {
  const registryQuery = spawnSync('reg.exe', ['query', registryKey, ...registryArgs], { encoding: 'utf8', windowsHide: true });
  return registryQuery.stdout?.match(/REG_(?:EXPAND_)?SZ[ \t]+(.*\S)/)?.[1] ?? null;
}

export function readBrowserCommandPath(browserCommand, env = process.env) {
  const browserPathMatch = browserCommand.match(/^\s*"([^"]+)"/) ?? browserCommand.match(/^\s*(.+?\.exe)(?=\s|$)/i);
  if (!browserPathMatch) return null;
  return browserPathMatch[1]
    .replace(/%([^%]+)%/g, (envMatch, envName) => env[envName] ?? envMatch)
    .replace(/^.*\\AppData\\Local(?=\\)/i, (localAppDataMatch) => env.LOCALAPPDATA ?? localAppDataMatch);
}

function readWindowsBrowserPath() {
  const browserProgId = readRegistryText(`${windowsBrowserKey}\\UserChoiceLatest\\ProgId`, ['/v', 'ProgId'])
    ?? readRegistryText(`${windowsBrowserKey}\\UserChoice`, ['/v', 'ProgId']);
  if (!browserProgId) return null;
  const browserCommand = readRegistryText(`HKCR\\${browserProgId}\\shell\\open\\command`, ['/ve']) ?? '';
  const browserPath = readBrowserCommandPath(browserCommand);
  return browserPath && fs.existsSync(browserPath) ? browserPath : null;
}

async function openWindowsPage(pagePath) {
  const browserPath = readWindowsBrowserPath();
  return browserPath !== null && launchBrowser(browserPath, pagePath);
}

async function openLinuxPage(pagePath) {
  for (const browserCommand of linuxBrowserCommands) {
    if (await launchBrowser(browserCommand, pagePath)) return true;
  }
  return false;
}

async function openTablePage(tableDir) {
  const pagePath = path.join(tableDir, 'index.html');
  const tablePageOpeners = { darwin: openMacPage, win32: openWindowsPage };
  const isPageOpened = await (tablePageOpeners[process.platform] ?? openLinuxPage)(pagePath);
  if (isPageOpened) return;
  throw new TableError([
    'the default browser did not open.',
    `Open ${formatTablePath(pagePath)} in a built-in browser of yours that the user can see, or ask the user to open it.`,
    'If the page stays empty there, serve its folder on 127.0.0.1 and open that address.',
    `Then run this script in the background with: wait "${formatTablePath(tableDir)}"`,
  ].join('\n'), 1);
}

function hasCommand(commandName, env) {
  return (env.PATH ?? '').split(path.delimiter).some((commandDir) => {
    try {
      fs.accessSync(path.join(commandDir, commandName), fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function readClipboardCommandLine(platform, env) {
  if (platform === 'darwin') return ['pbpaste'];
  if (env.DISPLAY && hasCommand('xclip', env)) return ['xclip', '-selection', 'clipboard', '-o'];
  if (env.DISPLAY && hasCommand('xsel', env)) return ['xsel', '--clipboard', '--output'];
  if (env.WAYLAND_DISPLAY && hasCommand('wl-paste', env)) return ['wl-paste', '--no-newline', '--type', 'text'];
  return null;
}

function startPowerShellClipboard() {
  const clipboardScriptArg = Buffer.from(powerShellClipboardScript, 'utf16le').toString('base64');
  const clipboardProcess = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', clipboardScriptArg], {
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  });
  let clipboardText = '';
  const clipboardReady = new Promise((resolve) => {
    clipboardProcess.on('error', resolve);
    clipboardProcess.on('exit', resolve);
    readline.createInterface({ input: clipboardProcess.stdout }).on('line', (clipboardLine) => {
      clipboardText = Buffer.from(clipboardLine, 'base64').toString('utf8');
      resolve();
    });
  });
  return {
    readClipboard: () => clipboardReady.then(() => clipboardText),
    stopClipboard: () => clipboardProcess.kill(),
  };
}

function startClipboardReader() {
  if (process.platform === 'win32') return startPowerShellClipboard();
  const clipboardCommandLine = readClipboardCommandLine(process.platform, process.env);
  if (!clipboardCommandLine) throw new TableError('no clipboard reader found; ask the user to paste the saved text', 1);
  const [clipboardCommand, ...clipboardArgs] = clipboardCommandLine;
  const clipboardEnv = process.platform === 'darwin' ? { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' } : process.env;
  return {
    readClipboard: () => execFileAsync(clipboardCommand, clipboardArgs, { encoding: 'utf8', env: clipboardEnv, timeout: 5000 }).then(
      ({ stdout }) => stdout,
      () => '',
    ),
    stopClipboard: () => {},
  };
}

function readKnownSavedAt(decisionsPath) {
  try {
    const knownSavedAt = JSON.parse(fs.readFileSync(decisionsPath, 'utf8')).savedAt;
    return typeof knownSavedAt === 'string' ? knownSavedAt : '';
  } catch {
    return '';
  }
}

export function readNewerSave(clipboardText, tableId, knownSavedAt) {
  const saveText = clipboardText.trim();
  if (!saveText.startsWith('{')) return null;
  let decisionSave;
  try {
    decisionSave = JSON.parse(saveText);
  } catch {
    return null;
  }
  if (decisionSave.tableId !== tableId || typeof decisionSave.savedAt !== 'string') return null;
  return decisionSave.savedAt > knownSavedAt ? saveText : null;
}

export async function waitForTableSave(tableDir, timeoutMinutes, readClipboard) {
  const tableId = path.basename(tableDir);
  const decisionsPath = path.join(tableDir, 'decisions.json');
  const knownSavedAt = readKnownSavedAt(decisionsPath);
  const attemptLimit = Math.floor((timeoutMinutes * 60) / tablePollSeconds);
  for (let attemptIndex = 0; attemptIndex <= attemptLimit; attemptIndex += 1) {
    const saveText = readNewerSave(await readClipboard(), tableId, knownSavedAt);
    if (saveText) {
      fs.writeFileSync(decisionsPath, `${saveText}\n`);
      return saveText;
    }
    if (attemptIndex < attemptLimit) await sleep(tablePollSeconds * 1000);
  }
  return null;
}

function readTimeoutMinutes(timeoutArgument) {
  const timeoutText = timeoutArgument || '60';
  if (!/^\d+$/.test(timeoutText)) throw new TableError('minutes must be a whole number', 3);
  return Number(timeoutText);
}

async function watchTable(tableDir, timeoutMinutes) {
  const clipboardReader = startClipboardReader();
  try {
    const saveText = await waitForTableSave(tableDir, timeoutMinutes, clipboardReader.readClipboard);
    if (saveText === null) {
      console.log(`decision-table: no new save within ${timeoutMinutes} minutes`);
      return 2;
    }
    console.log(`decision-table: saved ${formatTablePath(path.join(tableDir, 'decisions.json'))}\n${saveText}`);
    return 0;
  } finally {
    clipboardReader.stopClipboard();
  }
}

async function askTable(tableFilePath, timeoutArgument) {
  if (!fs.statSync(tableFilePath, { throwIfNoEntry: false })?.isFile()) throw new TableError(`no table file at ${tableFilePath}`, 3);
  const timeoutMinutes = readTimeoutMinutes(timeoutArgument);
  const tableDir = prepareTable(tableFilePath, resolveTableRoot());
  await openTablePage(tableDir);
  console.log(`decision-table: opened ${formatTablePath(tableDir)}`);
  return watchTable(tableDir, timeoutMinutes);
}

async function runTableCommand([tableCommand, tableTarget, timeoutArgument]) {
  if (!tableTarget || !['ask', 'wait', 'open'].includes(tableCommand)) throw new TableError(tableUsageText, 3);
  if (tableCommand === 'ask') return askTable(tableTarget, timeoutArgument);
  const tableDir = path.resolve(tableTarget);
  if (!fs.existsSync(path.join(tableDir, 'index.html'))) throw new TableError(`no table page at ${tableTarget}`, 3);
  if (tableCommand === 'wait') return watchTable(tableDir, readTimeoutMinutes(timeoutArgument));
  await openTablePage(tableDir);
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runTableCommand(process.argv.slice(2)).then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (commandError) => {
      console.error(`decision-table: ${commandError.message}`);
      process.exitCode = commandError.exitCode ?? 1;
    },
  );
}
