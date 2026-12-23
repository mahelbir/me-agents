import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseIgnoreFile } from '../scripts/lib/ignore-file.mjs';
import { normalizeLocalFolder, readLocalFolder } from '../scripts/lib/local-folders.mjs';

const scriptPath = fileURLToPath(new URL('../scripts/ignore-files.mjs', import.meta.url));
const temporaryDirectory = mkdtempSync(join(tmpdir(), 'ignore-files-folders-'));
after(() => rmSync(temporaryDirectory, { recursive: true, force: true }));

function createProject(projectName, { folderNames = [], gitignoreText } = {}) {
  const projectRoot = join(temporaryDirectory, projectName);
  mkdirSync(projectRoot, { recursive: true });
  folderNames.forEach((folderName) => mkdirSync(join(projectRoot, folderName), { recursive: true }));
  if (gitignoreText !== undefined) writeFileSync(join(projectRoot, '.gitignore'), gitignoreText);
  return projectRoot;
}

function runScript(...scriptArguments) {
  return spawnSync(process.execPath, [scriptPath, ...scriptArguments], { encoding: 'utf8' });
}

function readFolderOptions(projectName, projectSetup) {
  const { stdout } = runScript('plan', '--root', createProject(projectName, projectSetup));
  return JSON.parse(stdout).localFolderOptions;
}

test('normalizeLocalFolder cleans a folder path, keeps its letter case and rejects patterns', () => {
  assert.equal(normalizeLocalFolder(' /.reference/ '), '.reference');
  assert.equal(normalizeLocalFolder('./docs/Private/'), 'docs/Private');
  for (const folderText of ['', '.', '/', '..', '../other', '*.log', '!keep', '#note', 'a[b]', 'docs\\private']) {
    assert.equal(normalizeLocalFolder(folderText), undefined, folderText);
  }
});

test('readLocalFolder reads only lines in the shape the closing guard writes', () => {
  assert.equal(readLocalFolder('**/.reference'), '.reference');
  assert.equal(readLocalFolder('**/docs/private'), 'docs/private');
  for (const line of ['.vercel', '/test-results/', '**/logs/', '**/*.log', '!**/.reference']) {
    assert.equal(readLocalFolder(line), undefined, line);
  }
});

test('parseIgnoreFile reads the closing guard as folders and the lines appended to it as override lines', () => {
  const parsed = parseIgnoreFile(
    [
      '# ignore-files: node',
      '# ignore-files: project',
      '/data/',
      '# ignore-files: guard',
      '**/.env',
      '# ignore-files: project',
      '!/.env.test',
      '# ignore-files: guard',
      '**/.reference',
      '.vercel',
    ].join('\n'),
  );
  assert.deepEqual(parsed.projectLines, ['/data/']);
  assert.deepEqual(parsed.overrideLines, ['!/.env.test', '.vercel']);
  assert.deepEqual(parsed.localFolders, ['.reference']);
});

test('plan always offers .reference, with evidence for a folder on disk', () => {
  assert.deepEqual(readFolderOptions('empty'), [{ key: '.reference', evidence: null, isPrevious: false }]);
  assert.deepEqual(readFolderOptions('folder', { folderNames: ['.reference'] }), [
    { key: '.reference', evidence: '.reference/', isPrevious: false },
  ]);
});

test('plan marks a folder that the file already ignores as previous', () => {
  const plainOption = { key: '.reference', evidence: null, isPrevious: true };
  assert.deepEqual(readFolderOptions('plain', { gitignoreText: '/.reference/\n' }), [plainOption]);
  const partialText = '/.reference/*\n!/.reference/notes.md\n/.reference/clone/\n';
  assert.deepEqual(readFolderOptions('partial', { gitignoreText: partialText }), [{ ...plainOption, isPrevious: false }]);
  const managedText = '# ignore-files: node\n# ignore-files: guard\n**/.env\n# ignore-files: guard\n**/.reference\n**/docs/private\n';
  assert.deepEqual(readFolderOptions('managed', { gitignoreText: managedText }), [
    plainOption,
    { key: 'docs/private', evidence: null, isPrevious: true },
  ]);
});

test('git and docker need the local folder choice, and a pattern in it is refused', () => {
  const projectRoot = createProject('usage');
  const runPreview = (...folderArguments) =>
    runScript('preview', '--target', 'git', '--ide', 'none', '--agents', 'none', '--root', projectRoot, ...folderArguments);
  const missingChoice = runPreview();
  assert.equal(missingChoice.status, 1);
  assert.match(missingChoice.stderr, /--local-folders is required/);
  const patternChoice = runPreview('--local-folders', '.reference,*.log');
  assert.equal(patternChoice.status, 1);
  assert.match(patternChoice.stderr, /not a folder path inside the project: \*\.log/);
});
