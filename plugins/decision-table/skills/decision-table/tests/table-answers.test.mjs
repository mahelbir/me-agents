import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { readNewerSave, waitForTableSave } from '../scripts/decision-table.mjs';

const testRoot = mkdtempSync(join(tmpdir(), 'decision-table-answers-'));
after(() => rmSync(testRoot, { recursive: true, force: true }));

const tableId = 'review-20261203-143205-1234';

function createSaveText(saveFields = {}) {
  return JSON.stringify(
    {
      tableId,
      savedAt: '2026-12-03T11:32:05.000Z',
      decisionCounts: { yes: 1, no: 1, unclear: 0, pending: 0 },
      tableNote: 'Fix the backups first.',
      rows: [
        { id: '1', decision: 'yes', isUnclear: false, note: 'Set the time to 03:00.' },
        { id: '2', decision: 'no', isUnclear: false, note: '' },
      ],
      ...saveFields,
    },
    null,
    2,
  );
}

test('readNewerSave accepts a whole save of this table that is newer than the known one', () => {
  const saveText = createSaveText();
  assert.equal(readNewerSave(`\n${saveText}\n`, tableId, ''), saveText);
  assert.equal(readNewerSave(saveText, tableId, '2026-12-03T11:00:00.000Z'), saveText);
});

test('readNewerSave ignores a save of another table', () => {
  assert.equal(readNewerSave(createSaveText({ tableId: 'other-20261203-143205-99' }), tableId, ''), null);
});

test('readNewerSave ignores a save that is not newer than decisions.json', () => {
  const saveText = createSaveText();
  assert.equal(readNewerSave(saveText, tableId, '2026-12-03T11:32:05.000Z'), null);
  assert.equal(readNewerSave(saveText, tableId, '2026-12-03T12:00:00.000Z'), null);
});

test('readNewerSave ignores a partial copy and text that is not a save', () => {
  assert.equal(readNewerSave(createSaveText().slice(0, -20), tableId, ''), null);
  assert.equal(readNewerSave(createSaveText({ savedAt: 1764761525000 }), tableId, ''), null);
  assert.equal(readNewerSave('backup.sh', tableId, ''), null);
  assert.equal(readNewerSave('', tableId, ''), null);
});

test('waitForTableSave writes a newer save to decisions.json and ignores it on the next wait', async () => {
  const tableDir = join(testRoot, tableId);
  mkdirSync(tableDir);
  const saveText = createSaveText();
  assert.equal(await waitForTableSave(tableDir, 0, async () => `${saveText}\n`), saveText);
  assert.equal(readFileSync(join(tableDir, 'decisions.json'), 'utf8'), `${saveText}\n`);
  assert.equal(await waitForTableSave(tableDir, 0, async () => saveText), null);
  const laterSaveText = createSaveText({ savedAt: '2026-12-03T11:40:00.000Z', tableNote: 'The backups are complete.' });
  assert.equal(await waitForTableSave(tableDir, 0, async () => laterSaveText), laterSaveText);
  assert.equal(readFileSync(join(tableDir, 'decisions.json'), 'utf8'), `${laterSaveText}\n`);
});

test('waitForTableSave with 0 minutes reads the clipboard once and returns null without a save', async () => {
  const tableDir = join(testRoot, 'review-20261203-150000-5');
  mkdirSync(tableDir);
  let clipboardReadCount = 0;
  const saveText = await waitForTableSave(tableDir, 0, async () => {
    clipboardReadCount += 1;
    return 'not a save';
  });
  assert.equal(saveText, null);
  assert.equal(clipboardReadCount, 1);
});
