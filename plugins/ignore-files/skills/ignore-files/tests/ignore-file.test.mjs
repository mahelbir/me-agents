import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseIgnoreFile, parseTemplateKeyList, renderIgnoreFile } from '../scripts/lib/ignore-file.mjs';

test('parseIgnoreFile reports a missing file', () => {
  assert.equal(parseIgnoreFile(undefined).fileState, 'missing');
});

test('parseIgnoreFile reads the managed header and both project blocks', () => {
  const parsed = parseIgnoreFile(
    [
      'stray',
      '# ignore-files: node,macos',
      'node_modules/',
      '# ignore-files: project',
      '# note',
      '/data/',
      '# ignore-files: guard',
      '**/.env',
      '# ignore-files: project',
      '!/.env.test',
    ].join('\n'),
  );
  assert.equal(parsed.fileState, 'managed');
  assert.deepEqual(parsed.previousKeys, ['node', 'macos']);
  assert.deepEqual(parsed.projectLines, ['stray', '/data/']);
  assert.deepEqual(parsed.overrideLines, ['!/.env.test']);
});

test('parseIgnoreFile reads a file without a guard block as one project block', () => {
  const parsed = parseIgnoreFile('# ignore-files: node\nnode_modules/\n# ignore-files: project\n/data/\n!/.env.test\n');
  assert.deepEqual(parsed.projectLines, ['/data/', '!/.env.test']);
  assert.deepEqual(parsed.overrideLines, []);
});

test('parseIgnoreFile drops a Toptal block and keeps the lines around it', () => {
  const fileText = [
    '# Created by https://www.toptal.com/developers/gitignore/api/node,jetbrains+all',
    '# Edit at https://www.toptal.com/developers/gitignore?templates=node,jetbrains+all',
    'node_modules/',
    '# End of https://www.toptal.com/developers/gitignore/api/node,jetbrains+all',
    '',
    '/data/',
  ].join('\n');
  const parsed = parseIgnoreFile(fileText);
  assert.equal(parsed.fileState, 'toptal');
  assert.deepEqual(parsed.previousKeys, ['node', 'jetbrains+all']);
  assert.deepEqual(parsed.candidateLines, ['/data/']);
});

test('parseIgnoreFile keeps every line when a Toptal block never closes', () => {
  const parsed = parseIgnoreFile('# Created by https://www.toptal.com/developers/gitignore/api/node\nnode_modules/\n/data/\n');
  assert.deepEqual(parsed.candidateLines, ['node_modules/', '/data/']);
});

test('parseTemplateKeyList decodes URL-encoded keys', () => {
  assert.deepEqual(parseTemplateKeyList('c%2B%2B, Node'), ['c++', 'node']);
});

test('renderIgnoreFile writes the five blocks with a blank line before each later block', () => {
  const fileText = renderIgnoreFile({
    templateKeys: ['linux', 'node'],
    headSections: [['a', 'b'], ['c']],
    projectLines: ['/data/'],
    guardSections: [['**/.env'], [], ['!**/*.example']],
    overrideLines: ['!/.env.test'],
    closingGuardLines: ['**/.reference'],
  });
  assert.equal(
    fileText,
    [
      '# ignore-files: linux,node',
      'a',
      'b',
      '',
      'c',
      '',
      '# ignore-files: project',
      '/data/',
      '',
      '# ignore-files: guard',
      '**/.env',
      '',
      '!**/*.example',
      '',
      '# ignore-files: project',
      '!/.env.test',
      '',
      '# ignore-files: guard',
      '**/.reference',
      '',
    ].join('\n'),
  );
});
