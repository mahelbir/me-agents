import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPrettierignoreFile } from '../scripts/lib/build.mjs';
import { scanProject } from '../scripts/lib/project.mjs';
import { skillData } from './fixtures.mjs';

const scriptPath = fileURLToPath(new URL('../scripts/ignore-files.mjs', import.meta.url));
const temporaryDirectory = mkdtempSync(join(tmpdir(), 'ignore-files-prettier-'));
after(() => rmSync(temporaryDirectory, { recursive: true, force: true }));

function createProject(projectName, projectFiles) {
  const projectRoot = join(temporaryDirectory, projectName);
  mkdirSync(projectRoot, { recursive: true });
  for (const [relativePath, text] of Object.entries(projectFiles)) {
    const filePath = join(projectRoot, relativePath);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, text);
  }
  return projectRoot;
}

function runScript(...scriptArguments) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [scriptPath, ...scriptArguments], { encoding: 'utf8' });
  return { status, stderr, report: status === 0 ? JSON.parse(stdout) : undefined };
}

function findPrettierMatch(projectName, projectFiles) {
  return scanProject(createProject(projectName, projectFiles), skillData.detectConfig).prettierMatch;
}

test('a new .prettierignore holds generated files, agent configs and one project block, with no guard', () => {
  const prettierignoreFile = buildPrettierignoreFile(undefined, skillData);
  const prettierignoreLines = prettierignoreFile.text.split('\n');
  assert.equal(prettierignoreFile.fileState, 'missing');
  assert.equal(prettierignoreLines[0], '# ignore-files: prettier');
  assert.ok(prettierignoreLines.includes('pnpm-lock.yaml') && prettierignoreLines.includes('*.min.js'));
  for (const agentRule of skillData.agentsLists.config) {
    assert.ok(prettierignoreLines.includes(agentRule), agentRule);
  }
  assert.deepEqual(
    prettierignoreLines.filter((line) => line.startsWith('#')),
    ['# ignore-files: prettier', '# ignore-files: project'],
  );
  assert.ok(prettierignoreFile.text.endsWith('\n\n# ignore-files: project\n'));
});

test('a hand-made .prettierignore keeps every rule the lists lack, a gitignore.io block included', () => {
  const prettierignoreText = [
    '# Created by https://www.toptal.com/developers/gitignore/api/node',
    'node_modules/',
    '# End of https://www.toptal.com/developers/gitignore/api/node',
    '# locks',
    '**/pnpm-lock.yaml',
    'AGENTS.md',
    '!docs/AGENTS.md',
    'docs/api/',
    '!CHANGELOG.md',
  ].join('\n');
  const firstFile = buildPrettierignoreFile(prettierignoreText, skillData);
  assert.deepEqual(firstFile.projectLines, ['node_modules/', '!docs/AGENTS.md', 'docs/api/', '!CHANGELOG.md']);
  assert.equal(buildPrettierignoreFile(firstFile.text, skillData).text, firstFile.text);
});

test('scanProject finds Prettier by config file, dependency or package.json key', () => {
  assert.deepEqual(findPrettierMatch('config', { '.prettierrc.json': '{}' }), { evidence: '.prettierrc.json', versionRange: null });
  assert.deepEqual(findPrettierMatch('dependency', { 'package.json': '{"devDependencies":{"prettier":"^3.6.0"}}' }), {
    evidence: 'package.json',
    versionRange: '^3.6.0',
  });
  assert.deepEqual(findPrettierMatch('key', { 'package.json': '{"prettier":{}}' }), { evidence: 'package.json', versionRange: null });
  assert.deepEqual(findPrettierMatch('absent', { 'package.json': '{"name":"x"}' }), { evidence: null, versionRange: null });
  assert.deepEqual(findPrettierMatch('broken', { 'package.json': '{' }), { evidence: null, versionRange: null });
});

test('--target prettier alone needs no IDE or AI keys and writes only .prettierignore', () => {
  const projectRoot = createProject('alone', {
    'package.json': '{"devDependencies":{"prettier":"3.6.0"}}',
    'package-lock.json': '{}',
    'AGENTS.md': '',
    'app/CLAUDE.md': '',
    'app/.claude/settings.json': '{}',
    'src/index.js': '',
  });
  execFileSync('git', ['init', '--quiet'], { cwd: projectRoot });
  execFileSync('git', ['add', '--all'], { cwd: projectRoot });
  const { report } = runScript('apply', '--target', 'prettier', '--root', projectRoot);
  assert.deepEqual(report.written, [join(projectRoot, '.prettierignore')]);
  assert.deepEqual(report.prettierSkipped, {
    count: 4,
    paths: ['AGENTS.md', 'app/.claude/settings.json', 'app/CLAUDE.md', 'package-lock.json'],
  });
  assert.deepEqual(report.warnings, []);
  assert.equal(report.trackedIgnored, undefined);
  assert.equal(readFileSync(join(projectRoot, '.prettierignore'), 'utf8'), buildPrettierignoreFile(undefined, skillData).text);
  assert.equal(runScript('plan', '--root', projectRoot).report.files.prettierignore, 'managed');
  assert.equal(runScript('preview', '--target', 'prettier', '--root', projectRoot).report.files[0].fileStatus, 'unchanged');
});

test('a Prettier version that does not read .gitignore gets a warning', () => {
  const projectRoot = createProject('old', { 'package.json': '{"devDependencies":{"prettier":"^2.8.8"}}' });
  const { report } = runScript('preview', '--target', 'prettier', '--root', projectRoot);
  assert.equal(report.warnings.length, 1);
  assert.match(report.warnings[0], /^prettier \^2\.8\.8 does not read \.gitignore/);
});

test('--target rejects an unknown or missing name, and git still needs the IDE keys', () => {
  const projectRoot = createProject('usage', {});
  assert.match(runScript('preview', '--target', 'git,both', '--root', projectRoot).stderr, /unknown --target: both/);
  assert.match(runScript('preview', '--root', projectRoot).stderr, /--target is required/);
  const { status, stderr } = runScript('preview', '--target', 'prettier,git', '--root', projectRoot);
  assert.equal(status, 1);
  assert.match(stderr, /--ide is required/);
});
