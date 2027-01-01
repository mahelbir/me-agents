import assert from 'node:assert/strict';
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {normalizePath, readOptional, withFileLock, writeAtomic} from '../storage.mjs';

test('Windows comparisons normalize casing, separators and extended paths without folding Unix paths', () => {
  const expected = normalizePath('C:/Users/Ada/.ssh/config', 'win32');
  assert.equal(normalizePath('c:\\users\\ADA\\.ssh\\config', 'win32'), expected);
  assert.equal(normalizePath('\\\\?\\C:\\Users\\Ada\\.ssh\\config', 'win32'), expected);
  assert.equal(normalizePath('\\\\?\\UNC\\Host\\Share\\File', 'win32'), normalizePath('//host/share/file', 'win32'));
  assert.notEqual(normalizePath('/home/Ada', 'linux'), normalizePath('/home/ada', 'linux'));
});

test('concurrent changes are serialized and rejected changes preserve the last valid file', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'depo ö '));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const file = join(folder, 'shared.json');
  const append = tag => withFileLock(file, async () => {
    const tags = JSON.parse(await readOptional(file) ?? '[]');
    await writeAtomic(file, JSON.stringify([...tags, tag]));
  });
  await Promise.all(['claude', 'codex', 'agy'].map(append));
  assert.deepEqual(JSON.parse(await readOptional(file)).sort(), ['agy', 'claude', 'codex']);
  await assert.rejects(withFileLock(file, () => withFileLock(file, () => writeAtomic(file, 'bad'), 0)), /Busy/);
  assert.equal(JSON.parse(await readOptional(file)).length, 3);
  assert.deepEqual(await readdir(folder), ['shared.json']);
});
