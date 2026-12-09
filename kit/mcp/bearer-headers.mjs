#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { userInfo } from 'node:os';

const credentialSuffix = '-mcp';
const credentialReadTimeoutMs = 8000;
const usageText = [
  'Usage:',
  '  node bearer-headers.mjs              print {"Authorization":"Bearer <token>"} for $CLAUDE_CODE_MCP_SERVER_NAME',
  '  node bearer-headers.mjs set <server> store the token for <server>, asked without echo',
  '',
  'The token lives in the OS credential store as "<server>-mcp":',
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
$token = [McpCredential]::Read($env:MCP_CREDENTIAL_NAME)
if ($null -eq $token) { exit 1 }
[Console]::Out.Write($token)
`;

const credentialManagerStoreScript = `${credentialManagerType}
$secure = Read-Host -AsSecureString "Token for $env:MCP_CREDENTIAL_NAME"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}
if ([string]::IsNullOrEmpty($token)) { exit 1 }
[McpCredential]::Write($env:MCP_CREDENTIAL_NAME, $env:USERNAME, $token)
`;

const tokenReaders = {
  darwin: readTokenFromKeychain,
  win32: readTokenFromCredentialManager,
  linux: readTokenFromSecretService,
};

const tokenStorers = {
  darwin: storeTokenInKeychain,
  win32: storeTokenInCredentialManager,
  linux: storeTokenInSecretService,
};

function fail(message, exitCode = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(exitCode);
}

function buildCredentialName(serverName) {
  return `${serverName}${credentialSuffix}`;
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

function runCredentialStore(command, args, env = process.env) {
  const storeResult = spawnSync(command, args, { env, stdio: 'inherit' });
  if (storeResult.error) fail(`${command}: ${storeResult.error.message}`);
  return storeResult.status === 0;
}

function readTokenFromKeychain(credentialName) {
  return runCredentialRead('security', ['find-generic-password', '-s', credentialName, '-w']);
}

function readTokenFromCredentialManager(credentialName) {
  return runCredentialRead(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShellScript(credentialManagerReadScript)],
    { ...process.env, MCP_CREDENTIAL_NAME: credentialName },
  );
}

function readTokenFromSecretService(credentialName) {
  return runCredentialRead('secret-tool', ['lookup', 'service', credentialName]);
}

function storeTokenInKeychain(credentialName) {
  return runCredentialStore('security', ['add-generic-password', '-U', '-a', userInfo().username, '-s', credentialName, '-w']);
}

function storeTokenInCredentialManager(credentialName) {
  return runCredentialStore(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePowerShellScript(credentialManagerStoreScript)],
    { ...process.env, MCP_CREDENTIAL_NAME: credentialName },
  );
}

function storeTokenInSecretService(credentialName) {
  return runCredentialStore('secret-tool', ['store', `--label=${credentialName}`, 'service', credentialName]);
}

function selectPlatformHandler(handlers) {
  const handler = handlers[process.platform];
  if (!handler) fail(`Unsupported platform: ${process.platform}`);
  return handler;
}

function printHeaders() {
  const serverName = process.env.CLAUDE_CODE_MCP_SERVER_NAME;
  if (!serverName) fail('CLAUDE_CODE_MCP_SERVER_NAME is not set');
  const credentialName = buildCredentialName(serverName);
  const token = selectPlatformHandler(tokenReaders)(credentialName);
  if (!token) fail(`Credential not found: ${credentialName}`);
  process.stdout.write(`${JSON.stringify({ Authorization: `Bearer ${token}` })}\n`);
}

function storeToken(serverName) {
  if (!serverName) fail(usageText, 2);
  const credentialName = buildCredentialName(serverName);
  if (!selectPlatformHandler(tokenStorers)(credentialName)) fail(`Could not store credential: ${credentialName}`);
  process.stderr.write(`Stored credential: ${credentialName}\n`);
}

const [commandName, serverName] = process.argv.slice(2);

if (commandName === undefined) printHeaders();
else if (commandName === 'set') storeToken(serverName);
else if (commandName === '--help' || commandName === '-h') process.stdout.write(`${usageText}\n`);
else fail(usageText, 2);
