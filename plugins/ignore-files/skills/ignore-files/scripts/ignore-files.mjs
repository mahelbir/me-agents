#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readKeyCategory, resolveTemplateKeys, buildIgnoreFiles, buildPrettierignoreFile } from './lib/build.mjs';
import { loadSkillData } from './lib/skill-data.mjs';
import { parseIgnoreFile } from './lib/ignore-file.mjs';
import { cleanIgnoreLines } from './lib/lines.mjs';
import { hasLocalFolderLine, normalizeLocalFolder } from './lib/local-folders.mjs';
import { findProjectRoot, runGit, scanProject } from './lib/project.mjs';
import { createTemplateCatalog, fetchGithubTemplates, loadToptalTemplates } from './lib/templates.mjs';

const usageText = `Usage:
  node ignore-files.mjs plan [--root <dir>]
  node ignore-files.mjs preview --target <targets> --ide <keys|none> --agents <keys|all|none> --local-folders <folders|none> [--add <keys>] [--remove <keys>] [--root <dir>]
  node ignore-files.mjs apply --target <targets> --ide <keys|none> --agents <keys|all|none> --local-folders <folders|none> [--add <keys>] [--remove <keys>] [--root <dir>] [--out <dir>]

  <targets> is one or more of git, docker and prettier, joined with commas.
  <folders> is one or more folder paths that never leave this machine, joined with commas;
  /data is the one in the project root, data is every folder of that name.
  --ide, --agents and --local-folders are required unless the target is prettier alone.`;
const reportLineLimit = 20;
const trackedPathLimit = 50;
const ignoreFileNames = { gitignore: '.gitignore', dockerignore: '.dockerignore', prettierignore: '.prettierignore' };
const targetFileNames = { git: 'gitignore', docker: 'dockerignore', prettier: 'prettierignore' };
const gitignoreUnawarePrettierPattern = /^[\^~=v]*[0-2]\b/;

function readOptionalText(filePath) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

function parseListOption(optionText) {
  if (optionText === undefined || optionText.trim().toLowerCase() === 'none') return [];
  return optionText
    .split(',')
    .map((optionEntry) => optionEntry.trim())
    .filter(Boolean);
}

function parseKeyOption(optionText) {
  return parseListOption(optionText).map((templateKey) => templateKey.toLowerCase());
}

function parseLocalFolderOption(optionText) {
  const folderTexts = parseListOption(optionText);
  const invalidTexts = folderTexts.filter((folderText) => normalizeLocalFolder(folderText) === undefined);
  if (invalidTexts.length > 0) {
    throw new UsageError(`--local-folders got something that is not a folder path inside the project: ${invalidTexts.join(', ')}`);
  }
  return [...new Set(folderTexts.map(normalizeLocalFolder))];
}

function parseTargetOption(targetText) {
  const requestedTargets = parseKeyOption(targetText);
  const unknownTargets = requestedTargets.filter((targetName) => !Object.hasOwn(targetFileNames, targetName));
  if (unknownTargets.length > 0) throw new UsageError(`unknown --target: ${unknownTargets.join(', ')}`);
  if (requestedTargets.length === 0) throw new UsageError('--target is required: pass git, docker, prettier or a comma list of them');
  return Object.keys(targetFileNames).filter((targetName) => requestedTargets.includes(targetName));
}

function readExistingTexts(projectRoot) {
  return Object.fromEntries(
    Object.entries(ignoreFileNames).map(([fileName, filePath]) => [fileName, readOptionalText(join(projectRoot, filePath))]),
  );
}

function buildLocalFolderOptions(localFolderMatches, parsedFiles) {
  const previousFolders = parsedFiles.flatMap((parsedFile) => parsedFile.localFolders);
  const writtenLines = parsedFiles.flatMap((parsedFile) => [
    ...(parsedFile.projectLines ?? []),
    ...parsedFile.overrideLines,
    ...parsedFile.candidateLines,
  ]);
  const localFolders = new Set([...localFolderMatches.map((folderMatch) => folderMatch.key), ...previousFolders]);
  return [...localFolders].map((localFolder) => ({
    key: localFolder,
    evidence: localFolderMatches.find((folderMatch) => folderMatch.key === localFolder)?.evidence ?? null,
    isPrevious: previousFolders.includes(localFolder) || hasLocalFolderLine(writtenLines, localFolder),
  }));
}

function buildPlanReport(projectRoot, skillData) {
  const { detectConfig } = skillData;
  const projectScan = scanProject(projectRoot, detectConfig);
  const existingTexts = readExistingTexts(projectRoot);
  const gitignoreParsed = parseIgnoreFile(existingTexts.gitignore);
  const dockerignoreParsed = parseIgnoreFile(existingTexts.dockerignore);
  const previousKeys = [...new Set([...gitignoreParsed.previousKeys, ...dockerignoreParsed.previousKeys])];
  const detectedKeys = projectScan.languageMatches.map((languageMatch) => languageMatch.key);
  const ideKeys = new Set([
    ...projectScan.ideMatches.filter((ideMatch) => ideMatch.isSuggested || ideMatch.evidence).map((ideMatch) => ideMatch.key),
    ...previousKeys.filter((templateKey) => readKeyCategory(templateKey, detectConfig) === 'ide'),
  ]);
  const ideOptions = [...ideKeys].map((templateKey) => {
    const ideMatch = projectScan.ideMatches.find((match) => match.key === templateKey);
    return {
      key: templateKey,
      isSuggested: ideMatch?.isSuggested === true,
      evidence: ideMatch?.evidence ?? null,
      isPrevious: previousKeys.includes(templateKey),
    };
  });
  const agentOptions = projectScan.agentMatches.map((agentMatch) => ({
    key: agentMatch.key,
    lines: skillData.agentWorkLists[agentMatch.key],
    evidence: agentMatch.evidence ?? null,
    isPrevious: previousKeys.includes(agentMatch.key),
  }));
  return {
    root: projectRoot,
    isGitRepository: projectScan.isGitRepository,
    pathCount: projectScan.pathCount,
    files: {
      gitignore: gitignoreParsed.fileState,
      dockerignore: dockerignoreParsed.fileState,
      prettierignore: parseIgnoreFile(existingTexts.prettierignore).fileState,
    },
    alwaysKeys: detectConfig.alwaysKeys,
    detectedKeys: projectScan.languageMatches,
    previousKeys: previousKeys.filter(
      (templateKey) =>
        !detectConfig.alwaysKeys.includes(templateKey) &&
        !detectedKeys.includes(templateKey) &&
        !['ide', 'agent'].includes(readKeyCategory(templateKey, detectConfig)),
    ),
    ideOptions,
    agentOptions,
    localFolderOptions: buildLocalFolderOptions(projectScan.localFolderMatches, [gitignoreParsed, dockerignoreParsed]),
    prettier:projectScan.prettierMatch,
    dockerfiles: projectScan.dockerfilePaths,
    composeFiles: projectScan.composeFilePaths,
    nestedIgnoreFiles: projectScan.nestedIgnorePaths,
  };
}

function compareFileLines(previousText, nextText) {
  const previousLines = previousText === undefined ? [] : cleanIgnoreLines(previousText);
  const nextLines = cleanIgnoreLines(nextText);
  const previousSet = new Set(previousLines);
  const nextSet = new Set(nextLines);
  const addedLines = [...new Set(nextLines.filter((line) => !previousSet.has(line)))];
  const removedLines = [...new Set(previousLines.filter((line) => !nextSet.has(line)))];
  const fileStatus = previousText === undefined ? 'create' : previousText === nextText ? 'unchanged' : 'update';
  const lineComparison = { fileStatus, addedCount: addedLines.length, removedCount: removedLines.length };
  if (fileStatus !== 'update') return lineComparison;
  return { ...lineComparison, added: addedLines.slice(0, reportLineLimit), removed: removedLines.slice(0, reportLineLimit) };
}

function findTrackedIgnoredPaths(projectRoot, ignoreFileText) {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'ignore-files-'));
  const excludeFilePath = join(temporaryDirectory, 'exclude');
  try {
    writeFileSync(excludeFilePath, ignoreFileText);
    const gitOutput = runGit(['ls-files', '-z', '--cached', '--ignored', `--exclude-from=${excludeFilePath}`], projectRoot);
    return gitOutput?.split('\0').filter(Boolean) ?? [];
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function quoteShellPath(filePath) {
  return /^[\w./@+-]+$/.test(filePath) ? filePath : `'${filePath.replaceAll("'", "'\\''")}'`;
}

async function buildTemplateFiles({ projectRoot, options, projectScan, existingTexts, skillData }) {
  if (options.ide === undefined) throw new UsageError('--ide is required: pass the chosen IDE keys, or none');
  if (options.agents === undefined) throw new UsageError('--agents is required: pass the chosen AI work keys, or none');
  if (options['local-folders'] === undefined) {
    throw new UsageError('--local-folders is required: pass the chosen local folders, or none');
  }
  const localFolders = parseLocalFolderOption(options['local-folders']);

  const previousKeys = [
    ...new Set([
      ...parseIgnoreFile(existingTexts.gitignore).previousKeys,
      ...parseIgnoreFile(existingTexts.dockerignore).previousKeys,
    ]),
  ];
  const githubTemplates = await fetchGithubTemplates();
  const templateCatalog = createTemplateCatalog({
    githubTemplates,
    ...loadToptalTemplates(),
    templatePatches: skillData.templatePatches,
    agentWorkLists: skillData.agentWorkLists,
  });
  const keyResolution = resolveTemplateKeys({
    projectScan,
    previousKeys,
    ideKeys: parseKeyOption(options.ide),
    agentKeys: parseKeyOption(options.agents),
    addedKeys: parseKeyOption(options.add),
    removedKeys: parseKeyOption(options.remove),
    skillData,
    templateCatalog,
  });
  if (keyResolution.unknownKeys.length > 0) {
    const suggestionText = keyResolution.unknownKeys
      .map((templateKey) => `${templateKey} (try: ${templateCatalog.suggestTemplateKeys(templateKey).join(', ') || 'none'})`)
      .join('; ');
    throw new UsageError(`unknown template keys: ${suggestionText}`);
  }

  const dockerfiles = projectScan.dockerfilePaths.map((dockerfilePath) => ({
    dockerfilePath,
    dockerfileText: readOptionalText(join(projectRoot, dockerfilePath)) ?? '',
  }));
  const templateFiles = buildIgnoreFiles({
    templateKeys: keyResolution.templateKeys,
    detectedAgentKeys: projectScan.agentMatches.filter((agentMatch) => agentMatch.evidence).map((agentMatch) => agentMatch.key),
    localFolders,
    existingTexts,
    dockerfiles,
    skillData,
    templateCatalog,
  });
  return { keyResolution, templateFiles };
}

async function buildChangeReport(projectRoot, options, skillData) {
  const targetNames = parseTargetOption(options.target);
  const fileNames = targetNames.map((targetName) => targetFileNames[targetName]);
  const projectScan = scanProject(projectRoot, skillData.detectConfig);
  const existingTexts = readExistingTexts(projectRoot);
  const { keyResolution, templateFiles } = fileNames.some((fileName) => fileName !== 'prettierignore')
    ? await buildTemplateFiles({ projectRoot, options, projectScan, existingTexts, skillData })
    : { keyResolution: { templateKeys: [], warnings: [] }, templateFiles: {} };
  const builtFiles = {
    ...templateFiles,
    prettierignore: buildPrettierignoreFile(existingTexts.prettierignore, skillData),
  };

  const fileReports = fileNames.map((fileName) => ({
    path: ignoreFileNames[fileName],
    previousState: builtFiles[fileName].fileState,
    projectLineCount: builtFiles[fileName].projectLines.length + builtFiles[fileName].overrideLines.length,
    ...compareFileLines(existingTexts[fileName], builtFiles[fileName].text),
  }));

  const warnings = [...keyResolution.warnings];
  if (fileNames.includes('dockerignore')) {
    warnings.push(...builtFiles.secretReincludes.map((line) => `.dockerignore sends a secret into the build context: ${line}`));
    warnings.push(
      ...builtFiles.blockedCopySources.map(
        ({ dockerfilePath, copySource }) => `${dockerfilePath} copies ${copySource}, but .dockerignore keeps it out of the build context`,
      ),
    );
  }
  const { versionRange } = projectScan.prettierMatch;
  if (fileNames.includes('prettierignore') && gitignoreUnawarePrettierPattern.test(versionRange ?? '')) {
    warnings.push(`prettier ${versionRange} does not read .gitignore, so it formats every ignored file that .prettierignore leaves out`);
  }

  const changeReport = {
    root: projectRoot,
    target: targetNames.join(','),
    keys: keyResolution.templateKeys,
    files: fileReports,
    warnings,
  };
  if (fileNames.includes('dockerignore')) changeReport.dockerReincludes = builtFiles.copyReincludes;
  if (fileNames.includes('gitignore') && projectScan.isGitRepository) {
    changeReport.trackedIgnored = buildTrackedIgnoredReport(findTrackedIgnoredPaths(projectRoot, builtFiles.gitignore.text));
  }
  if (fileNames.includes('prettierignore') && projectScan.isGitRepository) {
    changeReport.prettierSkipped = buildTrackedReport(findTrackedIgnoredPaths(projectRoot, builtFiles.prettierignore.text));
  }
  return { changeReport, builtFiles, fileNames };
}

function buildTrackedReport(trackedPaths) {
  return { count: trackedPaths.length, paths: trackedPaths.slice(0, trackedPathLimit) };
}

function buildTrackedIgnoredReport(trackedPaths) {
  const trackedReport = buildTrackedReport(trackedPaths);
  const quotedPaths = trackedReport.paths.map(quoteShellPath);
  return { ...trackedReport, command: quotedPaths.length > 0 ? `git rm --cached -- ${quotedPaths.join(' ')}` : null };
}

class UsageError extends Error {}

async function runCommand(commandName, options) {
  const skillData = loadSkillData();
  const projectRoot = options.root ? resolve(options.root) : findProjectRoot(process.cwd());
  if (commandName === 'plan') return buildPlanReport(projectRoot, skillData);
  const { changeReport, builtFiles, fileNames } = await buildChangeReport(projectRoot, options, skillData);
  if (commandName === 'preview') return changeReport;
  const outputDirectory = options.out ? resolve(options.out) : projectRoot;
  mkdirSync(outputDirectory, { recursive: true });
  for (const fileName of fileNames) {
    writeFileSync(join(outputDirectory, ignoreFileNames[fileName]), builtFiles[fileName].text);
  }
  if (changeReport.trackedIgnored && outputDirectory === projectRoot) {
    const gitOutput = runGit(['ls-files', '-z', '--cached', '--ignored', '--exclude-standard'], projectRoot);
    changeReport.trackedIgnored = buildTrackedIgnoredReport(gitOutput?.split('\0').filter(Boolean) ?? []);
  }
  return { ...changeReport, written: fileNames.map((fileName) => join(outputDirectory, ignoreFileNames[fileName])) };
}

const commandName = process.argv[2];
try {
  if (!['plan', 'preview', 'apply'].includes(commandName)) throw new UsageError(`unknown command: ${commandName ?? '(none)'}`);
  const { values: options } = parseArgs({
    args: process.argv.slice(3),
    options: {
      root: { type: 'string' },
      target: { type: 'string' },
      ide: { type: 'string' },
      agents: { type: 'string' },
      'local-folders': { type: 'string' },
      add: { type: 'string' },
      remove: { type: 'string' },
      out: { type: 'string' },
    },
    strict: true,
  });
  const commandReport = await runCommand(commandName, options);
  const reportEntries = Object.entries(commandReport).map(([reportKey, reportValue]) => ` ${JSON.stringify(reportKey)}: ${JSON.stringify(reportValue)}`);
  process.stdout.write(`{\n${reportEntries.join(',\n')}\n}\n`);
} catch (error) {
  process.stderr.write(`ignore-files: ${error.message}\n`);
  if (error instanceof UsageError || error.code?.startsWith?.('ERR_PARSE_ARGS')) process.stderr.write(`${usageText}\n`);
  process.exitCode = error instanceof UsageError || error.code?.startsWith?.('ERR_PARSE_ARGS') ? 1 : 2;
}
