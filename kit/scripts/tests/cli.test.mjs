import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {createWizard, showUsage, yesNo} from '../cli.mjs';

test('rejects duplicate and invalid answers before starting work', () => {
  const options = {apply: yesNo};
  assert.throws(() => createWizard('sample', ['--apply', 'maybe'], options), /expects/);
  assert.throws(() => createWizard('sample', ['--apply=yes', '--apply=no'], options), /Duplicate/);
});

test('uses explicit flags without prompting', async () => {
  const wizard = createWizard('sample', ['--apply=no', '--mode', 'check'], {apply: yesNo, mode: ['check', 'write']});
  assert.equal(await wizard.confirm('apply', 'Apply?', 'yes'), false);
  assert.equal(await wizard.choose('mode', 'Mode'), 'check');
});

test('positional usage enforces both argument limits and accepts help', t => {
  const output = t.mock.method(console, 'log', () => {});
  assert.equal(showUsage(['--help'], 'sample <file>', 1), true);
  assert.equal(output.mock.calls[0].arguments[0], 'Usage: sample <file>');
  assert.equal(showUsage(['one'], 'sample <file>', 1), false);
  assert.throws(() => showUsage([], 'sample', 1), /Usage/);
  assert.throws(() => showUsage(['one', 'two'], 'sample', 1), /Usage/);
});

test('a linked entry runs once and refuses missing answers without a terminal', t => {
  const root = mkdtempSync(join(tmpdir(), 'cli tests-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  mkdirSync(join(root, 'tools'));
  symlinkSync(join(root, 'tools'), join(root, 'bin'), 'junction');
  writeFileSync(join(root, 'tools/entry.mjs'), `
    import {createWizard, runDirect, yesNo} from ${JSON.stringify(new URL('../cli.mjs', import.meta.url).href)};
    await runDirect(import.meta.url, async args => {
      const wizard = createWizard('example', args, {host: 'name', apply: yesNo});
      const host = await wizard.ask('host', 'Server');
      if (await wizard.confirm('apply', 'Apply?', 'yes')) console.log(host);
    });
  `);
  const run = (...args) => spawnSync(process.execPath, [join(root, 'bin/entry.mjs'), ...args], {
    encoding: 'utf8', input: '', timeout: 5000,
  });
  assert.match(run().stderr, /Missing --host/);
  assert.match(run('--host', 'demo').stderr, /Missing --apply/);
  assert.equal(run('--host', 'demo', '--apply', 'yes').stdout.trim(), 'demo');
});
