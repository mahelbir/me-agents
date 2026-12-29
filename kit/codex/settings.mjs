import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

async function requestCodexConfig(method, params) {
  const server = spawn('codex', ['app-server', '--listen', 'stdio://'], {
    shell: process.platform === 'win32',
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: 15000,
  });
  const replies = createInterface({ input: server.stdout });
  const sendRequest = (request) => server.stdin.write(`${JSON.stringify(request)}\n`);
  server.stdin.on('error', () => server.kill());
  try {
    await once(server, 'spawn');
    sendRequest({ id: 1, method: 'initialize', params: { clientInfo: { name: 'me-agents', version: '1.0' } } });
    for await (const replyLine of replies) {
      const reply = JSON.parse(replyLine);
      if (reply.id !== 1 && reply.id !== 2) continue;
      if (reply.error) throw new Error(`Codex rejected ${method} (error ${reply.error.code}). Check config.toml and retry.`);
      if (reply.id === 2) return reply.result;
      sendRequest({ method: 'initialized' });
      sendRequest({ id: 2, method, params });
    }
    throw new Error(`Codex stopped before answering ${method}. Check your Codex installation and config.toml.`);
  } finally {
    replies.close();
    server.stdin.end();
  }
}

export async function readCodexSettings() {
  const { layers } = await requestCodexConfig('config/read', { includeLayers: true });
  const userLayer = layers?.find(({ name }) => name.type === 'user' && !name.profile);
  if (!userLayer?.config || !userLayer.version) throw new Error('Codex did not return the user settings.');
  return {
    settings: userLayer.config,
    write({ changes }) {
      const edits = changes.map(({ keyPath, value }) => ({ keyPath, value, mergeStrategy: 'replace' }));
      return requestCodexConfig('config/batchWrite', { edits, expectedVersion: userLayer.version });
    },
  };
}
