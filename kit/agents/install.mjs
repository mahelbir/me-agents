import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, symlinkSync, unlinkSync} from 'node:fs';
import {mkdir} from 'node:fs/promises';
import {homedir} from 'node:os';
import {delimiter, dirname, join, resolve} from 'node:path';
import {runDirect} from '../scripts/cli.mjs';
import {normalizePath, readOptional, withFileLock, writeAtomic} from '../scripts/storage.mjs';

const digest = contents => createHash('sha256').update(contents).digest('hex');

const localSuffix = '.local.json';
const agentIdPattern = /^[a-z][a-z0-9-]*$/;

function readAgentJson(file) {
  const contents = readFileSync(file, 'utf8');
  try {
    return JSON.parse(contents.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`Invalid JSON in ${file}`);
  }
}

function readDefinition(root, entry, home, mcpFiles) {
  const local = entry.isFile() && entry.name.endsWith(localSuffix);
  if (mcpFiles && !local) return;
  if (!local && !entry.isDirectory()) return;
  const id = local ? entry.name.slice(0, -localSuffix.length) : entry.name;
  if (!agentIdPattern.test(id)) throw new Error(`Invalid agent ID: ${id}`);
  const path = join(root, entry.name);
  const reference = local ? readAgentJson(path) : {};
  if (local && !reference.root) throw new Error(`Missing agent root in ${path}`);
  const folder = local ? resolve(root, reference.root) : path;
  const mcpFile = reference.mcp && resolve(folder, reference.mcp);
  if (mcpFiles && (!mcpFile || !existsSync(mcpFile) || !mcpFiles.has(normalizePath(realpathSync(mcpFile))))) return;
  const source = resolve(folder, reference.instructions ?? 'agent.md');
  const command = !mcpFiles && reference.command ? resolve(folder, reference.command) : undefined;
  if (command && (!command.endsWith('.mjs') || !statSync(command).isFile())) {
    throw new Error(`Expected an .mjs command in ${path}`);
  }
  const [heading, summary] = readFileSync(source, 'utf8').trim().split(/\r?\n\s*\r?\n/);
  if (!/^# .+$/u.test(heading) || !summary) throw new Error(`Expected a heading and description in ${source}`);
  const description = heading.slice(2) + ' — ' + summary.replace(/\s+/g, ' ');
  const dataFolder = join(home, '.agents', 'data', 'agents', id);
  const instructions = `Read and follow the instructions in "${source}". Stay in the caller's working directory. Resolve agent resources relative to "${folder}". Read private data from "${dataFolder}".`;
  const servers = {};
  if (mcpFile) {
    const mcpServers = readAgentJson(mcpFile)?.mcpServers;
    if (!mcpServers || typeof mcpServers !== 'object' || Array.isArray(mcpServers)) {
      throw new Error(`Expected an mcpServers object in ${mcpFile}`);
    }
    for (const [name, server] of Object.entries(mcpServers)) {
      if (!/^[\w-]+$/.test(name) || name in servers) throw new Error(`Invalid or duplicate MCP name in ${mcpFile}`);
      const url = typeof server?.url === 'string' && URL.parse(server.url);
      if (!url || url.protocol !== 'https:' || url.username || url.password || Object.keys(server).some(field => !['type', 'url'].includes(field)) ||
          (server.type && server.type !== 'http')) throw new Error(`Cannot sync ${name} from ${mcpFile}. Personal agents support plain HTTPS endpoints only.`);
      servers[name] = url.href;
    }
  }
  return {id, description, instructions, servers, command};
}

export function renderAgent(app, {id, description, instructions, servers}) {
  if (app === 'codex') {
    return `name = "${id}"\ndescription = ${JSON.stringify(description)}\ndeveloper_instructions = ${JSON.stringify(instructions)}\n`;
  }
  const header = ['---', 'name: ' + id, 'description: ' + JSON.stringify(description)];
  if (app === 'agy') header.push('mainAgent: false', 'subagent: true');
  if (Object.keys(servers).length) {
    header.push('mcpServers:');
    for (const [name, url] of Object.entries(servers)) {
      const entry = app === 'claude' ? {[name]: {type: 'http', url}} : {name, serverUrl: url};
      header.push('  - ' + JSON.stringify(entry));
    }
  }
  return [...header, '---', '', instructions, ''].join('\n');
}

export function windowsLauncher(script) {
  return `@echo off\r\nsetlocal DisableDelayedExpansion\r\nnode "${script.replaceAll('%', '%%')}" %*\r\n`;
}

function addWindowsPath(bin, initialPath) {
  if (initialPath.split(delimiter).some(entry => entry && normalizePath(entry) === normalizePath(bin))) return;
  const command = [
    "$ErrorActionPreference='Stop'",
    "$p=[Environment]::GetEnvironmentVariable('Path','User')",
    "if (($p -split ';') -notcontains $env:DEVOPS_BIN) { [Environment]::SetEnvironmentVariable('Path',($p+';'+$env:DEVOPS_BIN).TrimStart(';'),'User') }",
  ].join(';');
  const update = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {env: {...process.env, DEVOPS_BIN: bin}});
  if (update.status !== 0) throw new Error('Add ' + bin + ' to your user PATH.');
  console.log('Open a new terminal to use the installed commands.');
}

export async function installAgents({home, repo, bin, apps, remove = false, mcpFiles, initialPath = process.env.PATH ?? ''}) {
  const root = join(repo, 'agents');
  if (!remove && !existsSync(root)) return;
  const folders = {
    claude: join(process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'agents'),
    codex: join(process.env.CODEX_HOME || join(home, '.codex'), 'agents'),
    agy: join(home, '.gemini', 'config', 'agents'),
  };
  const statePath = join(home, '.agents', 'data', 'agents', 'installed.json');
  if (mcpFiles && !existsSync(statePath)) return;
  const windows = process.platform === 'win32';
  const targets = new Map();
  const commands = new Set();
  const ids = new Set();
  if (!remove) {
    for (const entry of readdirSync(root, {withFileTypes: true})) {
      const agent = readDefinition(root, entry, home, mcpFiles);
      if (!agent) continue;
      const {id, command} = agent;
      if (ids.has(id)) throw new Error(`Duplicate agent ID: ${id}`);
      ids.add(id);
      for (const app of apps) {
        const file = join(folders[app], id + (app === 'codex' ? '.toml' : '.md'));
        targets.set(file, renderAgent(app, agent));
      }
      if (command) {
        const launcher = join(bin, windows ? id + '.cmd' : id);
        commands.add(launcher);
        targets.set(launcher, windows ? windowsLauncher(command) : command);
      }
    }
  }
  if (mcpFiles && !targets.size) return;
  await withFileLock(statePath, async () => {
    const saved = JSON.parse(await readOptional(statePath) ?? '{}');
    const currentPaths = new Map([...targets.keys()].map(file => [normalizePath(file), file]));
    const previous = Object.fromEntries(Object.entries(saved).map(([file, hash]) =>
      [currentPaths.get(normalizePath(file)) ?? file, hash]));
    const next = {...previous};
    const operations = [];
    for (const file of new Set([...targets.keys(), ...Object.keys(previous)])) {
      if (mcpFiles && (!targets.has(file) || !Object.hasOwn(previous, file))) continue;
      const parent = normalizePath(dirname(file));
      const launcher = parent === normalizePath(bin) && agentIdPattern.test(file.slice(bin.length + 1).replace(/\.cmd$/, ''));
      const link = launcher && !windows;
      const app = Object.keys(folders).find(name => parent === normalizePath(folders[name]));
      if (!launcher && (!app || (!remove && !apps.includes(app)))) continue;
      const stat = lstatSync(file, {throwIfNoEntry: false});
      if (mcpFiles && !stat) continue;
      const contents = targets.get(file);
      if (stat) {
        if (link ? !stat.isSymbolicLink() : !stat.isFile()) throw new Error('Unmanaged path: ' + file);
        const current = link ? readlinkSync(file) : readFileSync(file, 'utf8');
        if (digest(current) !== previous[file]) throw new Error('Preserving unmanaged or edited file: ' + file);
        if (contents === current) continue;
      }
      operations.push(async () => {
        if (stat && (link || contents === undefined)) unlinkSync(file);
        if (contents === undefined) {
          delete next[file];
          return;
        }
        if (link) {
          await mkdir(bin, {recursive: true});
          symlinkSync(contents, file);
        } else {
          await writeAtomic(file, contents);
        }
        next[file] = digest(contents);
        console.log('Installed', file);
      });
    }
    if (!windows) {
      for (const launcher of commands) {
        const script = targets.get(launcher);
        accessSync(script, constants.X_OK);
      }
    }
    let installed = 0;
    try {
      for (const apply of operations) {
        await apply();
        installed++;
      }
    } finally {
      if (installed) await writeAtomic(statePath, JSON.stringify(next, null, 2) + '\n');
    }
    if (commands.size && windows) addWindowsPath(bin, initialPath);
    if (commands.size && !windows && !initialPath.split(delimiter).includes(bin)) {
      console.log('Add ' + bin + ' to PATH to use the installed commands.');
    }
  });
}

await runDirect(import.meta.url, async files => {
  if (!files.length) throw new Error('Pass the changed project MCP files.');
  const home = homedir();
  await installAgents({
    home, repo: resolve(import.meta.dirname, '../..'), bin: join(home, '.local', 'bin'),
    apps: ['claude', 'agy'], mcpFiles: new Set(files.map(file => normalizePath(realpathSync(file)))),
  });
});
