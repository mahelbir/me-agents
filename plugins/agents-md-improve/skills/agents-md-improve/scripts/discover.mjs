#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const legacyMarkerPrefix = '<!-- CLAUDE.md is a symlink.';
const canonicalNames = new Map(
  ['AGENTS.md', 'CLAUDE.md', 'AGENTS.local.md', 'CLAUDE.local.md'].map((canonicalName) => [
    canonicalName.toLowerCase(),
    canonicalName,
  ]),
);
const instructionPathspecs = [...canonicalNames.keys()].map((lowerName) => `:(glob,icase)**/${lowerName}`);
const agentDirectoryNames = new Set(['.claude', '.agents']);
const dependencyDirectoryNames = new Set([
  'node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out',
  'target', 'coverage', '__pycache__', 'venv', 'env', '.venv', '.tox',
  '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.parcel-cache',
  '.yarn', '.pnpm-store', '.gradle', '.mypy_cache', '.pytest_cache',
  '.ruff_cache', '.terraform',
]);
const repositoryMarkerName = '.git';
const skillMarkerName = 'SKILL.md';
const skipReasons = {
  nestedRepository: 'nested repository or worktree',
  gitIgnored: 'git-ignored directory',
  dependency: 'dependency or build directory',
  skill: 'skill directory',
};
const usageText = 'usage: discover.mjs [-h] [--root ROOT] [paths ...]';
const helpText = `${usageText}

positional arguments:
  paths

options:
  -h, --help   show this help message and exit
  --root ROOT
`;

function runGit(projectRoot, gitArguments, { stdinText, allowedExitCodes = [0] } = {}) {
  const gitProcess = spawnSync('git', ['-C', projectRoot, ...gitArguments], {
    input: stdinText,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    windowsHide: true,
  });
  if (gitProcess.error || !allowedExitCodes.includes(gitProcess.status)) return undefined;
  return gitProcess.stdout;
}

function readGitToplevel(directoryPath) {
  return runGit(directoryPath, ['rev-parse', '--show-toplevel'])?.trim() || undefined;
}

function listGitMatches(projectRoot, gitFlags) {
  const gitOutput = runGit(projectRoot, ['ls-files', '-z', ...gitFlags, '--', ...instructionPathspecs]);
  if (gitOutput === undefined) return undefined;
  return gitOutput.split('\0').filter((matchPath) => matchPath && !matchPath.endsWith('/'));
}

function compareText(leftText, rightText) {
  if (leftText < rightText) return -1;
  return leftText > rightText ? 1 : 0;
}

function toSlashPath(filePath) {
  return filePath.split(sep).join('/');
}

function isEntryPresent(entryPath) {
  try {
    lstatSync(entryPath);
    return true;
  } catch {
    return false;
  }
}

function isSymbolicLinkEntry(entryPath) {
  try {
    return lstatSync(entryPath).isSymbolicLink();
  } catch {
    return false;
  }
}

function resolveRealPath(filePath, visitedLinkPaths = new Set()) {
  const absolutePath = resolve(filePath);
  try {
    return realpathSync(absolutePath);
  } catch {
    const parentPath = dirname(absolutePath);
    if (parentPath === absolutePath) return absolutePath;
    const linkPath = join(resolveRealPath(parentPath, visitedLinkPaths), basename(absolutePath));
    if (visitedLinkPaths.has(linkPath)) return linkPath;
    let linkTarget;
    try {
      linkTarget = readlinkSync(linkPath);
    } catch {
      return linkPath;
    }
    visitedLinkPaths.add(linkPath);
    return resolveRealPath(resolve(dirname(linkPath), linkTarget), visitedLinkPaths);
  }
}

function listAncestorDirectories(relativePath) {
  const pathParts = relativePath.split('/').slice(0, -1);
  return pathParts.map((_, partIndex) => pathParts.slice(0, partIndex + 1).join('/'));
}

function findIgnoredDirectories(projectRoot, hiddenPaths) {
  const ancestorDirectories = [...new Set(hiddenPaths.flatMap(listAncestorDirectories))].sort(compareText);
  if (ancestorDirectories.length === 0) return new Set();
  const gitOutput = runGit(projectRoot, ['check-ignore', '-z', '--stdin'], {
    stdinText: ancestorDirectories.map((directoryPath) => `${directoryPath}/\0`).join(''),
    allowedExitCodes: [0, 1],
  });
  if (gitOutput === undefined) return new Set();
  return new Set(
    gitOutput
      .split('\0')
      .filter(Boolean)
      .map((ignoredPath) => ignoredPath.replace(/\/+$/, '')),
  );
}

function isInAgentDirectory(directoryPath) {
  return directoryPath.split('/').some((pathPart) => agentDirectoryNames.has(pathPart.toLowerCase()));
}

function findIgnoreRoot(relativePath, ignoredDirectories) {
  return listAncestorDirectories(relativePath).find((directoryPath) => ignoredDirectories.has(directoryPath));
}

function findDependencyRoot(relativePath) {
  return listAncestorDirectories(relativePath).find((directoryPath) =>
    dependencyDirectoryNames.has(posix.basename(directoryPath).toLowerCase()),
  );
}

function findMarkedRoot(relativePath, projectRoot, markerName) {
  return listAncestorDirectories(relativePath).find((directoryPath) =>
    isEntryPresent(join(projectRoot, directoryPath, markerName)),
  );
}

function findPathSkip(relativePath, projectRoot, ignoredDirectories) {
  const repositoryDirectory = findMarkedRoot(relativePath, projectRoot, repositoryMarkerName);
  if (repositoryDirectory) return { skippedDirectory: repositoryDirectory, skipReason: skipReasons.nestedRepository };
  const ignoredDirectory = findIgnoreRoot(relativePath, ignoredDirectories);
  if (ignoredDirectory && !isInAgentDirectory(ignoredDirectory)) {
    return { skippedDirectory: ignoredDirectory, skipReason: skipReasons.gitIgnored };
  }
  const dependencyDirectory = findDependencyRoot(relativePath);
  if (dependencyDirectory) return { skippedDirectory: dependencyDirectory, skipReason: skipReasons.dependency };
  const skillDirectory = findMarkedRoot(relativePath, projectRoot, skillMarkerName);
  if (skillDirectory) return { skippedDirectory: skillDirectory, skipReason: skipReasons.skill };
  return undefined;
}

function discoverByGit(projectRoot) {
  const visiblePaths = listGitMatches(projectRoot, ['--cached', '--others', '--exclude-standard']);
  const hiddenPaths = listGitMatches(projectRoot, ['--others', '--ignored', '--exclude-standard']);
  if (visiblePaths === undefined || hiddenPaths === undefined) return undefined;
  const ignoredDirectories = findIgnoredDirectories(projectRoot, hiddenPaths);
  const candidatePaths = [
    ...visiblePaths.map((relativePath) => [relativePath, new Set()]),
    ...hiddenPaths.map((relativePath) => [relativePath, ignoredDirectories]),
  ];
  const foundPaths = [];
  const skippedGroups = new Map();
  for (const [relativePath, candidateIgnoredDirectories] of candidatePaths) {
    if (foundPaths.includes(relativePath) || !isEntryPresent(join(projectRoot, relativePath))) continue;
    const pathSkip = findPathSkip(relativePath, projectRoot, candidateIgnoredDirectories);
    if (!pathSkip) {
      foundPaths.push(relativePath);
      continue;
    }
    const skipGroupKey = `${pathSkip.skippedDirectory}\0${pathSkip.skipReason}`;
    if (!skippedGroups.has(skipGroupKey)) skippedGroups.set(skipGroupKey, { ...pathSkip, skippedPaths: [] });
    skippedGroups.get(skipGroupKey).skippedPaths.push(relativePath);
  }
  return { foundPaths, skippedGroups: [...skippedGroups.values()] };
}

function isWalkableDirectory(parentPath, directoryName) {
  if (directoryName === repositoryMarkerName || dependencyDirectoryNames.has(directoryName.toLowerCase())) return false;
  return ![repositoryMarkerName, skillMarkerName].some((markerName) =>
    isEntryPresent(join(parentPath, directoryName, markerName)),
  );
}

function isDirectoryEntry(directoryEntry, entryPath) {
  if (!directoryEntry.isSymbolicLink()) return directoryEntry.isDirectory();
  try {
    return statSync(entryPath).isDirectory();
  } catch {
    return false;
  }
}

function discoverByWalk(projectRoot) {
  const foundPaths = [];
  const pendingDirectories = [projectRoot];
  while (pendingDirectories.length > 0) {
    const directoryPath = pendingDirectories.pop();
    let directoryEntries;
    try {
      directoryEntries = readdirSync(directoryPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const directoryEntry of directoryEntries) {
      const entryPath = join(directoryPath, directoryEntry.name);
      if (!isDirectoryEntry(directoryEntry, entryPath)) {
        if (canonicalNames.has(directoryEntry.name.toLowerCase())) {
          foundPaths.push(toSlashPath(relative(projectRoot, entryPath)));
        }
      } else if (!directoryEntry.isSymbolicLink() && isWalkableDirectory(directoryPath, directoryEntry.name)) {
        pendingDirectories.push(entryPath);
      }
    }
  }
  return { foundPaths, skippedGroups: [] };
}

function compareInstructionPaths(leftPath, rightPath) {
  const depthDifference = leftPath.split('/').length - rightPath.split('/').length;
  return depthDifference || compareText(leftPath.toLowerCase(), rightPath.toLowerCase());
}

function discoverInstructionFiles(projectRoot) {
  const discovery = discoverByGit(projectRoot) ?? discoverByWalk(projectRoot);
  discovery.foundPaths.sort(compareInstructionPaths);
  return discovery;
}

function findCanonicalName(relativePath) {
  const fileName = posix.basename(relativePath);
  const canonicalName = canonicalNames.get(fileName.toLowerCase());
  return canonicalName === fileName ? undefined : canonicalName;
}

function hasLegacyMarker(realPath) {
  return readFileSync(realPath, 'utf8').startsWith(legacyMarkerPrefix);
}

function groupByRealPath(relativePaths, projectRoot) {
  const realPathLinks = new Map();
  const pathProblems = [];
  for (const relativePath of relativePaths) {
    const linkPath = resolve(projectRoot, relativePath);
    if (!isEntryPresent(linkPath)) {
      pathProblems.push({ relativePath, problemText: 'NOT FOUND' });
      continue;
    }
    const realPath = resolveRealPath(linkPath);
    if (!existsSync(realPath)) {
      pathProblems.push({ relativePath, problemText: `BROKEN SYMLINK: points at missing ${realPath}` });
      continue;
    }
    if (!realPathLinks.has(realPath)) realPathLinks.set(realPath, []);
    if (isSymbolicLinkEntry(linkPath)) realPathLinks.get(realPath).push(relativePath);
  }
  return { realPathLinks, pathProblems };
}

function formatFileReport(realPath, symlinkPaths, projectRoot) {
  const relativePath = toSlashPath(relative(projectRoot, realPath));
  const reportLines = [relativePath, `  EDIT TARGET: ${realPath}`];
  if (symlinkPaths.length > 0) reportLines.push(`  SYMLINKS: ${symlinkPaths.join(', ')}`);
  for (const namedPath of [relativePath, ...symlinkPaths]) {
    const canonicalName = findCanonicalName(namedPath);
    if (canonicalName) reportLines.push(`  NAME CASE: ${namedPath} (canonical ${canonicalName})`);
  }
  if (hasLegacyMarker(realPath)) reportLines.push('  LEGACY MARKER: line 1');
  reportLines.push('');
  return reportLines;
}

function main() {
  let commandLine;
  try {
    commandLine = parseArgs({
      options: { root: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    process.stderr.write(`${usageText}\ndiscover.mjs: error: ${error.message}\n`);
    return 2;
  }
  if (commandLine.values.help) {
    process.stdout.write(helpText);
    return 0;
  }

  const workingDirectory = process.cwd();
  const projectRoot = resolveRealPath(
    commandLine.values.root || readGitToplevel(workingDirectory) || workingDirectory,
  );
  const discovery =
    commandLine.positionals.length > 0
      ? {
          foundPaths: commandLine.positionals.map((commandPath) =>
            toSlashPath(relative(projectRoot, resolve(commandPath))),
          ),
          skippedGroups: [],
        }
      : discoverInstructionFiles(projectRoot);
  const { realPathLinks, pathProblems } = groupByRealPath(discovery.foundPaths, projectRoot);

  const reportLines = [`PROJECT ROOT: ${projectRoot}`, `FOUND ${realPathLinks.size} file(s)`, ''];
  for (const [realPath, symlinkPaths] of realPathLinks) {
    reportLines.push(...formatFileReport(realPath, symlinkPaths, projectRoot));
  }
  for (const { relativePath, problemText } of pathProblems) {
    reportLines.push(relativePath, `  ${problemText}`, '');
  }
  discovery.skippedGroups.sort((leftGroup, rightGroup) =>
    compareText(leftGroup.skippedDirectory.toLowerCase(), rightGroup.skippedDirectory.toLowerCase()),
  );
  for (const { skippedDirectory, skipReason, skippedPaths } of discovery.skippedGroups) {
    reportLines.push(`${skippedDirectory}/`, `  SKIPPED: ${skippedPaths.length} file(s), ${skipReason}`, '');
  }
  if (realPathLinks.size === 0) reportLines.push('NO INSTRUCTION FILE FOUND');
  process.stdout.write(`${reportLines.join('\n')}\n`);

  if (realPathLinks.size === 0) return 1;
  return pathProblems.length > 0 ? 1 : 0;
}

process.exitCode = main();
