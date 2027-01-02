#!/usr/bin/env node
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, realpathSync} from 'node:fs';
import {homedir, userInfo} from 'node:os';
import {join, resolve} from 'node:path';
import {createWizard, question, runDirect, yesNo} from '../scripts/cli.mjs';
import {withFileLock, writeAtomic} from '../scripts/storage.mjs';

const claudeKeychainPrefix = 'Claude Code-credentials';
const codexKeyringService = 'Codex Auth';
const credentialMissingExitCode = 44;
const externalTimeoutMs = 8000;
const windowsMaxBlobBytes = 2560;
const claudeFileNames = ['.credentials.json', 'credentials.json'];
const claudeEnvNames = ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN'];
const codexEnvNames = ['OPENAI_API_KEY'];

const wizardDefinitions = {
  provider: ['claude-code', 'codex'],
  action: ['read', 'write'],
  format: ['token', 'raw', 'json'],
  target: ['auto', 'file', 'keyring'],
  input: ['prompt', 'stdin'],
  'config-dir': '<path>',
  apply: yesNo,
};

const windowsCredentialType = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class AuthTokenCredential {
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
  const int CredentialNotFound = 1168;
  static System.ComponentModel.Win32Exception LastError() {
    return new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
  }
  public static byte[] ReadBytes(string target) {
    IntPtr pointer;
    if (!CredReadW(target, 1, 0, out pointer)) {
      int code = Marshal.GetLastWin32Error();
      if (code == CredentialNotFound) return null;
      throw new System.ComponentModel.Win32Exception(code);
    }
    try {
      Credential credential = (Credential)Marshal.PtrToStructure(pointer, typeof(Credential));
      if (credential.CredentialBlobSize <= 0 || credential.CredentialBlob == IntPtr.Zero) return new byte[0];
      byte[] bytes = new byte[credential.CredentialBlobSize];
      Marshal.Copy(credential.CredentialBlob, bytes, 0, bytes.Length);
      return bytes;
    } finally {
      CredFree(pointer);
    }
  }
  public static void WriteBytes(string target, string userName, byte[] blob) {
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
}
'@
`;

const windowsReadScript = `${windowsCredentialType}
$bytes = [AuthTokenCredential]::ReadBytes($env:AUTH_CREDENTIAL_NAME)
if ($null -eq $bytes) { exit ${credentialMissingExitCode} }
[Console]::Out.Write([Convert]::ToBase64String($bytes))
`;

const windowsWriteScript = `${windowsCredentialType}
$secret = [Console]::In.ReadToEnd()
$bytes = [System.Text.Encoding]::UTF8.GetBytes($secret)
$userName = if ($env:AUTH_CREDENTIAL_USER) { $env:AUTH_CREDENTIAL_USER } else { $env:USERNAME }
[AuthTokenCredential]::WriteBytes($env:AUTH_CREDENTIAL_NAME, $userName, $bytes)
`;

function defaultRunExternal(command, args, {env = process.env, input} = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    env,
    input,
    stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    timeout: externalTimeoutMs,
    windowsHide: true,
  });
}

function buildPowerShellArgs(script) {
  const encodedScript = Buffer.from(script, 'utf16le').toString('base64');
  return ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedScript];
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function decodeHexPayloadIfJson(raw) {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed || trimmed.startsWith('{')) return trimmed;
  if (trimmed.length % 2 === 0 && /^[0-9a-f]+$/i.test(trimmed)) {
    const decoded = Buffer.from(trimmed, 'hex').toString('utf8').replace(/^\uFEFF/, '').trim();
    if (decoded.startsWith('{')) return decoded;
  }
  return trimmed;
}

function decodeWindowsBlob(base64Text) {
  const trimmed = base64Text.trim();
  if (!trimmed) return '';
  const bytes = Buffer.from(trimmed, 'base64');
  if (bytes.length === 0) return '';
  return bytes.includes(0) ? bytes.toString('utf16le') : bytes.toString('utf8');
}

function decodeJwtPayload(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function assertSafeKeychainArg(value, label) {
  if (!value || /["\r\n\0]/.test(value)) throw new Error(`Unsafe ${label} value for macOS Keychain.`);
}

export function resolveProviderConfigDir(provider, {configDir, env = process.env, homeDir = homedir(), cwd = process.cwd()} = {}) {
  const defaultFolder = provider === 'claude-code' ? '.claude' : '.codex';
  const envKey = provider === 'claude-code' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME';
  const defaultDir = resolve(join(homeDir, defaultFolder));
  const raw = configDir ?? env[envKey];
  if (typeof raw === 'string' && raw.trim()) {
    const resolvedDir = resolve(cwd, raw.trim());
    return {configDir: resolvedDir, custom: resolvedDir !== defaultDir, rawConfigDir: raw.trim()};
  }
  return {configDir: defaultDir, custom: false, rawConfigDir: ''};
}

export function claudeKeychainServiceNames(configDir, {custom = false, rawConfigDir = ''} = {}) {
  if (!custom || !configDir) return [claudeKeychainPrefix];
  const names = [];
  const candidates = rawConfigDir && rawConfigDir !== configDir ? [configDir, rawConfigDir] : [configDir];
  for (const candidate of candidates) {
    const hash = createHash('sha256').update(candidate).digest('hex').slice(0, 8);
    const hashed = `${claudeKeychainPrefix}-${hash}`;
    if (!names.includes(hashed)) names.push(hashed);
  }
  return names;
}

export function codexKeyringAccountNames(codexHome, {platform = process.platform} = {}) {
  const paths = [];
  const addPath = candidate => {
    if (candidate && !paths.includes(candidate)) paths.push(candidate);
  };
  try {
    addPath(realpathSync(codexHome));
  } catch {
    // Directory may not exist yet; fall back to the resolved path.
  }
  addPath(codexHome);
  if (platform === 'win32') {
    for (const candidate of [...paths]) {
      if (!candidate.startsWith('\\\\?\\')) addPath(`\\\\?\\${candidate}`);
    }
  }
  const accounts = [];
  for (const candidate of paths) {
    const hash = createHash('sha256').update(candidate).digest('hex').slice(0, 16);
    const account = `cli|${hash}`;
    if (!accounts.includes(account)) accounts.push(account);
  }
  return accounts;
}

export function readCodexStorePreference(codexHome) {
  try {
    const content = readFileSync(join(codexHome, 'config.toml'), 'utf8');
    const match = content.match(/^\s*cli_auth_credentials_store\s*=\s*["'](file|keyring|auto|ephemeral)["']/m);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function parseCredentialsPayload(provider, raw, {allowHex = false} = {}) {
  if (typeof raw !== 'string') return null;
  const text = allowHex ? decodeHexPayloadIfJson(raw) : raw.replace(/^\uFEFF/, '').trim();
  if (!text) return null;
  if (!text.startsWith('{')) {
    return {provider, token: text, authType: 'raw', rawObject: null};
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Stored credentials are not valid JSON.');
  }
  if (!isPlainObject(parsed)) return null;

  if (provider === 'claude-code') {
    const oauth = isPlainObject(parsed.claudeAiOauth) ? parsed.claudeAiOauth : null;
    const token = nonEmptyString(oauth?.accessToken) || nonEmptyString(parsed.accessToken);
    if (!token) return null;
    const result = {provider, token, authType: 'oauth', rawObject: parsed};
    if (typeof oauth?.expiresAt === 'number' && Number.isFinite(oauth.expiresAt)) {
      result.expiresAt = new Date(oauth.expiresAt).toISOString();
      result.expired = Date.now() >= oauth.expiresAt;
    }
    if (nonEmptyString(oauth?.subscriptionType)) result.subscriptionType = oauth.subscriptionType.trim();
    if (nonEmptyString(oauth?.rateLimitTier)) result.rateLimitTier = oauth.rateLimitTier.trim();
    if (Array.isArray(oauth?.scopes)) result.scopes = oauth.scopes.filter(scope => typeof scope === 'string');
    return result;
  }

  const authMode = nonEmptyString(parsed.auth_mode ?? parsed.authMode).toLowerCase();
  const apiKey = nonEmptyString(parsed.OPENAI_API_KEY);
  const tokens = isPlainObject(parsed.tokens) ? parsed.tokens : null;
  const accessToken = nonEmptyString(tokens?.access_token ?? tokens?.accessToken);
  const idToken = nonEmptyString(tokens?.id_token ?? tokens?.idToken);
  const pat = nonEmptyString(parsed.personal_access_token ?? parsed.personalAccessToken);

  if ((authMode === 'apikey' || authMode === 'api_key') && apiKey) {
    return {provider, token: apiKey, authType: 'api_key', rawObject: parsed};
  }
  if (accessToken) {
    const result = {provider, token: accessToken, authType: 'oauth', rawObject: parsed};
    const accessClaims = decodeJwtPayload(accessToken);
    const idClaims = decodeJwtPayload(idToken);
    const accountId = nonEmptyString(tokens?.account_id ?? tokens?.accountId)
      || nonEmptyString(idClaims?.['https://api.openai.com/auth']?.chatgpt_account_id)
      || nonEmptyString(accessClaims?.['https://api.openai.com/auth']?.chatgpt_account_id);
    if (accountId) result.accountId = accountId;
    const planType = nonEmptyString(idClaims?.['https://api.openai.com/auth']?.chatgpt_plan_type)
      || nonEmptyString(accessClaims?.['https://api.openai.com/auth']?.chatgpt_plan_type);
    if (planType) result.planType = planType;
    if (typeof accessClaims?.exp === 'number' && Number.isFinite(accessClaims.exp)) {
      const expiresAtMs = accessClaims.exp * 1000;
      result.expiresAt = new Date(expiresAtMs).toISOString();
      result.expired = Date.now() >= expiresAtMs;
    }
    const lastRefresh = nonEmptyString(parsed.last_refresh ?? parsed.lastRefresh);
    if (lastRefresh) result.lastRefresh = lastRefresh;
    return result;
  }
  if (apiKey) return {provider, token: apiKey, authType: 'api_key', rawObject: parsed};
  if (pat) return {provider, token: pat, authType: 'pat', rawObject: parsed};
  return null;
}

function readRawJsonObject(raw, {allowHex = false} = {}) {
  if (typeof raw !== 'string') return null;
  const text = allowHex ? decodeHexPayloadIfJson(raw) : raw.replace(/^\uFEFF/, '').trim();
  if (!text.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(text);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readJsonFileCandidates(provider, candidates, errors) {
  for (const filePath of candidates) {
    let content;
    try {
      content = readFileSync(filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      errors.push(`${filePath}: ${error.message}`);
      continue;
    }
    try {
      const credentials = parseCredentialsPayload(provider, content);
      if (credentials) return {...credentials, source: 'file', path: filePath};
    } catch (error) {
      errors.push(`${filePath}: ${error.message}`);
    }
  }
  return null;
}

function readMacKeychainEntries(provider, lookups, env, runExternal, errors) {
  for (const {service, account} of lookups) {
    const args = account
      ? ['find-generic-password', '-s', service, '-a', account, '-w']
      : ['find-generic-password', '-s', service, '-w'];
    const label = account ? `${service} / ${account}` : service;
    const result = runExternal('security', args, {env});
    if (result.error) {
      errors.push(`macOS Keychain (${label}): ${result.error.message}`);
      continue;
    }
    if (result.status === credentialMissingExitCode) continue;
    if (result.status !== 0) {
      errors.push(`macOS Keychain (${label}): ${result.stderr?.trim() || `security exited with ${result.status}`}`);
      continue;
    }
    try {
      const credentials = parseCredentialsPayload(provider, result.stdout ?? '', {allowHex: true});
      if (credentials) {
        return {...credentials, source: 'macos-keychain', service, ...(account ? {account} : {})};
      }
    } catch (error) {
      errors.push(`macOS Keychain (${label}): ${error.message}`);
    }
  }
  return null;
}

function readWindowsCredentialEntries(provider, targets, env, runExternal, errors) {
  const args = buildPowerShellArgs(windowsReadScript);
  for (const target of targets) {
    const result = runExternal('powershell.exe', args, {env: {...env, AUTH_CREDENTIAL_NAME: target}});
    if (result.error) {
      if (result.error.code !== 'ENOENT') errors.push(`Windows Credential Manager (${target}): ${result.error.message}`);
      continue;
    }
    if (result.status === credentialMissingExitCode) continue;
    if (result.status !== 0) {
      errors.push(`Windows Credential Manager (${target}): ${result.stderr?.trim() || `powershell.exe exited with ${result.status}`}`);
      continue;
    }
    try {
      const credentials = parseCredentialsPayload(provider, decodeWindowsBlob(result.stdout ?? ''));
      if (credentials) return {...credentials, source: 'windows-credential-manager', target};
    } catch (error) {
      errors.push(`Windows Credential Manager (${target}): ${error.message}`);
    }
  }
  return null;
}

function readLinuxSecretEntries(provider, lookups, env, runExternal, errors) {
  for (const {args, service, account} of lookups) {
    const label = account ? `${service} / ${account}` : service;
    const result = runExternal('secret-tool', args, {env});
    if (result.error) {
      if (result.error.code === 'ENOENT') return null;
      errors.push(`Linux Secret Service (${label}): ${result.error.message}`);
      continue;
    }
    if (result.status === 1 && !(result.stderr ?? '').trim()) continue;
    if (result.status !== 0) {
      errors.push(`Linux Secret Service (${label}): ${result.stderr?.trim() || `secret-tool exited with ${result.status}`}`);
      continue;
    }
    try {
      const credentials = parseCredentialsPayload(provider, result.stdout ?? '');
      if (credentials) {
        return {...credentials, source: 'linux-secret-service', service, ...(account ? {account} : {})};
      }
    } catch (error) {
      errors.push(`Linux Secret Service (${label}): ${error.message}`);
    }
  }
  return null;
}

function readEnvFallback(provider, env) {
  const names = provider === 'claude-code' ? claudeEnvNames : codexEnvNames;
  for (const name of names) {
    const value = nonEmptyString(env[name]);
    if (value) {
      return {
        provider,
        token: value,
        authType: name === 'OPENAI_API_KEY' ? 'api_key' : 'oauth',
        source: `env:${name}`,
        rawObject: null,
      };
    }
  }
  return null;
}

function buildProviderLocations(provider, {configDir, env = process.env, platform = process.platform, homeDir = homedir(), cwd = process.cwd()} = {}) {
  const resolved = resolveProviderConfigDir(provider, {configDir, env, homeDir, cwd});
  if (provider === 'claude-code') {
    const services = claudeKeychainServiceNames(resolved.configDir, resolved);
    return {
      ...resolved,
      primaryFile: join(resolved.configDir, '.credentials.json'),
      fileCandidates: claudeFileNames.map(name => join(resolved.configDir, name)),
      macLookups: services.map(service => ({service, account: ''})),
      winTargets: services,
      linuxLookups: services.map(service => ({service, account: '', args: ['lookup', 'service', service]})),
      writeKeyring: {
        service: services[0],
        macAccount: userInfo().username,
        winTarget: services[0],
        winUser: env.USERNAME || userInfo().username,
        linuxArgs: ['store', '--label', services[0], 'service', services[0]],
      },
      preferKeyring: platform === 'darwin',
    };
  }

  const accounts = codexKeyringAccountNames(resolved.configDir, {platform});
  const storePref = readCodexStorePreference(resolved.configDir);
  const fileCandidates = [join(resolved.configDir, 'auth.json')];
  if (!resolved.custom) {
    const legacy = join(homeDir, '.config', 'codex', 'auth.json');
    if (!fileCandidates.includes(legacy)) fileCandidates.push(legacy);
  }
  const macLookups = accounts.map(account => ({service: codexKeyringService, account}));
  if (!resolved.custom) macLookups.push({service: codexKeyringService, account: ''});
  const winTargets = accounts.map(account => `${account}.${codexKeyringService}`);
  if (!resolved.custom) winTargets.push(codexKeyringService);
  const linuxLookups = [];
  for (const account of accounts) {
    linuxLookups.push({service: codexKeyringService, account, args: ['lookup', 'service', codexKeyringService, 'username', account]});
    linuxLookups.push({service: codexKeyringService, account, args: ['lookup', 'service', codexKeyringService, 'user', account]});
  }
  if (!resolved.custom) {
    linuxLookups.push({service: codexKeyringService, account: '', args: ['lookup', 'service', codexKeyringService]});
  }
  return {
    ...resolved,
    primaryFile: join(resolved.configDir, 'auth.json'),
    fileCandidates,
    macLookups,
    winTargets,
    linuxLookups,
    writeKeyring: {
      service: codexKeyringService,
      macAccount: accounts[0],
      winTarget: `${accounts[0]}.${codexKeyringService}`,
      winUser: accounts[0],
      linuxArgs: ['store', '--label', codexKeyringService, 'service', codexKeyringService, 'username', accounts[0]],
    },
    preferKeyring: storePref === 'keyring' || storePref === 'auto',
  };
}

function readFromKeyring(provider, locations, platform, env, runExternal, errors) {
  if (platform === 'darwin') return readMacKeychainEntries(provider, locations.macLookups, env, runExternal, errors);
  if (platform === 'win32') return readWindowsCredentialEntries(provider, locations.winTargets, env, runExternal, errors);
  return readLinuxSecretEntries(provider, locations.linuxLookups, env, runExternal, errors);
}

function readRawExistingObject(locations, targetKind, platform, env, runExternal) {
  if (targetKind === 'file') {
    try {
      return readRawJsonObject(readFileSync(locations.primaryFile, 'utf8'));
    } catch {
      return null;
    }
  }
  if (platform === 'darwin') {
    const first = locations.macLookups[0];
    const args = first.account
      ? ['find-generic-password', '-s', first.service, '-a', first.account, '-w']
      : ['find-generic-password', '-s', first.service, '-w'];
    const result = runExternal('security', args, {env});
    return result.status === 0 ? readRawJsonObject(result.stdout ?? '', {allowHex: true}) : null;
  }
  if (platform === 'win32') {
    const result = runExternal('powershell.exe', buildPowerShellArgs(windowsReadScript), {
      env: {...env, AUTH_CREDENTIAL_NAME: locations.writeKeyring.winTarget},
    });
    return result.status === 0 ? readRawJsonObject(decodeWindowsBlob(result.stdout ?? '')) : null;
  }
  const first = locations.linuxLookups[0];
  const result = runExternal('secret-tool', first.args, {env});
  return result.status === 0 ? readRawJsonObject(result.stdout ?? '') : null;
}

export function readAuthToken(provider, {
  configDir,
  target = 'auto',
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  cwd = process.cwd(),
  runExternal = defaultRunExternal,
} = {}) {
  const locations = buildProviderLocations(provider, {configDir, env, platform, homeDir, cwd});
  const errors = [];
  let found = null;

  if (target === 'file') {
    found = readJsonFileCandidates(provider, locations.fileCandidates, errors);
  } else if (target === 'keyring') {
    found = readFromKeyring(provider, locations, platform, env, runExternal, errors);
  } else {
    found = (locations.preferKeyring
      ? readFromKeyring(provider, locations, platform, env, runExternal, errors)
        ?? readJsonFileCandidates(provider, locations.fileCandidates, errors)
      : readJsonFileCandidates(provider, locations.fileCandidates, errors)
        ?? readFromKeyring(provider, locations, platform, env, runExternal, errors))
      ?? readEnvFallback(provider, env);
  }

  if (found) return found;

  const loginHint = provider === 'claude-code' ? 'claude' : 'codex login';
  const details = errors.length > 0 ? `\n${errors.join('\n')}` : '';
  throw new Error(`${provider} auth token not found in ${locations.configDir} or the OS credential store. Run "${loginHint}" to sign in.${details}`);
}

export function buildCredentialsPayload(provider, inputText, existingObject = null) {
  const trimmed = typeof inputText === 'string' ? inputText.replace(/^\uFEFF/, '').trim() : '';
  if (!trimmed) throw new Error('Token or credentials JSON cannot be empty.');
  const base = isPlainObject(existingObject) ? existingObject : {};

  if (trimmed.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Input starts with "{" but is not valid JSON.');
    }
    if (!isPlainObject(parsed)) throw new Error('Credentials JSON must be an object.');

    let next;
    if (provider === 'claude-code') {
      const oauth = isPlainObject(parsed.claudeAiOauth)
        ? {...(isPlainObject(base.claudeAiOauth) ? base.claudeAiOauth : {}), ...parsed.claudeAiOauth}
        : nonEmptyString(parsed.accessToken)
          ? {...(isPlainObject(base.claudeAiOauth) ? base.claudeAiOauth : {}), ...parsed}
          : null;
      if (!oauth || !nonEmptyString(oauth.accessToken)) {
        throw new Error('Claude Code JSON must contain claudeAiOauth.accessToken or accessToken.');
      }
      next = {...base, ...(isPlainObject(parsed.claudeAiOauth) ? parsed : {}), claudeAiOauth: oauth};
    } else {
      const validated = parseCredentialsPayload('codex', trimmed);
      if (!validated) {
        throw new Error('Codex JSON must contain tokens.access_token, OPENAI_API_KEY or personal_access_token.');
      }
      next = {
        ...base,
        ...parsed,
        ...(isPlainObject(parsed.tokens)
          ? {tokens: {...(isPlainObject(base.tokens) ? base.tokens : {}), ...parsed.tokens}}
          : {}),
      };
    }

    const serialized = JSON.stringify(next);
    const verified = parseCredentialsPayload(provider, serialized);
    if (!verified) throw new Error('Validated credentials payload is missing an auth token.');
    return {payload: serialized, parsed: verified, mode: 'json'};
  }

  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error('Raw token cannot contain line breaks or NUL bytes.');
  }

  let next;
  if (provider === 'claude-code') {
    const existingOauth = isPlainObject(base.claudeAiOauth) ? base.claudeAiOauth : {};
    next = {...base, claudeAiOauth: {...existingOauth, accessToken: trimmed}};
  } else {
    const looksLikeApiKey = /^sk-(?!ant-)/i.test(trimmed) && trimmed.split('.').length !== 3;
    if (looksLikeApiKey) {
      next = {...base, auth_mode: 'apikey', OPENAI_API_KEY: trimmed};
    } else {
      const existingTokens = isPlainObject(base.tokens) ? base.tokens : {};
      next = {
        ...base,
        auth_mode: base.auth_mode && base.auth_mode !== 'apikey' ? base.auth_mode : 'chatgpt',
        OPENAI_API_KEY: base.OPENAI_API_KEY ?? null,
        tokens: {...existingTokens, access_token: trimmed},
      };
    }
  }

  const serialized = JSON.stringify(next);
  const verified = parseCredentialsPayload(provider, serialized);
  if (!verified) throw new Error('Built credentials payload is invalid.');
  return {payload: serialized, parsed: verified, mode: 'token'};
}

export function describeWriteTarget(provider, {
  configDir,
  target = 'auto',
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  cwd = process.cwd(),
} = {}) {
  const locations = buildProviderLocations(provider, {configDir, env, platform, homeDir, cwd});
  const kind = target === 'auto' ? (locations.preferKeyring ? 'keyring' : 'file') : target;
  if (kind === 'file') {
    return {kind, locations, label: locations.primaryFile};
  }
  if (platform === 'darwin') {
    const {service, macAccount} = locations.writeKeyring;
    return {kind, locations, label: `macOS Keychain (${service} / ${macAccount})`};
  }
  if (platform === 'win32') {
    return {kind, locations, label: `Windows Credential Manager (${locations.writeKeyring.winTarget})`};
  }
  return {kind, locations, label: `Linux Secret Service (${locations.writeKeyring.service})`};
}

export async function writeAuthToken(provider, inputText, {
  configDir,
  target = 'auto',
  env = process.env,
  platform = process.platform,
  homeDir = homedir(),
  cwd = process.cwd(),
  runExternal = defaultRunExternal,
} = {}) {
  const destination = describeWriteTarget(provider, {configDir, target, env, platform, homeDir, cwd});
  const {kind, locations} = destination;

  if (kind === 'file') {
    let resultMeta;
    await withFileLock(locations.primaryFile, async () => {
      const existing = readRawExistingObject(locations, 'file', platform, env, runExternal);
      const built = buildCredentialsPayload(provider, inputText, existing);
      await writeAtomic(locations.primaryFile, `${JSON.stringify(JSON.parse(built.payload), null, 2)}\n`, 0o600);
      resultMeta = {provider, target: 'file', path: locations.primaryFile, authType: built.parsed.authType, mode: built.mode};
    });
    return resultMeta;
  }

  const existing = readRawExistingObject(locations, 'keyring', platform, env, runExternal);
  const built = buildCredentialsPayload(provider, inputText, existing);

  if (platform === 'darwin') {
    const {service, macAccount} = locations.writeKeyring;
    assertSafeKeychainArg(service, 'service');
    assertSafeKeychainArg(macAccount, 'account');
    const hexPayload = Buffer.from(built.payload, 'utf8').toString('hex');
    const commandInput = `add-generic-password -U -a "${macAccount}" -s "${service}" -X ${hexPayload}\n`;
    const result = runExternal('security', ['-i'], {env, input: commandInput});
    if (result.error) throw new Error(`macOS Keychain write failed: ${result.error.message}`);
    if (result.status !== 0) {
      throw new Error(`macOS Keychain write failed: ${result.stderr?.trim() || `security exited with ${result.status}`}`);
    }
    return {provider, target: 'macos-keychain', service, account: macAccount, authType: built.parsed.authType, mode: built.mode};
  }

  if (platform === 'win32') {
    const byteLength = Buffer.byteLength(built.payload, 'utf8');
    if (byteLength > windowsMaxBlobBytes) {
      throw new Error(`Credentials payload (${byteLength} bytes) exceeds Windows Credential Manager's ${windowsMaxBlobBytes}-byte limit. Use --target file instead.`);
    }
    const {winTarget, winUser} = locations.writeKeyring;
    const result = runExternal('powershell.exe', buildPowerShellArgs(windowsWriteScript), {
      env: {...env, AUTH_CREDENTIAL_NAME: winTarget, AUTH_CREDENTIAL_USER: winUser},
      input: built.payload,
    });
    if (result.error) throw new Error(`Windows Credential Manager write failed: ${result.error.message}`);
    if (result.status !== 0) {
      throw new Error(`Windows Credential Manager write failed: ${result.stderr?.trim() || `powershell.exe exited with ${result.status}`}`);
    }
    return {provider, target: 'windows-credential-manager', targetName: winTarget, authType: built.parsed.authType, mode: built.mode};
  }

  const {service, linuxArgs} = locations.writeKeyring;
  const result = runExternal('secret-tool', linuxArgs, {env, input: built.payload});
  if (result.error) {
    throw new Error(`Linux Secret Service write failed: ${result.error.message}. Install libsecret-tools or use --target file.`);
  }
  if (result.status !== 0) {
    throw new Error(`Linux Secret Service write failed: ${result.stderr?.trim() || `secret-tool exited with ${result.status}`}`);
  }
  return {provider, target: 'linux-secret-service', service, authType: built.parsed.authType, mode: built.mode};
}

function formatReadOutput(credentials, format) {
  if (format === 'raw') {
    if (credentials.rawObject) return JSON.stringify(credentials.rawObject);
    return credentials.token;
  }
  if (format === 'json') {
    const {rawObject: _raw, ...summary} = credentials;
    return JSON.stringify(summary, null, 2);
  }
  return credentials.token;
}

function formatCurrentState(provider, {configDir, target}) {
  try {
    const existing = readAuthToken(provider, {configDir, target});
    const detail = existing.path ?? existing.target ?? [existing.service, existing.account].filter(Boolean).join(' / ');
    return `present (${existing.source}${detail ? `: ${detail}` : ''}, ${existing.authType})`;
  } catch {
    return 'not found';
  }
}

export async function main(args = process.argv.slice(2)) {
  const wizard = createWizard('node auth-token.mjs', args, wizardDefinitions);
  if (!wizard) return;

  const configDir = wizard.answers['config-dir'];
  if (configDir !== undefined && !configDir.trim()) {
    throw new Error('Invalid --config-dir');
  }

  const provider = await wizard.choose('provider', 'Provider:');
  const action = await wizard.choose('action', 'Action:');
  const target = wizard.answers.target ?? 'auto';

  if (action === 'read') {
    if (wizard.answers.input !== undefined) throw new Error('--input is only valid with --action write');
    if (wizard.answers.apply !== undefined) throw new Error('--apply is only valid with --action write');
    const format = wizard.answers.format ?? 'token';
    const credentials = readAuthToken(provider, {configDir, target});
    console.log(formatReadOutput(credentials, format));
    return;
  }

  if (wizard.answers.format !== undefined) throw new Error('--format is only valid with --action read');

  const inputMethod = wizard.answers.input ?? (process.stdin.isTTY ? 'prompt' : undefined);
  if (!inputMethod) throw new Error('Missing --input');
  if (!process.stdin.isTTY && wizard.answers.apply === undefined) {
    throw new Error('Missing --apply yes|no');
  }

  const destination = describeWriteTarget(provider, {configDir, target});
  const currentState = formatCurrentState(provider, {configDir, target});

  let secretText;
  if (inputMethod === 'stdin') {
    if (process.stdin.isTTY) throw new Error('--input stdin requires piped input');
    secretText = readFileSync(0, 'utf8');
  } else {
    secretText = await question('Token or credentials JSON:', true);
  }

  const preview = buildCredentialsPayload(provider, secretText);
  console.error(`Provider: ${provider}`);
  console.error(`Current:  ${currentState}`);
  console.error(`Target:   ${destination.label}`);
  console.error(`Payload:  ${preview.mode === 'json' ? 'credentials JSON' : 'raw token'} (${preview.parsed.authType})`);

  const confirmed = await wizard.confirm('apply', 'Write credentials?', 'no');
  if (!confirmed) {
    console.error('Cancelled.');
    return;
  }

  const written = await writeAuthToken(provider, secretText, {configDir, target});
  console.error(`Saved ${written.provider} credentials (${written.authType}) to ${destination.label}.`);
}

await runDirect(import.meta.url, main);
