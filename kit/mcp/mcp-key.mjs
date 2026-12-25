#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { constants, homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';

const scriptCommand = 'node "$HOME/.agents/kit/mcp/mcp-key.mjs"';
const credentialSuffix = '-mcp';
const credentialReadTimeoutMs = 8000;
const credentialFailureExitCode = 4;
const credentialMissingExitCode = 44;
const keyReferencePattern = /\{key:([A-Za-z0-9][A-Za-z0-9._-]*)\}/g;
const keyNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const configPaths = [
  '.mcp.json',
  '.codex/config.toml',
  '.agents/mcp_config.json',
  'opencode.json',
  'opencode.jsonc',
  '.opencode/opencode.json',
  '.opencode/opencode.jsonc',
];
const usageText = [
  'Usage:',
  `  ${scriptCommand} set [name...]`,
  '      store keys, asked without echo; without a name, every key the project needs and this machine lacks',
  `  ${scriptCommand} check`,
  '      list the keys the project\'s MCP files name and whether this machine has them',
  `  ${scriptCommand} delete <name>...`,
  '      remove keys from this machine, for every project that uses them',
  `  ${scriptCommand} headers "<Header>: <text with {key:name}>"...`,
  '      print the headers as JSON, keys included, for the app that connects',
  `  ${scriptCommand} run "<VARIABLE>=<text with {key:name}>"... -- <command> [args...]`,
  '      start a local MCP server with the keys in its environment',
  '',
  'The project is the closest folder with an MCP file, from the current folder up to the repository root.',
  '',
  'A key lives in the OS credential store as "<name>-mcp":',
  'macOS Keychain, Windows Credential Manager, Linux Secret Service (secret-tool).',
  '',
  `Exit codes: 1 a key is missing, 2 wrong usage, ${credentialFailureExitCode} the credential store cannot be read.`,
].join('\n');

const credentialManagerType = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class McpCredential {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Credential {
    public int Flags;
    public int Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize;
    public IntPtr CredentialBlob;
    public int Persist;
    public int AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredReadW(string target, int type, int flags, out IntPtr credential);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWriteW(ref Credential credential, int flags);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDeleteW(string target, int type, int flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr credential);
  const int CredentialNotFound = 1168;
  static System.ComponentModel.Win32Exception LastError() {
    return new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  }
  public static string Read(string target) {
    IntPtr pointer;
    if (!CredReadW(target, 1, 0, out pointer)) {
      System.ComponentModel.Win32Exception error = LastError();
      if (error.NativeErrorCode == CredentialNotFound) return null;
      throw error;
    }
    try {
      Credential credential = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
      return Marshal.PtrToStringUni(credential.CredentialBlob, credential.CredentialBlobSize / 2);
    } finally {
      CredFree(pointer);
    }
  }
  public static void Write(string target, string userName, string secret) {
    byte[] blob = System.Text.Encoding.Unicode.GetBytes(secret);
    Credential credential = new Credential();
    credential.Type = 1;
    credential.TargetName = target;
    credential.UserName = userName;
    credential.Persist = 2;
    credential.CredentialBlobSize = blob.Length;
    credential.CredentialBlob = Marshal.AllocHGlobal(blob.Length);
    try {
      Marshal.Copy(blob, 0, credential.CredentialBlob, blob.Length);
      if (!CredWriteW(ref credential, 0)) throw LastError();
    } finally {
      Marshal.FreeHGlobal(credential.CredentialBlob);
    }
  }
  public static void Delete(string target) {
    if (!CredDeleteW(target, 1, 0)) throw LastError();
  }
}
'@
`;

const credentialManagerReadScript = `${credentialManagerType}
$key = [McpCredential]::Read($env:MCP_CREDENTIAL_NAME)
if ($null -eq $key) { exit ${credentialMissingExitCode} }
[Console]::Out.Write($key)
`;

const credentialManagerStoreScript = `${credentialManagerType}
$key = [Console]::In.ReadToEnd()
[McpCredential]::Write($env:MCP_CREDENTIAL_NAME, $env:USERNAME, $key)
`;

const credentialManagerDeleteScript = `${credentialManagerType}
[McpCredential]::Delete($env:MCP_CREDENTIAL_NAME)
`;

const keyReaders = {
  darwin: readKeyFromKeychain,
  win32: readKeyFromCredentialManager,
  linux: readKeyFromSecretService,
};

const keyStorers = {
  darwin: storeKeyInKeychain,
  win32: storeKeyInCredentialManager,
  linux: storeKeyInSecretService,
};

const keyDeleters = {
  darwin: deleteKeyFromKeychain,
  win32: deleteKeyFromCredentialManager,
  linux: deleteKeyFromSecretService,
};

const commands = {
  set: askAndStoreKeys,
  check: checkKeys,
  delete: deleteKeys,
  headers: printHeaders,
  run: runServer,
  '--help': printUsage,
  '-h': printUsage,
};

function fail(message, exitCode = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(exitCode);
}

function buildCredentialName(keyName) {
  return `${keyName}${credentialSuffix}`;
}

function buildPowerShellArgs(script) {
  const encodedScript = Buffer.from(script, 'utf16le').toString('base64');
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedScript];
}

function buildPowerShellEnv(credentialName) {
  return { ...process.env, MCP_CREDENTIAL_NAME: credentialName };
}

function runCredentialRead(command, args, isKeyMissing, env = process.env) {
  const readResult = spawnSync(command, args, {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: credentialReadTimeoutMs,
    windowsHide: true,
  });
  if (readResult.status === 0) return readResult.stdout.replace(/\r?\n$/, '');
  if (isKeyMissing(readResult)) return '';
  return fail(
    [
      `Cannot read the OS credential store: ${readResult.error?.message ?? (readResult.stderr.trim() || `${command} exited with ${readResult.status}`)}`,
      'Check that it is unlocked, and on Linux that secret-tool is installed.',
    ].join('\n'),
    credentialFailureExitCode,
  );
}

function runCredentialChange(command, args, input = '', env = process.env) {
  const changeResult = spawnSync(command, args, {
    encoding: 'utf8',
    env,
    input,
    stdio: ['pipe', 'ignore', 'pipe'],
    windowsHide: true,
  });
  if (changeResult.error) fail(`${command}: ${changeResult.error.message}`, credentialFailureExitCode);
  return changeResult.stderr.trim();
}

function readKeyFromKeychain(credentialName) {
  return runCredentialRead(
    'security',
    ['find-generic-password', '-s', credentialName, '-w'],
    ({ status }) => status === credentialMissingExitCode,
  );
}

function readKeyFromCredentialManager(credentialName) {
  return runCredentialRead(
    'powershell.exe',
    buildPowerShellArgs(credentialManagerReadScript),
    ({ status }) => status === credentialMissingExitCode,
    buildPowerShellEnv(credentialName),
  );
}

function readKeyFromSecretService(credentialName) {
  return runCredentialRead(
    'secret-tool',
    ['lookup', 'service', credentialName],
    ({ status, stderr }) => status === 1 && !stderr.trim(),
  );
}

function storeKeyInKeychain(credentialName, key) {
  const keyHex = Buffer.from(key).toString('hex');
  return runCredentialChange(
    'security',
    ['-i'],
    `add-generic-password -U -a "${userInfo().username}" -s "${credentialName}" -X ${keyHex}\n`,
  );
}

function storeKeyInCredentialManager(credentialName, key) {
  return runCredentialChange(
    'powershell.exe',
    buildPowerShellArgs(credentialManagerStoreScript),
    key,
    buildPowerShellEnv(credentialName),
  );
}

function storeKeyInSecretService(credentialName, key) {
  return runCredentialChange('secret-tool', ['store', `--label=${credentialName}`, 'service', credentialName], key);
}

function deleteKeyFromKeychain(credentialName) {
  return runCredentialChange('security', ['delete-generic-password', '-s', credentialName]);
}

function deleteKeyFromCredentialManager(credentialName) {
  return runCredentialChange(
    'powershell.exe',
    buildPowerShellArgs(credentialManagerDeleteScript),
    '',
    buildPowerShellEnv(credentialName),
  );
}

function deleteKeyFromSecretService(credentialName) {
  return runCredentialChange('secret-tool', ['clear', 'service', credentialName]);
}

function selectPlatformHandler(handlers) {
  const handler = handlers[process.platform];
  if (!handler) fail(`Unsupported platform: ${process.platform}`);
  return handler;
}

function readKey(keyName) {
  return selectPlatformHandler(keyReaders)(buildCredentialName(keyName));
}

function storeKey(keyName, key) {
  const storeErrorText = selectPlatformHandler(keyStorers)(buildCredentialName(keyName), key);
  if (readKey(keyName) !== key) fail(`Could not store the key: ${keyName}\n${storeErrorText}`);
}

function deleteKey(keyName) {
  const deleteErrorText = selectPlatformHandler(keyDeleters)(buildCredentialName(keyName));
  if (readKey(keyName)) fail(`Could not delete the key: ${keyName}\n${deleteErrorText}`);
}

function fillKeyReferences(template) {
  return template.replace(keyReferencePattern, (_, keyName) => {
    const key = readKey(keyName);
    if (!key) fail(`Key not found: ${keyName}. Run: ${scriptCommand} set ${keyName}`);
    return key;
  });
}

function splitTemplate(template, separator) {
  const separatorIndex = template.indexOf(separator);
  if (separatorIndex < 1) fail(usageText, 2);
  return [
    template.slice(0, separatorIndex).trim(),
    fillKeyReferences(template.slice(separatorIndex + separator.length).trim()),
  ];
}

function buildTemplateValues(templates, separator) {
  if (!templates.length) fail(usageText, 2);
  return Object.fromEntries(templates.map((template) => splitTemplate(template, separator)));
}

function findProjectFolder() {
  const currentFolder = process.cwd();
  for (let folder = currentFolder; folder !== homedir(); folder = dirname(folder)) {
    if (configPaths.some((configPath) => existsSync(join(folder, configPath)))) return folder;
    if (existsSync(join(folder, '.git')) || folder === dirname(folder)) break;
  }
  return currentFolder;
}

function loadProjectKeyNames(projectFolder) {
  const keyNames = configPaths
    .map((configPath) => join(projectFolder, configPath))
    .filter((configPath) => existsSync(configPath))
    .flatMap((configPath) => [...readFileSync(configPath, 'utf8').matchAll(keyReferencePattern)])
    .map(([, keyName]) => keyName);
  return [...new Set(keyNames)].sort();
}

function quoteWindowsArgument(argument) {
  return /[\s&|<>^()"]/.test(argument) ? `"${argument.replaceAll('"', '\\"')}"` : argument;
}

function spawnServer(command, args, env) {
  if (process.platform !== 'win32') return spawn(command, args, { env, stdio: 'inherit' });
  const commandLine = [command, ...args].map(quoteWindowsArgument).join(' ');
  return spawn(commandLine, { env, shell: true, stdio: 'inherit', windowsHide: true });
}

function printHeaders(templates) {
  process.stdout.write(`${JSON.stringify(buildTemplateValues(templates, ':'))}\n`);
}

function runServer(args) {
  const commandIndex = args.indexOf('--');
  const [command, ...commandArgs] = commandIndex < 0 ? [] : args.slice(commandIndex + 1);
  if (!command) fail(usageText, 2);
  const env = { ...process.env, ...buildTemplateValues(args.slice(0, commandIndex), '=') };
  const server = spawnServer(command, commandArgs, env);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => server.kill(signal));
  server.on('error', (error) => fail(`${command}: ${error.message}`));
  server.on('close', (exitCode, signal) => process.exit(exitCode ?? 128 + constants.signals[signal]));
}

function checkKeys() {
  const projectFolder = findProjectFolder();
  const keyNames = loadProjectKeyNames(projectFolder);
  const missingKeyNames = keyNames.filter((keyName) => !readKey(keyName));
  for (const keyName of keyNames) {
    process.stdout.write(`${missingKeyNames.includes(keyName) ? 'missing' : 'ok     '} ${keyName}\n`);
  }
  if (!keyNames.length) process.stdout.write(`No MCP file in ${projectFolder} names a key.\n`);
  if (missingKeyNames.length) fail(`Run: ${scriptCommand} set`);
}

function validateKeyNames(keyNames) {
  if (!keyNames.every((keyName) => keyNamePattern.test(keyName))) fail(usageText, 2);
}

function deleteKeys(keyNames) {
  if (!keyNames.length) fail(usageText, 2);
  validateKeyNames(keyNames);
  for (const keyName of keyNames) {
    if (readKey(keyName)) {
      deleteKey(keyName);
      process.stderr.write(`Deleted: ${keyName}\n`);
    } else process.stderr.write(`Not stored: ${keyName}\n`);
  }
}

function selectMissingProjectKeyNames() {
  const projectFolder = findProjectFolder();
  const projectKeyNames = loadProjectKeyNames(projectFolder);
  const missingKeyNames = projectKeyNames.filter((keyName) => !readKey(keyName));
  if (!projectKeyNames.length) process.stderr.write(`No MCP file in ${projectFolder} names a key.\n`);
  else if (!missingKeyNames.length) process.stderr.write('Nothing to store: this machine has every key the project names.\n');
  return missingKeyNames;
}

async function askAndStoreKeys(requestedKeyNames) {
  validateKeyNames(requestedKeyNames);
  const keyNames = requestedKeyNames.length ? requestedKeyNames : selectMissingProjectKeyNames();
  if (!keyNames.length) return;
  const prompt = createInterface({
    input: process.stdin,
    output: new PassThrough().resume(),
    terminal: process.stdin.isTTY,
  });
  const answers = prompt[Symbol.asyncIterator]();
  for (const keyName of keyNames) {
    process.stderr.write(`Key for ${keyName} (hidden, Enter to skip): `);
    const { value: answer } = await answers.next();
    process.stderr.write('\n');
    if (answer === undefined) break;
    const key = answer.trim();
    if (!key) continue;
    storeKey(keyName, key);
    process.stderr.write(`Stored: ${keyName}\n`);
  }
  prompt.close();
}

function printUsage() {
  process.stdout.write(`${usageText}\n`);
}

const isImported = Object.hasOwn(commands, process.argv[1] ?? '');
const [commandName = '', ...commandArgs] = process.argv.slice(isImported ? 1 : 2);

if (!Object.hasOwn(commands, commandName)) fail(usageText, 2);
await commands[commandName](commandArgs);
