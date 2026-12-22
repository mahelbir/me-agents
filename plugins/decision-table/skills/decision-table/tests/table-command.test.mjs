import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../scripts/decision-table.mjs', import.meta.url));
const testRoot = mkdtempSync(join(tmpdir(), 'decision-table-command-'));
after(() => rmSync(testRoot, { recursive: true, force: true }));

function runTableScript(commandArgs, commandPath = scriptPath, commandEnv = process.env) {
  return spawnSync(process.execPath, [commandPath, ...commandArgs], { encoding: 'utf8', env: commandEnv });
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

test('ask without a default browser hands the page to the agent and never to the .html app', { skip: process.platform === 'win32' }, () => {
  const commandDir = join(testRoot, 'commands');
  mkdirSync(commandDir);
  writeFileSync(join(commandDir, 'open'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const tableFilePath = join(testRoot, 'handover.json');
  writeFileSync(tableFilePath, '{ "title": "Plan", "rows": [{ "id": "1" }] }');
  const commandEnv = { ...process.env, PATH: commandDir, TMPDIR: testRoot, XDG_CACHE_HOME: testRoot };
  const commandRun = runTableScript(['ask', tableFilePath, '0'], scriptPath, commandEnv);
  assert.equal(commandRun.status, 1);
  const [tableId] = readdirSync(join(testRoot, 'decision-table'));
  const tableDir = join(testRoot, 'decision-table', tableId);
  assert.ok(commandRun.stderr.includes(`${join(tableDir, 'index.html')} in a built-in browser`));
  assert.ok(commandRun.stderr.includes(`wait "${tableDir}"`));
});

test('the script runs through a symlink, as an installed skill does', { skip: process.platform === 'win32' }, () => {
  const linkPath = join(testRoot, 'decision-table-link.mjs');
  symlinkSync(scriptPath, linkPath);
  const commandRun = runTableScript([], linkPath);
  assert.equal(commandRun.status, 3);
  assert.match(commandRun.stderr, /usage: /);
});
