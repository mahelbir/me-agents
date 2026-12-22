import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { afterEach, mock, test } from 'node:test';
import tls from 'node:tls';

const requestUrl = 'https://templates.example/archive';
const requestInit = { method: 'POST' };
const testOptions = { skip: !tls.setDefaultCACertificates && 'this Node.js cannot change its default certificates' };

let moduleNumber = 0;

function readFingerprints(...certificateTypes) {
  const certificates = certificateTypes.flatMap((certificateType) => tls.getCACertificates(certificateType));
  return new Set(certificates.map((certificate) => new X509Certificate(certificate).fingerprint256));
}

async function mockFetch(fetchReplies) {
  const fetchCalls = [];
  mock.method(globalThis, 'fetch', async (...fetchArguments) => {
    fetchCalls.push({ fetchArguments, fingerprints: readFingerprints('default') });
    const fetchReply = fetchReplies[fetchCalls.length - 1];
    if (fetchReply instanceof Error) throw fetchReply;
    return fetchReply;
  });
  moduleNumber += 1;
  const { fetchBundledCaFirst } = await import(`../scripts/lib/fetch.mjs?${moduleNumber}`);
  return { fetchCalls, fetchBundledCaFirst };
}

function createFetchError(errorCode) {
  return Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(errorCode), { code: errorCode }) });
}

afterEach(() => {
  mock.restoreAll();
  delete process.env.NODE_USE_SYSTEM_CA;
});

test('fetchBundledCaFirst leaves the certificates alone without NODE_USE_SYSTEM_CA', testOptions, async () => {
  delete process.env.NODE_USE_SYSTEM_CA;
  const fingerprints = readFingerprints('default');
  const { fetchCalls, fetchBundledCaFirst } = await mockFetch(['archive']);
  assert.equal(await fetchBundledCaFirst(requestUrl, requestInit), 'archive');
  assert.deepEqual(fetchCalls, [{ fetchArguments: [requestUrl, requestInit], fingerprints }]);
});

test('fetchBundledCaFirst connects with the bundled certificates first', testOptions, async () => {
  process.env.NODE_USE_SYSTEM_CA = '1';
  const { fetchCalls, fetchBundledCaFirst } = await mockFetch(['archive']);
  assert.equal(await fetchBundledCaFirst(requestUrl, requestInit), 'archive');
  assert.deepEqual(fetchCalls, [
    { fetchArguments: [requestUrl, requestInit], fingerprints: readFingerprints('bundled', 'extra') },
  ]);
});

test('fetchBundledCaFirst adds the system certificates after a certificate error and keeps them', testOptions, async () => {
  process.env.NODE_USE_SYSTEM_CA = '1';
  const fingerprints = readFingerprints('bundled', 'extra', 'system');
  const { fetchCalls, fetchBundledCaFirst } = await mockFetch([
    createFetchError('SELF_SIGNED_CERT_IN_CHAIN'),
    'archive',
    'second archive',
  ]);
  assert.equal(await fetchBundledCaFirst(requestUrl, requestInit), 'archive');
  assert.equal(await fetchBundledCaFirst(requestUrl, requestInit), 'second archive');
  assert.equal(fetchCalls.length, 3);
  assert.deepEqual(fetchCalls[1], { fetchArguments: [requestUrl, requestInit], fingerprints });
  assert.deepEqual(fetchCalls[2], { fetchArguments: [requestUrl, requestInit], fingerprints });
});

test('fetchBundledCaFirst sends a request once when the failure is not about certificates', testOptions, async () => {
  process.env.NODE_USE_SYSTEM_CA = '1';
  const resetError = createFetchError('ECONNRESET');
  const { fetchCalls, fetchBundledCaFirst } = await mockFetch([resetError]);
  await assert.rejects(fetchBundledCaFirst(requestUrl, requestInit), resetError);
  assert.equal(fetchCalls.length, 1);
});
