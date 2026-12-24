import {
  createDockerMatcher,
  createLineMatcher,
  findBlockedCopySources,
  findCopyReincludes,
  findSecretReincludes,
} from './dockerfile.mjs';
import { parseIgnoreFile, renderIgnoreFile } from './ignore-file.mjs';
import {
  cleanIgnoreLines,
  convertGitignoreLineToDocker,
  dedupeLines,
  dedupeSections,
  normalizeGitignoreLine,
  subtractLines,
} from './lines.mjs';
import { createLocalFolderLine } from './local-folders.mjs';
import { readTemplateBaseKey } from './templates.mjs';

export function readKeyCategory(templateKey, detectConfig) {
  if (detectConfig.osKeys.includes(templateKey)) return 'os';
  if (detectConfig.ideFamilies.includes(readTemplateBaseKey(templateKey))) return 'ide';
  if (detectConfig.agentRules.some((agentRule) => agentRule.key === templateKey)) return 'agent';
  return 'other';
}

export function sortTemplateKeys(templateKeys, detectConfig, templateCatalog) {
  const categoryRanks = { os: 0, ide: 1, other: 2, agent: 3 };
  return [...new Set(templateKeys)]
    .sort((left, right) => left.localeCompare(right))
    .sort((left, right) => templateCatalog.readOrderRank(left) - templateCatalog.readOrderRank(right))
    .sort(
      (left, right) =>
        categoryRanks[readKeyCategory(left, detectConfig)] - categoryRanks[readKeyCategory(right, detectConfig)],
    );
}

export function resolveTemplateKeys({
  projectScan,
  previousKeys,
  ideKeys,
  agentKeys = [],
  addedKeys,
  removedKeys,
  skillData,
  templateCatalog,
}) {
  const { detectConfig } = skillData;
  const warnings = [];
  const isChosenEachRun = (templateKey) => ['ide', 'agent'].includes(readKeyCategory(templateKey, detectConfig));
  const allAgentKeys = detectConfig.agentRules.filter((agentRule) => !agentRule.isExplicitOnly).map((agentRule) => agentRule.key);
  const chosenAgentKeys = agentKeys.flatMap((agentKey) => (agentKey === 'all' ? allAgentKeys : [agentKey]));
  const unknownKeys = [
    ...addedKeys.concat(ideKeys).filter((templateKey) => !templateCatalog.hasTemplate(templateKey)),
    ...chosenAgentKeys.filter((templateKey) => readKeyCategory(templateKey, detectConfig) !== 'agent'),
  ];
  const keptPreviousKeys = previousKeys.filter((templateKey) => !isChosenEachRun(templateKey));
  const candidateKeys = [
    ...detectConfig.alwaysKeys,
    ...projectScan.languageMatches.map((languageMatch) => languageMatch.key),
    ...keptPreviousKeys,
    ...ideKeys,
    ...chosenAgentKeys,
    ...addedKeys,
  ].filter((templateKey) => !removedKeys.includes(templateKey));
  const templateKeys = candidateKeys.filter((templateKey) => {
    if (templateCatalog.hasTemplate(templateKey)) return true;
    if (!unknownKeys.includes(templateKey)) warnings.push(`skipped key without a template: ${templateKey}`);
    return false;
  });
  return {
    templateKeys: sortTemplateKeys(templateKeys, detectConfig, templateCatalog),
    unknownKeys: [...new Set(unknownKeys)],
    warnings,
  };
}

export function readDockerLanguages(templateKeys, detectConfig) {
  const dockerLanguageByKey = new Map(
    detectConfig.languageRules.filter((rule) => rule.docker).map((rule) => [rule.key, rule.docker]),
  );
  const dockerLanguages = templateKeys.map((templateKey) => dockerLanguageByKey.get(templateKey)).filter(Boolean);
  return [...new Set(dockerLanguages)];
}

function subtractGuardLines(headSections, guardSections, normalizeLine) {
  const guardLines = guardSections.flat();
  return dedupeSections(headSections, normalizeLine).map((section) => subtractLines(section, guardLines, normalizeLine));
}

function buildGitignoreHeadSections(templateKeys, skillData, templateCatalog) {
  const { commonLists, agentsLists, detectConfig } = skillData;
  const isAgentKey = (templateKey) => readKeyCategory(templateKey, detectConfig) === 'agent';
  const composeLines = (selectedKeys) => selectedKeys.flatMap((templateKey) => templateCatalog.composeTemplateLines(templateKey));
  return [
    [...composeLines(templateKeys.filter((templateKey) => !isAgentKey(templateKey))), ...commonLists.localFiles],
    agentsLists.local,
    composeLines(templateKeys.filter(isAgentKey)),
  ];
}

function buildDockerignoreHeadSections(templateKeys, detectedAgentKeys, skillData) {
  const { commonLists, agentsLists, dockerLists, dockerLanguageLists, detectConfig } = skillData;
  const dockerLanguages = readDockerLanguages(templateKeys, detectConfig);
  const hasPython = dockerLanguages.includes('python');
  const agentLocalLines = agentsLists.local.filter((line) => !line.startsWith('!'));
  const isAgentPathExcluded = createDockerMatcher([...agentsLists.config, ...agentLocalLines]);
  const dockerAgentKeys = new Set([...templateKeys, ...detectedAgentKeys]);
  const agentWorkLines = detectConfig.agentRules
    .filter((agentRule) => dockerAgentKeys.has(agentRule.key))
    .flatMap((agentRule) => skillData.agentWorkLists[agentRule.key])
    .map(convertGitignoreLineToDocker)
    .filter((line) => !isAgentPathExcluded(line.replace(/^\/|\/$/g, '')));
  return [
    [
      ...dockerLists.vcs,
      ...dockerLists.ci,
      ...dockerLists.os,
      ...dockerLists.ide,
      ...dockerLanguages.flatMap((languageName) => dockerLanguageLists[languageName]),
      ...dockerLists.build,
      ...dockerLists.logs,
      ...dockerLists.tests,
      ...dockerLists.lint,
      ...(hasPython ? [] : dockerLists.docs),
      ...commonLists.localFiles,
    ],
    agentsLists.config,
    agentLocalLines,
    agentWorkLines,
  ];
}

function buildDockerignoreGuardSections(headLines, dockerSecretLines, skillData) {
  const excludedLineSet = new Set([...headLines, ...dockerSecretLines]);
  return [
    dockerSecretLines,
    skillData.commonLists.placeholders,
    skillData.dockerGuardFolders
      .filter((folderLine) => excludedLineSet.has(folderLine))
      .map((folderLine) => `${folderLine}/**`),
  ];
}

function splitSecretReincludes(lines, secretLines, convertLine = (line) => line) {
  const secretReincludes = new Set(findSecretReincludes(lines.map(convertLine), secretLines));
  const isSecretReinclude = (line) => secretReincludes.has(convertLine(line));
  return {
    keptLines: lines.filter((line) => !isSecretReinclude(line)),
    secretReincludeLines: lines.filter(isSecretReinclude),
  };
}

function collectKnownGitignoreLines(templateKeys, previousKeys, managedLines, templateCatalog) {
  const knownKeys = [...new Set([...templateKeys, ...previousKeys])];
  return [
    ...managedLines,
    ...knownKeys.flatMap((templateKey) => [
      ...templateCatalog.composeTemplateLines(templateKey),
      ...templateCatalog.composeToptalLines(templateKey),
    ]),
  ];
}

function collectKnownDockerignoreLines(managedLines, skillData) {
  const { commonLists, agentsLists, dockerLists, dockerLanguageLists } = skillData;
  return [
    ...managedLines,
    ...Object.values(commonLists).flat(),
    ...Object.values(agentsLists).flat(),
    ...Object.values(dockerLists).flat(),
    ...Object.values(dockerLanguageLists).flat(),
  ];
}

function resolveProjectLines(parsedFile, knownLines, retiredLines, normalizeLine) {
  if (parsedFile.projectLines !== undefined) return parsedFile.projectLines;
  return subtractLines(subtractLines(parsedFile.candidateLines, knownLines, normalizeLine), retiredLines);
}

function parseFileWithoutLines(fileText, removedLines, convertLine = (line) => line) {
  const isRemovedLine = createLineMatcher(removedLines);
  const removeLines = (lines) => lines?.filter((line) => !isRemovedLine(convertLine(line)));
  const parsedFile = parseIgnoreFile(fileText);
  return {
    ...parsedFile,
    projectLines: removeLines(parsedFile.projectLines),
    overrideLines: removeLines(parsedFile.overrideLines),
    candidateLines: removeLines(parsedFile.candidateLines),
  };
}

export function buildPrettierignoreFile(prettierignoreText, skillData) {
  const prettierignoreParsed = parseIgnoreFile(prettierignoreText);
  const headSections = dedupeSections(
    [...Object.values(skillData.prettierLists), skillData.agentsLists.config],
    normalizeGitignoreLine,
  );
  const projectLines = dedupeLines(
    prettierignoreParsed.projectLines ??
      subtractLines(cleanIgnoreLines(prettierignoreText), headSections.flat(), normalizeGitignoreLine),
    normalizeGitignoreLine,
  );
  return {
    fileState: prettierignoreParsed.fileState,
    projectLines,
    overrideLines: [],
    text: renderIgnoreFile({ templateKeys: ['prettier'], headSections, projectLines }),
  };
}

export function buildIgnoreFiles({
  templateKeys,
  detectedAgentKeys = [],
  localFolders = [],
  existingTexts,
  dockerfiles,
  skillData,
  templateCatalog,
}) {
  const { commonLists, retiredLines } = skillData;
  const closingGuardLines = localFolders.map(createLocalFolderLine);
  const gitignoreParsed = parseFileWithoutLines(existingTexts.gitignore, closingGuardLines, convertGitignoreLineToDocker);
  const dockerignoreParsed = parseFileWithoutLines(existingTexts.dockerignore, closingGuardLines);
  const dockerSecretLines = dedupeLines([...commonLists.secrets, ...skillData.dockerLists.secrets]);

  const gitignoreGuardSections = dedupeSections([commonLists.secrets, commonLists.placeholders], normalizeGitignoreLine);
  const gitignoreHeadSections = subtractGuardLines(
    buildGitignoreHeadSections(templateKeys, skillData, templateCatalog),
    gitignoreGuardSections,
    normalizeGitignoreLine,
  );
  const gitignoreKnownLines = collectKnownGitignoreLines(
    templateKeys,
    gitignoreParsed.previousKeys,
    [...gitignoreHeadSections.flat(), ...gitignoreGuardSections.flat()],
    templateCatalog,
  );
  const gitignoreSplit = splitSecretReincludes(
    dedupeLines(
      resolveProjectLines(gitignoreParsed, gitignoreKnownLines, retiredLines, normalizeGitignoreLine),
      normalizeGitignoreLine,
    ),
    commonLists.secrets,
    convertGitignoreLineToDocker,
  );
  const gitignoreProjectLines = gitignoreSplit.keptLines;
  const gitignoreOverrideLines = dedupeLines(
    [...gitignoreSplit.secretReincludeLines, ...gitignoreParsed.overrideLines],
    normalizeGitignoreLine,
  );

  const gitignoreDockerLines = gitignoreProjectLines.map(convertGitignoreLineToDocker);
  const previousGitignoreDockerLines = splitSecretReincludes(
    gitignoreParsed.projectLines ?? gitignoreParsed.candidateLines,
    commonLists.secrets,
    convertGitignoreLineToDocker,
  ).keptLines.map(convertGitignoreLineToDocker);

  const dockerignoreHeadDraftSections = buildDockerignoreHeadSections(templateKeys, detectedAgentKeys, skillData);
  const dockerignoreStaticGuardSections = dedupeSections(
    buildDockerignoreGuardSections(dockerignoreHeadDraftSections.flat(), dockerSecretLines, skillData),
  );
  const dockerignoreHeadSections = subtractGuardLines(dockerignoreHeadDraftSections, dockerignoreStaticGuardSections);
  const dockerignoreKnownLines = collectKnownDockerignoreLines(
    [...dockerignoreHeadSections.flat(), ...dockerignoreStaticGuardSections.flat()],
    skillData,
  );
  const dockerignoreOwnSplit = splitSecretReincludes(
    subtractLines(resolveProjectLines(dockerignoreParsed, dockerignoreKnownLines, retiredLines), [
      ...gitignoreDockerLines,
      ...previousGitignoreDockerLines,
    ]),
    dockerSecretLines,
  );
  const dockerignoreProjectLines = dedupeLines([...gitignoreDockerLines, ...dockerignoreOwnSplit.keptLines]);
  const dockerignoreOverrideLines = dedupeLines([
    ...dockerignoreOwnSplit.secretReincludeLines,
    ...dockerignoreParsed.overrideLines,
  ]);

  const copyReincludes = findCopyReincludes(dockerfiles, [...dockerignoreHeadSections.flat(), ...dockerignoreProjectLines]);
  const dockerignoreGuardSections = dedupeSections([
    copyReincludes.map((reinclude) => reinclude.line),
    ...dockerignoreStaticGuardSections,
  ]);

  const secretReincludes = findSecretReincludes(dockerignoreOverrideLines, dockerSecretLines);
  const blockedCopySources = findBlockedCopySources(dockerfiles, [
    ...dockerignoreHeadSections.flat(),
    ...dockerignoreProjectLines,
    ...dockerignoreGuardSections.flat(),
    ...dockerignoreOverrideLines,
    ...closingGuardLines,
  ]);

  return {
    gitignore: {
      fileState: gitignoreParsed.fileState,
      previousKeys: gitignoreParsed.previousKeys,
      projectLines: gitignoreProjectLines,
      overrideLines: gitignoreOverrideLines,
      text: renderIgnoreFile({
        templateKeys,
        headSections: gitignoreHeadSections,
        projectLines: gitignoreProjectLines,
        guardSections: gitignoreGuardSections,
        overrideLines: gitignoreOverrideLines,
        closingGuardLines,
      }),
    },
    dockerignore: {
      fileState: dockerignoreParsed.fileState,
      previousKeys: dockerignoreParsed.previousKeys,
      projectLines: dockerignoreProjectLines,
      overrideLines: dockerignoreOverrideLines,
      text: renderIgnoreFile({
        templateKeys,
        headSections: dockerignoreHeadSections,
        projectLines: dockerignoreProjectLines,
        guardSections: dockerignoreGuardSections,
        overrideLines: dockerignoreOverrideLines,
        closingGuardLines,
      }),
    },
    copyReincludes,
    secretReincludes,
    blockedCopySources,
  };
}
