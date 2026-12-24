import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, posix, resolve, sep } from 'node:path';
import { readComposeVolumeSources } from './compose-file.mjs';
import { normalizeLocalFolder } from './local-folders.mjs';

const walkSkippedNames = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'vendor',
  'target',
  'dist',
  'build',
  'out',
  'bin',
  'obj',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  '.nuxt',
  '.gradle',
  '.cache',
  'coverage',
  'Pods',
  'DerivedData',
]);
const walkDepthLimit = 6;
const walkPathLimit = 50_000;
const dockerfilePattern = /(^Dockerfile(\..+)?$)|(\.dockerfile$)/i;
const composeFilePattern = /^(docker-)?compose(\..+)?\.ya?ml$/i;
const nestedIgnoreFileNames = new Set(['.gitignore', '.dockerignore', '.prettierignore']);

export function runGit(gitArguments, workingDirectory) {
  try {
    return execFileSync('git', gitArguments, {
      cwd: workingDirectory,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return undefined;
  }
}

export function findProjectRoot(startDirectory) {
  return runGit(['rev-parse', '--show-toplevel'], startDirectory)?.trim() || resolve(startDirectory);
}

export function listProjectPaths(projectRoot) {
  const gitOutput = runGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], projectRoot);
  if (gitOutput !== undefined) return { projectPaths: gitOutput.split('\0').filter(Boolean), isGitRepository: true };
  return { projectPaths: walkProjectPaths(projectRoot), isGitRepository: false };
}

function walkProjectPaths(projectRoot) {
  const projectPaths = [];
  const pendingDirectories = [{ directoryPath: projectRoot, depth: 0 }];
  while (pendingDirectories.length > 0 && projectPaths.length < walkPathLimit) {
    const { directoryPath, depth } = pendingDirectories.shift();
    let directoryEntries;
    try {
      directoryEntries = readdirSync(directoryPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const directoryEntry of directoryEntries.sort((left, right) => left.name.localeCompare(right.name))) {
      const entryPath = join(directoryPath, directoryEntry.name);
      if (directoryEntry.isDirectory()) {
        if (!walkSkippedNames.has(directoryEntry.name) && depth < walkDepthLimit) {
          pendingDirectories.push({ directoryPath: entryPath, depth: depth + 1 });
        }
      } else {
        projectPaths.push(entryPath.slice(projectRoot.length + 1).split(sep).join('/'));
      }
    }
  }
  return projectPaths;
}

function indexProjectPaths(projectPaths) {
  const fileNames = new Set();
  const directoryNames = new Set();
  const extensionCounts = new Map();
  for (const projectPath of projectPaths) {
    const pathSegments = projectPath.split('/');
    fileNames.add(pathSegments.at(-1));
    pathSegments.slice(0, -1).forEach((segment) => directoryNames.add(segment));
    const pathExtensions = new Set(pathSegments.map((segment) => extname(segment).toLowerCase()).filter(Boolean));
    for (const pathExtension of pathExtensions) {
      extensionCounts.set(pathExtension, (extensionCounts.get(pathExtension) ?? 0) + 1);
    }
  }
  return { pathSet: new Set(projectPaths), fileNames, directoryNames, extensionCounts };
}

function findRuleEvidence(detectRule, pathIndex, projectRoot) {
  const matchedFile = detectRule.files?.find((fileName) => pathIndex.fileNames.has(fileName));
  if (matchedFile) return matchedFile;
  const matchedPath = detectRule.paths?.find(
    (rulePath) => pathIndex.pathSet.has(rulePath) || existsSync(join(projectRoot, rulePath)),
  );
  if (matchedPath) return matchedPath;
  const matchedDirectory = detectRule.dirs?.find(
    (directoryName) => pathIndex.directoryNames.has(directoryName) || existsSync(join(projectRoot, directoryName)),
  );
  if (matchedDirectory) return `${matchedDirectory}/`;
  const extensionMinCount = detectRule.extensionMinCount ?? 1;
  const matchedExtension = detectRule.extensions?.find(
    (ruleExtension) => (pathIndex.extensionCounts.get(ruleExtension) ?? 0) >= extensionMinCount,
  );
  if (matchedExtension) return `${pathIndex.extensionCounts.get(matchedExtension)}x${matchedExtension}`;
  return undefined;
}

function readPackageManifest(projectRoot) {
  try {
    return JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8')) ?? {};
  } catch {
    return {};
  }
}

function findPrettierMatch(prettierRule, pathIndex, projectRoot) {
  const packageManifest = readPackageManifest(projectRoot);
  const versionRange = packageManifest.devDependencies?.prettier ?? packageManifest.dependencies?.prettier ?? null;
  const manifestEvidence = versionRange !== null || packageManifest.prettier !== undefined ? 'package.json' : null;
  return { evidence: findRuleEvidence(prettierRule, pathIndex, projectRoot) ?? manifestEvidence, versionRange };
}

function readProjectText(projectRoot, projectPath) {
  try {
    return readFileSync(join(projectRoot, projectPath), 'utf8');
  } catch {
    return '';
  }
}

function listCommittedPaths(projectRoot, projectPaths) {
  const trackedPaths = runGit(['ls-files', '-z', '--cached'], projectRoot)?.split('\0').filter(Boolean) ?? [];
  return trackedPaths.length > 0 ? trackedPaths : projectPaths;
}

function findVolumeFolder(projectRoot, volumePath, committedPaths) {
  const volumeFolder = normalizeLocalFolder(volumePath);
  if (volumeFolder === undefined || statSync(join(projectRoot, volumeFolder), { throwIfNoEntry: false })?.isFile()) return undefined;
  const pathSegments = volumeFolder.split('/');
  if (pathSegments.some((segment) => walkSkippedNames.has(segment))) return undefined;
  return pathSegments
    .map((_, index) => pathSegments.slice(0, index + 1).join('/'))
    .find((folderPath) => !committedPaths.some((filePath) => filePath === folderPath || filePath.startsWith(`${folderPath}/`)));
}

function findVolumeMatches(projectRoot, projectPaths, composeFilePaths) {
  const committedPaths = listCommittedPaths(projectRoot, projectPaths);
  const evidenceByFolder = new Map();
  for (const composeFilePath of composeFilePaths) {
    for (const volumeSource of readComposeVolumeSources(readProjectText(projectRoot, composeFilePath))) {
      const volumePath = posix.join(posix.dirname(composeFilePath), volumeSource);
      const volumeFolder = findVolumeFolder(projectRoot, volumePath, committedPaths);
      if (volumeFolder !== undefined && !evidenceByFolder.has(volumeFolder)) evidenceByFolder.set(volumeFolder, composeFilePath);
    }
  }
  return [...evidenceByFolder].map(([volumeFolder, composeFilePath]) => ({ key: `/${volumeFolder}`, evidence: composeFilePath }));
}

export function scanProject(projectRoot, detectConfig) {
  const { projectPaths, isGitRepository } = listProjectPaths(projectRoot);
  const pathIndex = indexProjectPaths(projectPaths);
  const languageMatches = detectConfig.languageRules
    .map((detectRule) => ({ key: detectRule.key, evidence: findRuleEvidence(detectRule, pathIndex, projectRoot) }))
    .filter((languageMatch) => languageMatch.evidence !== undefined);
  const ideMatches = detectConfig.ideRules.map((detectRule) => ({
    key: detectRule.key,
    isSuggested: detectRule.isSuggested === true,
    evidence: findRuleEvidence(detectRule, pathIndex, projectRoot),
  }));
  const agentMatches = detectConfig.agentRules.map((detectRule) => ({
    key: detectRule.key,
    evidence: findRuleEvidence(detectRule, pathIndex, projectRoot),
  }));
  const dockerfilePaths = projectPaths.filter((projectPath) => {
    const fileName = projectPath.split('/').at(-1);
    return dockerfilePattern.test(fileName) && !fileName.endsWith('.dockerignore');
  });
  const composeFilePaths = projectPaths.filter((projectPath) => composeFilePattern.test(projectPath.split('/').at(-1)));
  const localFolderMatches = [
    ...detectConfig.localFolderRules.map((detectRule) => ({
      key: detectRule.key,
      evidence: findRuleEvidence(detectRule, pathIndex, projectRoot),
    })),
    ...findVolumeMatches(projectRoot, projectPaths, composeFilePaths),
  ];
  const nestedIgnorePaths = projectPaths.filter(
    (projectPath) => projectPath.includes('/') && nestedIgnoreFileNames.has(projectPath.split('/').at(-1)),
  );
  return {
    projectRoot,
    isGitRepository,
    pathCount: projectPaths.length,
    languageMatches,
    ideMatches,
    agentMatches,
    localFolderMatches,
    prettierMatch: findPrettierMatch(detectConfig.prettierRule, pathIndex, projectRoot),
    dockerfilePaths,
    composeFilePaths,
    nestedIgnorePaths,
  };
}
