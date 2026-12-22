import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createTableId, prepareTable, removeOldTables, resolveTableRoot } from '../scripts/decision-table.mjs';

const testRoot = mkdtempSync(join(tmpdir(), 'decision-table-folder-'));
after(() => rmSync(testRoot, { recursive: true, force: true }));

const dayMs = 24 * 60 * 60 * 1000;

function makeOldFolder(folderPath, folderAgeDays, tableTime) {
  mkdirSync(folderPath, { recursive: true });
  writeFileSync(join(folderPath, 'decisions.json'), '{}\n');
  const folderTime = new Date(tableTime.getTime() - folderAgeDays * dayMs);
  utimesSync(folderPath, folderTime, folderTime);
}

test('resolveTableRoot uses the XDG cache folder on Linux', () => {
  assert.equal(resolveTableRoot('linux', { XDG_CACHE_HOME: '/srv/cache' }), join('/srv/cache', 'decision-table'));
});

test('resolveTableRoot falls back to ~/.cache on Linux when XDG_CACHE_HOME is unset or empty', () => {
  assert.equal(resolveTableRoot('linux', {}), join(homedir(), '.cache', 'decision-table'));
  assert.equal(resolveTableRoot('linux', { XDG_CACHE_HOME: '' }), join(homedir(), '.cache', 'decision-table'));
});

test('resolveTableRoot uses the OS temp folder on macOS and Windows', () => {
  for (const platform of ['darwin', 'win32']) {
    assert.equal(resolveTableRoot(platform, { XDG_CACHE_HOME: '/srv/cache' }), join(tmpdir(), 'decision-table'));
  }
});

test('createTableId names the table after its file, the local time and a random number', () => {
  const tableTime = new Date(2026, 11, 3, 14, 32, 5);
  assert.match(createTableId('/work/Review Plan.json', tableTime), /^review-plan-20261203-143205-\d{1,5}$/);
  assert.match(createTableId('/work/backup.v2.json', tableTime), /^backup-v2-20261203-143205-\d{1,5}$/);
  assert.match(createTableId('/work/.json', tableTime), /^table-20261203-143205-\d{1,5}$/);
});

test('removeOldTables removes only table folders older than seven days', () => {
  const tableRoot = join(testRoot, 'cleanup');
  const tableTime = new Date();
  makeOldFolder(join(tableRoot, 'old-table'), 8, tableTime);
  makeOldFolder(join(tableRoot, 'recent-table'), 6, tableTime);
  const oldFilePath = join(tableRoot, 'old-file.txt');
  writeFileSync(oldFilePath, '');
  utimesSync(oldFilePath, new Date(tableTime.getTime() - 8 * dayMs), new Date(tableTime.getTime() - 8 * dayMs));
  removeOldTables(tableRoot, tableTime);
  assert.deepEqual(readdirSync(tableRoot).sort(), ['old-file.txt', 'recent-table']);
});

test('removeOldTables does nothing when the table root does not exist', () => {
  assert.doesNotThrow(() => removeOldTables(join(testRoot, 'missing-root')));
});

test('prepareTable moves table.json into a new table folder beside the page files', () => {
  const tableRoot = join(testRoot, 'prepare');
  const tableTime = new Date();
  makeOldFolder(join(tableRoot, 'old-table'), 8, tableTime);
  const tableFilePath = join(testRoot, 'Review.json');
  const tableJson = '{ "title": "Sunucu bakımı: ığüşöç İĞÜŞÖÇ", "rows": [] }\n';
  writeFileSync(tableFilePath, tableJson);
  const tableDir = prepareTable(tableFilePath, tableRoot, tableTime);
  assert.equal(dirname(tableDir), tableRoot);
  assert.match(basename(tableDir), /^review-\d{8}-\d{6}-\d{1,5}$/);
  assert.deepEqual(readdirSync(tableRoot), [basename(tableDir)]);
  assert.equal(existsSync(tableFilePath), false);
  assert.deepEqual(readdirSync(tableDir).sort(), ['index.css', 'index.html', 'index.js', 'table.js', 'table.json']);
  assert.equal(readFileSync(join(tableDir, 'table.json'), 'utf8'), tableJson);
});

test('prepareTable hands the page its table and its folder name, whatever address serves it', () => {
  const tableFilePath = join(testRoot, 'served.json');
  writeFileSync(tableFilePath, '{ "title": "Sunucu bakımı: ığüşöç İĞÜŞÖÇ", "rows": [] }\n');
  const tableDir = prepareTable(tableFilePath, join(testRoot, 'served'));
  const pageWindow = {};
  runInNewContext(readFileSync(join(tableDir, 'table.js'), 'utf8'), { window: pageWindow });
  assert.equal(pageWindow.decisionTableId, basename(tableDir));
  assert.equal(pageWindow.decisionTable.title, 'Sunucu bakımı: ığüşöç İĞÜŞÖÇ');
});
