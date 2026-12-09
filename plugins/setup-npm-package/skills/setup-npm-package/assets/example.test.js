import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as pkg from '../src/index.js';

test('placeholder — replace with real assertions once src/index.js exports something', () => {
    assert.equal(typeof pkg, 'object');
});