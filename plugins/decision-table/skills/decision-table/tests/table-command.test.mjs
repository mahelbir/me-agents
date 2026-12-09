import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../scripts/decision-table.mjs', import.meta.url));
const testRoot = mkdtempSync(join(tmpdir(), 'decision-table-command-'));
after(() => rmSync(testRoot, { recursive: true, force: true }));

function runTableScript(commandArgs, commandPath = scriptPath) {
  return spawnSync(process.execPath, [commandPath, ...commandArgs], { encoding: 'utf8' });
}

test('an unknown or incomplete command prints the usage and exits with 3', () => {
  for (const commandArgs of [[], ['ask'], ['wait'], ['list', 'review.json']]) {
    const commandRun = runTableScript(commandArgs);
    assert.equal(commandRun.status, 3);
    assert.match(commandRun.stderr, /^decision-table: usage: decision-table\.mjs ask <table\.json>/);
  }
});

test('ask without a table file exits with 3', () => {
  const commandRun = runTableScript(['ask', join(testRoot, 'missing.json')]);
  assert.equal(commandRun.status, 3);
  assert.match(commandRun.stderr, /no table file at /);
});

test('wait and open on a folder without a table page exit with 3', () => {
  for (const tableCommand of ['wait', 'open']) {
    const commandRun = runTableScript([tableCommand, testRoot]);
    assert.equal(commandRun.status, 3);
    assert.match(commandRun.stderr, /no table page at /);
  }
});

test('ask and wait reject minutes that are not a whole number', () => {
  const tableDir = join(testRoot, 'review-20261203-143205-1');
  mkdirSync(tableDir);
  writeFileSync(join(tableDir, 'index.html'), '');
  const tableFilePath = join(testRoot, 'review.json');
  writeFileSync(tableFilePath, '{}');
  for (const commandArgs of [['wait', tableDir, '1.5'], ['wait', tableDir, '-1'], ['ask', tableFilePath, 'soon']]) {
    const commandRun = runTableScript(commandArgs);
    assert.equal(commandRun.status, 3);
    assert.match(commandRun.stderr, /minutes must be a whole number/);
  }
});

test('the script runs through a symlink, as an installed skill does', { skip: process.platform === 'win32' }, () => {
  const linkPath = join(testRoot, 'decision-table-link.mjs');
  symlinkSync(scriptPath, linkPath);
  const commandRun = runTableScript([], linkPath);
  assert.equal(commandRun.status, 3);
  assert.match(commandRun.stderr, /usage: /);
});
