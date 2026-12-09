import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { scanProject } from '../scripts/lib/project.mjs';
import { skillData } from './fixtures.mjs';

const projectRoot = mkdtempSync(join(tmpdir(), 'ignore-files-project-'));
after(() => rmSync(projectRoot, { recursive: true, force: true }));

function writeProjectFile(relativePath, text = '') {
  const filePath = join(projectRoot, relativePath);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, text);
}

writeProjectFile('package.json', '{}');
writeProjectFile('apps/web/next.config.mjs');
writeProjectFile('tools/a.py');
writeProjectFile('tools/b.py');
writeProjectFile('node_modules/left-pad/setup.py');
writeProjectFile('.idea/workspace.xml');
writeProjectFile('apps/api/Dockerfile', 'FROM node\n');
writeProjectFile('apps/api/Dockerfile.dockerignore');
writeProjectFile('apps/web/.gitignore');
writeProjectFile('.gitignore');
writeProjectFile('docs/superpowers/plans/2026-01-01-login.md');

test('scanProject finds languages, IDE folders and Dockerfiles by name only', () => {
  const projectScan = scanProject(projectRoot, skillData.detectConfig);
  assert.equal(projectScan.isGitRepository, false);
  assert.deepEqual(
    projectScan.languageMatches.map((languageMatch) => languageMatch.key),
    ['node', 'nextjs'],
  );
  const jetbrainsMatch = projectScan.ideMatches.find((ideMatch) => ideMatch.key === 'jetbrains+all');
  assert.equal(jetbrainsMatch.evidence, '.idea/');
  assert.deepEqual(projectScan.agentMatches.find((agentMatch) => agentMatch.key === 'superpowers'), {
    key: 'superpowers',
    evidence: 'docs/superpowers/',
  });
  assert.deepEqual(projectScan.dockerfilePaths, ['apps/api/Dockerfile']);
  assert.deepEqual(projectScan.nestedIgnorePaths, ['apps/web/.gitignore']);
});

test('scanProject finds Docker Compose files by name only', () => {
  writeProjectFile('compose.yaml');
  writeProjectFile('deploy/docker-compose.prod.yml');
  writeProjectFile('src/compose.ts');
  writeProjectFile('src/recompose.yml');
  const projectScan = scanProject(projectRoot, skillData.detectConfig);
  assert.deepEqual([...projectScan.composeFilePaths].sort(), ['compose.yaml', 'deploy/docker-compose.prod.yml']);
});

test('scanProject needs three .py files before it picks Python from extensions alone', () => {
  writeProjectFile('tools/c.py');
  const projectScan = scanProject(projectRoot, skillData.detectConfig);
  assert.deepEqual(
    projectScan.languageMatches.find((languageMatch) => languageMatch.key === 'python'),
    { key: 'python', evidence: '3x.py' },
  );
});
