import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildIgnoreFiles,
  readDockerLanguages,
  resolveTemplateKeys,
  sortTemplateKeys,
} from '../scripts/lib/build.mjs';
import { createDockerMatcher } from '../scripts/lib/dockerfile.mjs';
import { cleanIgnoreLines } from '../scripts/lib/lines.mjs';
import { createFixtureCatalog, skillData } from './fixtures.mjs';

const templateCatalog = createFixtureCatalog();
const nodeKeys = ['linux', 'macos', 'windows', 'jetbrains+all', 'dotenv', 'node'];
const noDockerfiles = [];

function buildFor(existingTexts, templateKeys = nodeKeys, dockerfiles = noDockerfiles) {
  return buildIgnoreFiles({ templateKeys, existingTexts, dockerfiles, skillData, templateCatalog });
}

function readLinesAfterBlanks(fileText) {
  const fileLines = fileText.split('\n').slice(0, -1);
  return fileLines.flatMap((line, index) => (line === '' ? [fileLines[index + 1]] : []));
}

test('placeholder files stay in a content-ignored folder in git and Docker, but never leak from dependency or VCS folders', () => {
  const builtFiles = buildFor({ gitignore: '/storage/*/*\n!/storage/*/.gitkeep\n', dockerignore: undefined });
  const isExcluded = createDockerMatcher(cleanIgnoreLines(builtFiles.dockerignore.text));
  assert.equal(isExcluded('.env.example'), false);
  assert.equal(isExcluded('storage/private/settings.example.json'), false);
  assert.equal(isExcluded('storage/private/settings.json'), true);
  assert.equal(isExcluded('node_modules/pkg/config.example.js'), true);
  assert.equal(isExcluded('node_modules/pkg/phpunit.xml.dist'), true);
  assert.equal(isExcluded('.git/hooks/pre-commit.sample'), true);
  assert.deepEqual(builtFiles.gitignore.projectLines, ['/storage/*/*', '!/storage/*/.gitkeep']);
  assert.deepEqual(builtFiles.dockerignore.projectLines, ['/storage/*/*', '!/storage/*/.gitkeep']);
  const gitignoreLines = builtFiles.gitignore.text.split('\n');
  assert.ok(gitignoreLines.indexOf('!**/*.example.*') > gitignoreLines.indexOf('/storage/*/*'));
});

test('sortTemplateKeys puts OS keys, then IDE keys, then the rest in Toptal order', () => {
  const sortedKeys = sortTemplateKeys(['node', 'gradle', 'java', 'visualstudiocode', 'macos', 'dotenv', 'linux'], skillData.detectConfig, templateCatalog);
  assert.deepEqual(sortedKeys, ['linux', 'macos', 'visualstudiocode', 'dotenv', 'java', 'node', 'gradle']);
});

test('resolveTemplateKeys merges always, detected, previous and chosen keys', () => {
  const keyResolution = resolveTemplateKeys({
    projectScan: { languageMatches: [{ key: 'node', evidence: 'package.json' }] },
    previousKeys: ['django', 'sublimetext'],
    ideKeys: ['jetbrains+all'],
    addedKeys: ['python'],
    removedKeys: ['windows'],
    skillData,
    templateCatalog,
  });
  assert.deepEqual(keyResolution.templateKeys, ['linux', 'macos', 'jetbrains+all', 'django', 'dotenv', 'node', 'python']);
  assert.deepEqual(keyResolution.unknownKeys, []);
});

function resolveWithAgentKeys(agentKeys, removedKeys = []) {
  return resolveTemplateKeys({
    projectScan: { languageMatches: [] },
    previousKeys: ['superpowers', 'gsd'],
    ideKeys: [],
    agentKeys,
    addedKeys: [],
    removedKeys,
    skillData,
    templateCatalog,
  });
}

test('resolveTemplateKeys keeps an AI work key only while the user picks it', () => {
  assert.deepEqual(resolveWithAgentKeys([]).templateKeys, ['linux', 'macos', 'windows', 'dotenv']);
  assert.deepEqual(resolveWithAgentKeys(['superpowers']).templateKeys, ['linux', 'macos', 'windows', 'dotenv', 'superpowers']);
  assert.deepEqual(resolveWithAgentKeys(['node']).unknownKeys, ['node']);
});

test('resolveTemplateKeys turns all into every AI work key but spec-kit, which needs its own pick', () => {
  const agentWorkKeys = Object.keys(skillData.agentWorkLists);
  const readChosenAgentKeys = (keyResolution) =>
    keyResolution.templateKeys.filter((templateKey) => agentWorkKeys.includes(templateKey)).sort();
  const listAgentKeysWithout = (...leftOutKeys) =>
    agentWorkKeys.filter((templateKey) => !leftOutKeys.includes(templateKey)).sort();
  assert.deepEqual(readChosenAgentKeys(resolveWithAgentKeys(['all'])), listAgentKeysWithout('spec-kit'));
  assert.deepEqual(readChosenAgentKeys(resolveWithAgentKeys(['all', 'spec-kit'])), listAgentKeysWithout());
  assert.deepEqual(readChosenAgentKeys(resolveWithAgentKeys(['all'], ['gsd'])), listAgentKeysWithout('spec-kit', 'gsd'));
  assert.deepEqual(resolveWithAgentKeys(['all']).unknownKeys, []);
});

test('resolveTemplateKeys reports unknown keys the user asked for', () => {
  const keyResolution = resolveTemplateKeys({
    projectScan: { languageMatches: [] },
    previousKeys: [],
    ideKeys: [],
    addedKeys: ['nodejs-typo'],
    removedKeys: [],
    skillData,
    templateCatalog,
  });
  assert.deepEqual(keyResolution.unknownKeys, ['nodejs-typo']);
});

test('readDockerLanguages maps keys to Docker language lists', () => {
  assert.deepEqual(readDockerLanguages(['nextjs', 'node', 'python', 'gradle', 'linux'], skillData.detectConfig), ['node', 'python', 'jvm']);
});

test('a new project gets both files with matching project sections', () => {
  const builtFiles = buildFor({ gitignore: undefined, dockerignore: undefined });
  const gitignoreLines = builtFiles.gitignore.text.split('\n');
  assert.equal(gitignoreLines[0], `# ignore-files: ${nodeKeys.join(',')}`);
  assert.equal(gitignoreLines.filter((line) => line.startsWith('#')).length, 4);
  assert.deepEqual(readLinesAfterBlanks(builtFiles.gitignore.text), [
    '**/CLAUDE.local.md',
    '# ignore-files: project',
    '# ignore-files: guard',
    '!**/*.example',
    '# ignore-files: project',
  ]);
  assert.equal(gitignoreLines[gitignoreLines.indexOf('# ignore-files: guard') + 1], '**/.env');
  assert.ok(!gitignoreLines.slice(0, gitignoreLines.indexOf('# ignore-files: guard')).includes('.env'));
  assert.deepEqual(readLinesAfterBlanks(builtFiles.dockerignore.text), [
    '**/AGENT.md',
    '**/CLAUDE.local.md',
    '# ignore-files: project',
    '# ignore-files: guard',
    '!**/*.example',
    '**/.git/**',
    '# ignore-files: project',
  ]);
  assert.equal(gitignoreLines.at(-1), '');
  assert.ok(gitignoreLines.includes('**/CLAUDE.local.md'));
  assert.ok(!gitignoreLines.includes('**/CLAUDE.md'));
  const dockerignoreLines = cleanIgnoreLines(builtFiles.dockerignore.text);
  assert.ok(dockerignoreLines.includes('**/CLAUDE.md') && dockerignoreLines.includes('**/node_modules'));
  assert.ok(dockerignoreLines.includes('README.md'));
  assert.ok(!dockerignoreLines.includes('!**/.sisyphus/rules/'));
  assert.ok(!dockerignoreLines.includes('**/bin'));
});

test('AI work files stay in git until their key is chosen, and leave Docker once their tool is found', () => {
  const defaultBuild = buildFor({ gitignore: undefined, dockerignore: undefined });
  assert.ok(!cleanIgnoreLines(defaultBuild.dockerignore.text).includes('/specs/'));
  const detectedBuild = buildIgnoreFiles({
    templateKeys: nodeKeys,
    detectedAgentKeys: ['superpowers', 'spec-kit', 'kiro'],
    existingTexts: {},
    dockerfiles: noDockerfiles,
    skillData,
    templateCatalog,
  });
  assert.ok(!cleanIgnoreLines(detectedBuild.gitignore.text).includes('/docs/superpowers/'));
  const dockerignoreLines = cleanIgnoreLines(detectedBuild.dockerignore.text);
  assert.ok(dockerignoreLines.includes('/docs/superpowers/') && dockerignoreLines.includes('/specs/'));
  assert.ok(!dockerignoreLines.includes('/.kiro/specs/'));
  const chosenKeys = sortTemplateKeys([...nodeKeys, 'superpowers'], skillData.detectConfig, templateCatalog);
  assert.equal(chosenKeys.at(-1), 'superpowers');
  const chosenBuild = buildFor({ gitignore: undefined, dockerignore: undefined }, chosenKeys);
  assert.ok(cleanIgnoreLines(chosenBuild.dockerignore.text).includes('/docs/superpowers/'));
  const gitignoreLines = chosenBuild.gitignore.text.split('\n');
  assert.equal(gitignoreLines[0], `# ignore-files: ${chosenKeys.join(',')}`);
  assert.equal(gitignoreLines[gitignoreLines.indexOf('/docs/superpowers/') - 1], '');
  assert.ok(gitignoreLines.indexOf('/docs/superpowers/') > gitignoreLines.indexOf('**/CLAUDE.local.md'));
  assert.ok(gitignoreLines.indexOf('/docs/superpowers/') < gitignoreLines.indexOf('# ignore-files: project'));
});

test('every AI work rule has its own list', () => {
  for (const agentRule of skillData.detectConfig.agentRules) {
    assert.ok(skillData.agentWorkLists[agentRule.key].length > 0, agentRule.key);
    assert.ok(templateCatalog.hasTemplate(agentRule.key), agentRule.key);
  }
});

test('a Toptal-made .gitignore keeps only its project lines', () => {
  const gitignoreText = [
    '# Created by https://www.toptal.com/developers/gitignore/api/node,sublimetext',
    'node_modules/',
    '.rpt2_cache/',
    '# End of https://www.toptal.com/developers/gitignore/api/node,sublimetext',
    '**/CLAUDE.local.md',
    '**/superpowers/',
    '*.local.*',
    '.rpt2_cache/',
    '/data/',
    '!/data/.gitkeep',
  ].join('\n');
  const builtFiles = buildFor({ gitignore: gitignoreText, dockerignore: undefined });
  assert.deepEqual(builtFiles.gitignore.previousKeys, ['node', 'sublimetext']);
  assert.deepEqual(builtFiles.gitignore.projectLines, ['/data/', '!/data/.gitkeep']);
  assert.deepEqual(builtFiles.dockerignore.projectLines, ['/data/', '!/data/.gitkeep']);
});

test('a hand-made .dockerignore keeps its own lines after the .gitignore ones', () => {
  const builtFiles = buildFor({
    gitignore: '/data/\n',
    dockerignore: '**/node_modules\n**/bin\n**/superpowers/\n!.env\ndocs/\n',
  });
  assert.deepEqual(builtFiles.dockerignore.projectLines, ['/data/', 'docs/']);
  assert.deepEqual(builtFiles.secretReincludes, []);
});

test('.gitignore re-includes of secret files move to the last block and stay out of .dockerignore', () => {
  const builtFiles = buildFor({ gitignore: '/data/\n!/.env.test\n!/data/.gitkeep\n', dockerignore: undefined });
  assert.deepEqual(builtFiles.gitignore.projectLines, ['/data/', '!/data/.gitkeep']);
  assert.deepEqual(builtFiles.gitignore.overrideLines, ['!/.env.test']);
  assert.ok(builtFiles.gitignore.text.endsWith('\n# ignore-files: project\n!/.env.test\n'));
  assert.deepEqual(builtFiles.dockerignore.projectLines, ['/data/', '!/data/.gitkeep']);
  assert.deepEqual(builtFiles.dockerignore.overrideLines, []);
});

test('folder re-includes from .gitignore reach .dockerignore but bring back no secrets or dependencies', () => {
  const builtFiles = buildFor({ gitignore: '!.env.test\n!/certs/*.pem\nbuild/\n!/build/public/\n', dockerignore: undefined });
  assert.deepEqual(builtFiles.gitignore.overrideLines, ['!.env.test', '!/certs/*.pem']);
  assert.deepEqual(builtFiles.dockerignore.projectLines, ['**/build/', '!/build/public/']);
  const isExcluded = createDockerMatcher(cleanIgnoreLines(builtFiles.dockerignore.text));
  assert.equal(isExcluded('build/public/app.js'), false);
  assert.equal(isExcluded('build/public/.env'), true);
  assert.equal(isExcluded('build/public/node_modules/pkg/index.js'), true);
});

test('a re-run is idempotent', () => {
  const firstBuild = buildFor({ gitignore: 'node_modules/\n/data/\n!/.env.test\n', dockerignore: 'docs/\n!.npmrc\n' });
  const secondBuild = buildFor({ gitignore: firstBuild.gitignore.text, dockerignore: firstBuild.dockerignore.text });
  assert.equal(secondBuild.gitignore.text, firstBuild.gitignore.text);
  assert.equal(secondBuild.dockerignore.text, firstBuild.dockerignore.text);
  assert.deepEqual(secondBuild.dockerignore.overrideLines, ['!.npmrc']);
});

test('managed files keep hand-added override lines and warn on secret re-includes', () => {
  const firstBuild = buildFor({ gitignore: undefined, dockerignore: undefined });
  const dockerignoreText = `${firstBuild.dockerignore.text}!.env\n`;
  const secondBuild = buildFor({ gitignore: firstBuild.gitignore.text, dockerignore: dockerignoreText });
  assert.deepEqual(secondBuild.dockerignore.projectLines, []);
  assert.deepEqual(secondBuild.dockerignore.overrideLines, ['!.env']);
  assert.deepEqual(secondBuild.secretReincludes, ['!.env']);
});

test('a managed file from before the guard block gets its secret re-includes moved to the last block', () => {
  const gitignoreText = '# ignore-files: linux,node\nnode_modules/\n\n# ignore-files: project\n/data/\n!/.env.test\n';
  const builtFiles = buildFor({ gitignore: gitignoreText, dockerignore: undefined });
  assert.deepEqual(builtFiles.gitignore.projectLines, ['/data/']);
  assert.deepEqual(builtFiles.gitignore.overrideLines, ['!/.env.test']);
});

test('a COPY of an ignored path gets a re-include at the top of the guard block', () => {
  const dockerfiles = [{ dockerfilePath: 'Dockerfile', dockerfileText: 'FROM x\nCOPY dist/server.js /srv/\nCOPY . .\n' }];
  const builtFiles = buildFor({ gitignore: undefined, dockerignore: undefined }, nodeKeys, dockerfiles);
  assert.deepEqual(builtFiles.copyReincludes.map((reinclude) => reinclude.line), ['!dist/server.js']);
  const dockerignoreLines = builtFiles.dockerignore.text.split('\n');
  assert.equal(dockerignoreLines.indexOf('# ignore-files: guard') + 1, dockerignoreLines.indexOf('!dist/server.js'));
  assert.equal(dockerignoreLines.indexOf('!dist/server.js') + 2, dockerignoreLines.indexOf('**/.env'));
});

test('a COPY re-include of a folder brings back neither secrets nor dependencies inside it', () => {
  const dockerfiles = [{ dockerfilePath: 'Dockerfile', dockerfileText: 'FROM x\nCOPY dist ./dist\n' }];
  const builtFiles = buildFor({ gitignore: undefined, dockerignore: undefined }, nodeKeys, dockerfiles);
  const isExcluded = createDockerMatcher(cleanIgnoreLines(builtFiles.dockerignore.text));
  assert.equal(isExcluded('dist/app.js'), false);
  assert.equal(isExcluded('dist/.env'), true);
  assert.equal(isExcluded('dist/keys/server.pem'), true);
  assert.equal(isExcluded('dist/node_modules/pkg/index.js'), true);
  assert.deepEqual(builtFiles.blockedCopySources, []);
});

test('a COPY of a secret file is reported as blocked', () => {
  const dockerfiles = [{ dockerfilePath: 'Dockerfile', dockerfileText: 'FROM x\nCOPY dist ./dist\nCOPY .npmrc ./\n' }];
  const builtFiles = buildFor({ gitignore: undefined, dockerignore: undefined }, nodeKeys, dockerfiles);
  assert.deepEqual(builtFiles.blockedCopySources, [{ dockerfilePath: 'Dockerfile', copySource: '.npmrc' }]);
});

test('a re-include for a COPY that is gone leaves .dockerignore on the next run', () => {
  const dockerfiles = [{ dockerfilePath: 'Dockerfile', dockerfileText: 'FROM x\nCOPY dist ./dist\n' }];
  const firstBuild = buildFor({ gitignore: undefined, dockerignore: undefined }, nodeKeys, dockerfiles);
  assert.ok(cleanIgnoreLines(firstBuild.dockerignore.text).includes('!dist'));
  const secondBuild = buildFor({ gitignore: firstBuild.gitignore.text, dockerignore: firstBuild.dockerignore.text });
  assert.ok(!cleanIgnoreLines(secondBuild.dockerignore.text).includes('!dist'));
  assert.deepEqual(secondBuild.dockerignore.projectLines, []);
});

test('a project line survives adding and then removing a template that covers it', () => {
  const firstBuild = buildFor({ gitignore: '__pycache__/\n', dockerignore: undefined });
  const withPython = buildFor({ gitignore: firstBuild.gitignore.text, dockerignore: undefined }, [...nodeKeys, 'python']);
  const withoutPython = buildFor({ gitignore: withPython.gitignore.text, dockerignore: undefined });
  assert.deepEqual(withoutPython.gitignore.projectLines, ['__pycache__/']);
});

test('Python projects keep README.md and LICENSE in the Docker context', () => {
  const builtFiles = buildFor({ gitignore: undefined, dockerignore: undefined }, ['linux', 'python']);
  const dockerignoreLines = cleanIgnoreLines(builtFiles.dockerignore.text);
  assert.ok(!dockerignoreLines.includes('README.md') && !dockerignoreLines.includes('LICENSE'));
  assert.ok(dockerignoreLines.includes('**/__pycache__'));
});
