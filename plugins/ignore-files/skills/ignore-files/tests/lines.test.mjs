import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanIgnoreLines,
  convertGitignoreLineToDocker,
  dedupeLines,
  normalizeGitignoreLine,
  subtractLines,
} from '../scripts/lib/lines.mjs';

test('cleanIgnoreLines drops comments, blank lines and unescaped trailing spaces', () => {
  assert.deepEqual(cleanIgnoreLines('# head\n\nfoo  \r\nbar\\ \n  \n\\#hash\n'), ['foo', 'bar\\ ', '\\#hash']);
});

test('cleanIgnoreLines turns a trailing carriage return into the [\\r] form', () => {
  assert.deepEqual(cleanIgnoreLines('Icon\r\r\n'), ['Icon[\r]']);
});

test('normalizeGitignoreLine treats **/ on a slash-free pattern as redundant', () => {
  assert.equal(normalizeGitignoreLine('**/.env'), '.env');
  assert.equal(normalizeGitignoreLine('!**/*.example'), '!*.example');
  assert.equal(normalizeGitignoreLine('**/.claude/worktrees/'), '**/.claude/worktrees/');
  assert.equal(normalizeGitignoreLine('**/node_modules/'), 'node_modules/');
});

test('dedupeLines keeps the first occurrence', () => {
  assert.deepEqual(dedupeLines(['**/.env', 'a', '.env', 'a'], normalizeGitignoreLine), ['**/.env', 'a']);
});

test('convertGitignoreLineToDocker anchors slash-free patterns at any depth', () => {
  assert.equal(convertGitignoreLineToDocker('node_modules/'), '**/node_modules/');
  assert.equal(convertGitignoreLineToDocker('/data/'), '/data/');
  assert.equal(convertGitignoreLineToDocker('docs/_build'), 'docs/_build');
  assert.equal(convertGitignoreLineToDocker('!keep.txt'), '!**/keep.txt');
  assert.equal(convertGitignoreLineToDocker('**/*.log'), '**/*.log');
});

test('subtractLines removes lines by normalized key', () => {
  assert.deepEqual(subtractLines(['*.local.*', '/data/'], ['**/*.local.*'], normalizeGitignoreLine), ['/data/']);
});
