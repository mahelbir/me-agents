import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readComposeVolumeSources } from '../scripts/lib/compose-file.mjs';

test('readComposeVolumeSources reads the project paths of bind mounts in every syntax', () => {
  const composeText = [
    'services:',
    '  app:',
    '    ports:',
    "      - '${HOST:-127.0.0.1}:${PORT}:80'",
    '    env_file:',
    '      - ./.env.compose',
    '    volumes:',
    '      - .:/repo',
    '      - ./data/storage:/app/storage',
    '      - "./logs:/app/logs:ro"',
    '      - ${CACHE_DIR:-./cache}:/cache',
    '      - ${PWD}/backups:/backups',
    '      # - ./old:/old',
    '      - pnpm-store:/pnpm-store',
    '      - /var/run/docker.sock:/var/run/docker.sock',
    '      - ~/.aws:/root/.aws',
    '      - type: bind',
    '        source: ./uploads',
    '        target: /app/uploads',
    '  db:',
    '    volumes: ["./pg:/var/lib/postgresql/data", "./logs:/logs"]',
  ].join('\n');
  assert.deepEqual(readComposeVolumeSources(composeText), [
    '.',
    './data/storage',
    './logs',
    './cache',
    './backups',
    './uploads',
    './pg',
  ]);
});
