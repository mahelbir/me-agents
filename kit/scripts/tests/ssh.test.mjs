import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkAlias, parseSettings, quoteRemote, validateLogin} from '../ssh.mjs';

test('SSH inputs stay inside their argument boundaries', () => {
  for (const alias of ['-v', 'a;id', 'name user', 'name\nbad']) assert.throws(() => checkAlias(alias));
  assert.throws(() => validateLogin('host', 'root', '65536'));
  assert.equal(quoteRemote("a'b"), "'a'\\''b'");
  assert.deepEqual(parseSettings('os=debian\r\nx=a=b'), {os: 'debian', x: 'a=b'});
});
