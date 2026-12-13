#!/usr/bin/env node
// Agents: to use this script, run `node install.mjs --help` instead of reading this file.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const isWindows = process.platform === 'win32';
const packageName = 'rea-agents';
const serverName = 'rea';
const skillName = 'reverse-engineer-anything';
const hopperLauncherPath = join('Applications', 'Hopper Disassembler.app', 'Contents', 'MacOS', 'hopper');
const serverSettings = [
  {
    settingName: 'GHIDRA_INSTALL_DIR',
    settingPaths: ['/opt/homebrew/opt/ghidra/libexec', '/usr/local/opt/ghidra/libexec'],
    settingMissingNote: 'Ghidra not found. If you have it, set GHIDRA_INSTALL_DIR to its folder and run this again.',
  },
  { settingName: 'HOPPER_LAUNCHER_PATH', settingPaths: [join('/', hopperLauncherPath), join(homedir(), hopperLauncherPath)] },
  { settingName: 'JAVA_HOME', settingPaths: [] },
];

const usageText = `rea: add the reverse engineering skill and MCP server of ${packageName} to one project.
Needs npm, tar and a Node.js version that ${packageName} supports: 22, 24 or 26, kept up to date.

Usage:
  node install.mjs [<project-folder>]   Default: the current folder. Run it again to update.
  node install.mjs --help

What it does:
  1. Downloads the latest ${packageName} from npm and takes the two parts below from it. It runs
     nothing from the package.
  2. Copies the ${skillName} skill to .agents/skills, for Codex, OpenCode and
     Antigravity, and to .claude/skills, for Claude Code. One copy serves both when .claude/skills
     links to .agents/skills.
  3. Sets the "${serverName}" server in .mcp.json, pinned to that version, and leaves the other servers alone.
     Only Claude Code reads that file; in the other apps the skill falls back to the command line.
     The saved paths are this machine's, so think twice before you commit the file.

Environment, saved in the server entry:
  GHIDRA_INSTALL_DIR     Ghidra folder. Default: the Homebrew one, when it exists
  HOPPER_LAUNCHER_PATH   Hopper launcher. Default: the one in an Applications folder, when it exists
  JAVA_HOME              JDK folder. Default: not saved

Exit codes:
  0  Done.
  1  Bad option, missing folder, unreadable .mcp.json or a failed download. The project stays unchanged.`;

class CliError extends Error {}

function readProjectPath(argumentTexts) {
  let parsedArguments;
  try {
    parsedArguments = parseArgs({ args: argumentTexts, allowPositionals: true, options: { help: { type: 'boolean', short: 'h' } } });
  } catch (error) {
    throw new CliError(`${error.message}\n\n${usageText}`);
  }
  if (parsedArguments.values.help) return null;
  if (parsedArguments.positionals.length > 1) throw new CliError(`give one project folder\n\n${usageText}`);
  const projectPath = resolve(parsedArguments.positionals[0] ?? '.');
  if (!statSync(projectPath, { throwIfNoEntry: false })?.isDirectory()) throw new CliError(`folder not found: ${projectPath}`);
  return projectPath;
}

function readMcpConfig(mcpConfigPath) {
  if (!existsSync(mcpConfigPath)) return {};
  try {
    return JSON.parse(readFileSync(mcpConfigPath, 'utf8'));
  } catch (error) {
    throw new CliError(`cannot read ${mcpConfigPath}: ${error.message}`);
  }
}

function runTool(toolCommand, toolArguments, workingPath) {
  const toolRun = spawnSync(toolCommand, toolArguments, { cwd: workingPath, shell: isWindows, encoding: 'utf8' });
  if (toolRun.status !== 0) throw new CliError(`${toolCommand} ${toolArguments[0]} failed: ${(toolRun.error?.message ?? toolRun.stderr).trim()}`);
}

function downloadPackage(downloadPath) {
  runTool('npm', ['pack', `${packageName}@latest`, '--silent'], downloadPath);
  const archiveName = readdirSync(downloadPath).find((fileName) => fileName.endsWith('.tgz'));
  runTool('tar', ['-xzf', archiveName, 'package/mcp.json', `package/skills/${skillName}`], downloadPath);
  const packagePath = join(downloadPath, 'package');
  const packageServer = readMcpConfig(join(packagePath, 'mcp.json')).mcpServers?.[serverName];
  const packageSkillPath = join(packagePath, 'skills', skillName);
  if (!packageServer?.command || !existsSync(join(packageSkillPath, 'SKILL.md'))) {
    throw new CliError(`${packageName} changed: its mcp.json or ${skillName} skill is not where this script expects it`);
  }
  return { packageServer, packageSkillPath };
}

function findServerSettings() {
  return Object.fromEntries(
    serverSettings
      .map(({ settingName, settingPaths }) => [settingName, process.env[settingName] || settingPaths.find((settingPath) => existsSync(settingPath))])
      .filter(([, settingValue]) => settingValue),
  );
}

function installSkill(projectPath, packageSkillPath) {
  const installedSkillPaths = [];
  for (const skillsFolder of ['.agents/skills', '.claude/skills']) {
    const skillPath = join(projectPath, skillsFolder, skillName);
    mkdirSync(join(projectPath, skillsFolder), { recursive: true });
    if (existsSync(skillPath) && installedSkillPaths.includes(realpathSync(skillPath))) {
      console.log(`skill   ${skillsFolder}/${skillName} (linked)`);
      continue;
    }
    rmSync(skillPath, { recursive: true, force: true });
    cpSync(packageSkillPath, skillPath, { recursive: true });
    installedSkillPaths.push(realpathSync(skillPath));
    console.log(`skill   ${skillsFolder}/${skillName}`);
  }
}

function installProject(projectPath) {
  const mcpConfigPath = join(projectPath, '.mcp.json');
  const mcpConfig = readMcpConfig(mcpConfigPath);
  const downloadPath = mkdtempSync(join(tmpdir(), 'rea-install-'));
  try {
    const { packageServer, packageSkillPath } = downloadPackage(downloadPath);
    const serverEnvironment = findServerSettings();
    const serverEntry = { ...packageServer, env: { ...packageServer.env, ...serverEnvironment } };
    installSkill(projectPath, packageSkillPath);
    writeFileSync(mcpConfigPath, `${JSON.stringify({ ...mcpConfig, mcpServers: { ...mcpConfig.mcpServers, [serverName]: serverEntry } }, null, 2)}\n`);
    console.log(`server  .mcp.json, ${[serverEntry.command, ...(serverEntry.args ?? [])].join(' ')}`);
    for (const { settingName, settingMissingNote } of serverSettings) {
      if (serverEnvironment[settingName]) console.log(`setting ${settingName}=${serverEnvironment[settingName]}`);
      else if (settingMissingNote) console.log(`note    ${settingMissingNote}`);
    }
    console.log(`done    ${projectPath}`);
  } finally {
    rmSync(downloadPath, { recursive: true, force: true });
  }
}

try {
  const projectPath = readProjectPath(process.argv.slice(2));
  if (projectPath) installProject(projectPath);
  else console.log(usageText);
} catch (error) {
  if (!(error instanceof CliError)) throw error;
  console.error(`rea: ${error.message}`);
  process.exitCode = 1;
}
