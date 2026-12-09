#!/usr/bin/env node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readKeyCategory, resolveTemplateKeys, buildIgnoreFiles } from './lib/build.mjs';
import { loadSkillData } from './lib/skill-data.mjs';
import { parseIgnoreFile } from './lib/ignore-file.mjs';
import { cleanIgnoreLines } from './lib/lines.mjs';
import { findProjectRoot, runGit, scanProject } from './lib/project.mjs';
import { createTemplateCatalog, fetchGithubTemplates, loadToptalTemplates } from './lib/templates.mjs';

const usageText = `Usage:
  node ignore-files.mjs plan [--root <dir>]
  node ignore-files.mjs preview --ide <keys|none> --agents <keys|none> [--target git|docker|both] [--add <keys>] [--remove <keys>] [--root <dir>]
  node ignore-files.mjs apply --ide <keys|none> --agents <keys|none> [--target git|docker|both] [--add <keys>] [--remove <keys>] [--root <dir>] [--out <dir>]`;
const reportLineLimit = 20;
const trackedPathLimit = 50;
const ignoreFileNames = { gitignore: '.gitignore', dockerignore: '.dockerignore' };

function readOptionalText(filePath) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

function parseKeyOption(optionText) {
  if (optionText === undefined || optionText.trim().toLowerCase() === 'none') return [];
  return optionText
    .split(',')
    .map((templateKey) => templateKey.trim().toLowerCase())
    .filter(Boolean);
}

function readExistingTexts(projectRoot) {
  return {
    gitignore: readOptionalText(join(projectRoot, ignoreFileNames.gitignore)),
    dockerignore: readOptionalText(join(projectRoot, ignoreFileNames.dockerignore)),
  };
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
    files: { gitignore: gitignoreParsed.fileState, dockerignore: dockerignoreParsed.fileState },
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

function findTrackedIgnoredPaths(projectRoot, gitignoreText) {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'ignore-files-'));
  const excludeFilePath = join(temporaryDirectory, 'gitignore');
  try {
    writeFileSync(excludeFilePath, gitignoreText);
    const gitOutput = runGit(['ls-files', '-z', '--cached', '--ignored', `--exclude-from=${excludeFilePath}`], projectRoot);
    return gitOutput?.split('\0').filter(Boolean) ?? [];
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function quoteShellPath(filePath) {
  return /^[\w./@+-]+$/.test(filePath) ? filePath : `'${filePath.replaceAll("'", "'\\''")}'`;
}

async function buildChangeReport(projectRoot, options, skillData) {
  const { detectConfig } = skillData;
  const targetName = options.target ?? 'both';
  if (!['git', 'docker', 'both'].includes(targetName)) throw new UsageError(`unknown --target: ${targetName}`);
  if (options.ide === undefined) throw new UsageError('--ide is required: pass the chosen IDE keys, or none');
  if (options.agents === undefined) throw new UsageError('--agents is required: pass the chosen AI work keys, or none');

  const projectScan = scanProject(projectRoot, detectConfig);
  const existingTexts = readExistingTexts(projectRoot);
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
  const builtFiles = buildIgnoreFiles({
    templateKeys: keyResolution.templateKeys,
    detectedAgentKeys: projectScan.agentMatches.filter((agentMatch) => agentMatch.evidence).map((agentMatch) => agentMatch.key),
    existingTexts,
    dockerfiles,
    skillData,
    templateCatalog,
  });

  const fileNames = targetName === 'both' ? ['gitignore', 'dockerignore'] : [targetName === 'git' ? 'gitignore' : 'dockerignore'];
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

  const changeReport = {
    root: projectRoot,
    target: targetName,
    keys: keyResolution.templateKeys,
    files: fileReports,
    warnings,
  };
  if (fileNames.includes('dockerignore')) changeReport.dockerReincludes = builtFiles.copyReincludes;
  if (fileNames.includes('gitignore') && projectScan.isGitRepository) {
    changeReport.trackedIgnored = buildTrackedIgnoredReport(findTrackedIgnoredPaths(projectRoot, builtFiles.gitignore.text));
  }
  return { changeReport, builtFiles, fileNames };
}

function buildTrackedIgnoredReport(trackedPaths) {
  const listedPaths = trackedPaths.slice(0, trackedPathLimit);
  return {
    count: trackedPaths.length,
    paths: listedPaths,
    command: listedPaths.length > 0 ? `git rm --cached -- ${listedPaths.map(quoteShellPath).join(' ')}` : null,
  };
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
