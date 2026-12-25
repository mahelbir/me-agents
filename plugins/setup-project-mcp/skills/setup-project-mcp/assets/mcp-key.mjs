#!/usr/bin/env node
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { constants, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';

const credentialSuffix = '-mcp';
const credentialReadTimeoutMs = 8000;
const keyReferencePattern = /\{key:([A-Za-z0-9][A-Za-z0-9._-]*)\}/g;
const keyNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const projectFolder = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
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
  '  node .agents/mcp/mcp-key.mjs set [name...]',
  '      store keys, asked without echo; without a name, every key this project needs and this machine lacks',
  '  node .agents/mcp/mcp-key.mjs check',
  '      list the keys the project\'s MCP files name and whether this machine has them',
  '  node .agents/mcp/mcp-key.mjs headers "<Header>: <text with {key:name}>"...',
  '      print the headers as JSON, keys included, for the app that connects',
  '  node .agents/mcp/mcp-key.mjs run "<VARIABLE>=<text with {key:name}>"... -- <command> [args...]',
  '      start a local MCP server with the keys in its environment',
  '',
  'A key lives in the OS credential store as "<name>-mcp":',
  'macOS Keychain, Windows Credential Manager, Linux Secret Service (secret-tool).',
].join('\n');

const credentialManagerType = `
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
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr credential);
  public static string Read(string target) {
    IntPtr pointer;
    if (!CredReadW(target, 1, 0, out pointer)) return null;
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
      if (!CredWriteW(ref credential, 0)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    } finally {
      Marshal.FreeHGlobal(credential.CredentialBlob);
    }
  }
}
'@
`;

const credentialManagerReadScript = `${credentialManagerType}
$key = [McpCredential]::Read($env:MCP_CREDENTIAL_NAME)
if ($null -eq $key) { exit 1 }
[Console]::Out.Write($key)
`;

const credentialManagerStoreScript = `${credentialManagerType}
$key = [Console]::In.ReadToEnd()
[McpCredential]::Write($env:MCP_CREDENTIAL_NAME, $env:USERNAME, $key)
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

function fail(message, exitCode = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(exitCode);
}

function buildCredentialName(keyName) {
  return `${keyName}${credentialSuffix}`;
}

function encodePowerShellScript(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function runCredentialRead(command, args, env = process.env) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: credentialReadTimeoutMs,
      windowsHide: true,
    }).replace(/\r?\n$/, '');
  } catch {
    return '';
  }
}

function runCredentialStore(command, args, input, env = process.env) {
  const storeResult = spawnSync(command, args, { env, input, stdio: ['pipe', 'ignore', 'inherit'], windowsHide: true });
  if (storeResult.error) fail(`${command}: ${storeResult.error.message}`);
}

function readKeyFromKeychain(credentialName) {
  return runCredentialRead('security', ['find-generic-password', '-s', credentialName, '-w']);
}

function readKeyFromCredentialManager(credentialName) {
  return runCredentialRead(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShellScript(credentialManagerReadScript)],
    { ...process.env, MCP_CREDENTIAL_NAME: credentialName },
  );
}

function readKeyFromSecretService(credentialName) {
  return runCredentialRead('secret-tool', ['lookup', 'service', credentialName]);
}

function storeKeyInKeychain(credentialName, key) {
  const keyHex = Buffer.from(key).toString('hex');
  runCredentialStore(
    'security',
    ['-i'],
    `add-generic-password -U -a "${userInfo().username}" -s "${credentialName}" -X ${keyHex}\n`,
  );
}

function storeKeyInCredentialManager(credentialName, key) {
  runCredentialStore(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShellScript(credentialManagerStoreScript)],
    key,
    { ...process.env, MCP_CREDENTIAL_NAME: credentialName },
  );
}

function storeKeyInSecretService(credentialName, key) {
  runCredentialStore('secret-tool', ['store', `--label=${credentialName}`, 'service', credentialName], key);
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
  selectPlatformHandler(keyStorers)(buildCredentialName(keyName), key);
  if (readKey(keyName) !== key) fail(`Could not store the key: ${keyName}`);
}

function fillKeyReferences(template) {
  return template.replace(keyReferencePattern, (_, keyName) => {
    const key = readKey(keyName);
    if (!key) fail(`Key not found: ${keyName}. Run: node .agents/mcp/mcp-key.mjs set ${keyName}`);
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

function loadProjectKeyNames() {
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
  const keyNames = loadProjectKeyNames();
  const missingKeyNames = keyNames.filter((keyName) => !readKey(keyName));
  for (const keyName of keyNames) {
    process.stdout.write(`${missingKeyNames.includes(keyName) ? 'missing' : 'ok     '} ${keyName}\n`);
  }
  if (!keyNames.length) process.stdout.write('This project\'s MCP files name no key.\n');
  if (missingKeyNames.length) fail('Run: node .agents/mcp/mcp-key.mjs set');
}

async function askAndStoreKeys(requestedKeyNames) {
  if (!requestedKeyNames.every((keyName) => keyNamePattern.test(keyName))) fail(usageText, 2);
  const keyNames = requestedKeyNames.length
    ? requestedKeyNames
    : loadProjectKeyNames().filter((keyName) => !readKey(keyName));
  if (!keyNames.length) {
    process.stderr.write('Nothing to store: this machine has every key the project names.\n');
    return;
  }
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

const [commandName, ...commandArgs] = process.argv.slice(2);

if (commandName === 'set') await askAndStoreKeys(commandArgs);
else if (commandName === 'check') checkKeys();
else if (commandName === 'headers') printHeaders(commandArgs);
else if (commandName === 'run') runServer(commandArgs);
else if (commandName === '--help' || commandName === '-h') process.stdout.write(`${usageText}\n`);
else fail(usageText, 2);
