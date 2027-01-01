import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWizard, yesNo} from '../cli.mjs';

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
