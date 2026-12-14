import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanIgnoreLines } from './lines.mjs';

export const skillDataDirectory = fileURLToPath(new URL('../../data/', import.meta.url));

export function readSkillDataText(relativePath) {
  return readFileSync(join(skillDataDirectory, relativePath), 'utf8');
}

export function readSkillDataJson(relativePath) {
  return JSON.parse(readSkillDataText(relativePath));
}

export function readSkillDataList(relativePath) {
  return cleanIgnoreLines(readSkillDataText(relativePath));
}

export const dockerLanguageNames = ['node', 'python', 'jvm', 'rust', 'go', 'dotnet', 'php', 'ruby'];

export function loadSkillData() {
  const detectConfig = readSkillDataJson('detect.json');
  return {
    detectConfig,
    templatePatches: readSkillDataJson('patches.json'),
    retiredLines: readSkillDataList('retired.txt'),
    commonLists: {
      secrets: readSkillDataList('common/secrets.txt'),
      localFiles: readSkillDataList('common/local-files.txt'),
      placeholders: readSkillDataList('common/placeholders.txt'),
    },
    agentsLists: {
      config: readSkillDataList('agents/config.txt'),
      local: readSkillDataList('agents/local.txt'),
    },
    agentWorkLists: Object.fromEntries(
      detectConfig.agentRules.map((agentRule) => [agentRule.key, readSkillDataList(`agents/work/${agentRule.key}.txt`)]),
    ),
    dockerLists: {
      secrets: readSkillDataList('docker/secrets.txt'),
      vcs: readSkillDataList('docker/vcs.txt'),
      ci: readSkillDataList('docker/ci.txt'),
      os: readSkillDataList('docker/os.txt'),
      ide: readSkillDataList('docker/ide.txt'),
      build: readSkillDataList('docker/build.txt'),
      logs: readSkillDataList('docker/logs.txt'),
      tests: readSkillDataList('docker/tests.txt'),
      lint: readSkillDataList('docker/lint.txt'),
      docs: readSkillDataList('docker/docs.txt'),
    },
    prettierLists: {
      lock: readSkillDataList('prettier/lock.txt'),
      build: readSkillDataList('prettier/build.txt'),
      vendor: readSkillDataList('prettier/vendor.txt'),
      generated: readSkillDataList('prettier/generated.txt'),
    },
    dockerGuardFolders: readSkillDataList('docker/guard-folders.txt'),
    dockerLanguageLists: Object.fromEntries(
      dockerLanguageNames.map((languageName) => [languageName, readSkillDataList(`docker/languages/${languageName}.txt`)]),
    ),
  };
}
