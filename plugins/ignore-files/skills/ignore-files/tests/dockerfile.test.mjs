import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createDockerMatcher,
  findCopyReincludes,
  findSecretReincludes,
  readDockerfileCopySources,
} from '../scripts/lib/dockerfile.mjs';

test('readDockerfileCopySources reads context sources and skips the rest', () => {
  const dockerfileText = [
    'FROM node:26 AS build',
    'COPY --from=ghcr.io/pnpm/pnpm:12 /opt/pnpm /opt/pnpm',
    'COPY --chown=node:node package.json pnpm-lock.yaml ./',
    'COPY ["apps/api", "/srv/api"]',
    'ADD https://example.com/file.tgz /tmp/',
    'COPY $APP_DIR /app',
    'COPY src/*.ts \\',
    '  ./src/',
    '# COPY ignored.txt /x',
    'COPY ./target/app.jar /app.jar',
    'COPY . .',
    'COPY <<EOF /etc/conf',
  ].join('\n');
  assert.deepEqual(readDockerfileCopySources(dockerfileText), [
    'package.json',
    'pnpm-lock.yaml',
    'apps/api',
    'src',
    'target/app.jar',
  ]);
});

test('createDockerMatcher follows last-match-wins and parent folders', () => {
  const isExcluded = createDockerMatcher(['**/node_modules', '**/dist', '!dist', 'README.md', '[Dd]ocs']);
  assert.equal(isExcluded('node_modules'), true);
  assert.equal(isExcluded('apps/api/node_modules/x/index.js'), true);
  assert.equal(isExcluded('dist/app.js'), false);
  assert.equal(isExcluded('apps/api/dist'), true);
  assert.equal(isExcluded('README.md'), true);
  assert.equal(isExcluded('apps/README.md'), false);
  assert.equal(isExcluded('docs/a.md'), true);
});

test('createDockerMatcher lets a folder re-include reach only files the folder rule excluded, as BuildKit does', () => {
  const isExcluded = createDockerMatcher(['**/.env', '!/config/']);
  assert.equal(isExcluded('config/.env'), true);
  assert.equal(isExcluded('config/app.json'), false);
});

test('createDockerMatcher reads an unclosed bracket as a literal', () => {
  const isExcluded = createDockerMatcher(['/docs/[draft']);
  assert.equal(isExcluded('docs/[draft'), true);
  assert.equal(isExcluded('docs/draft'), false);
});

test('readDockerfileCopySources skips heredoc bodies and heredoc sources', () => {
  const dockerfileText = [
    'FROM x',
    'COPY --chmod=755 <<EOF /usr/local/bin/start',
    'add dist /x',
    'EOF',
    'RUN <<-SCRIPT',
    '\tCOPY secrets /y',
    '\tSCRIPT',
    'COPY src /src',
  ].join('\n');
  assert.deepEqual(readDockerfileCopySources(dockerfileText), ['src']);
});

test('findCopyReincludes re-adds a copied path that a rule excludes', () => {
  const dockerfiles = [{ dockerfilePath: 'Dockerfile', dockerfileText: 'FROM x\nCOPY target/app.jar /app.jar\nCOPY src /src\n' }];
  const copyReincludes = findCopyReincludes(dockerfiles, ['**/target', '**/node_modules']);
  assert.deepEqual(copyReincludes, [{ line: '!target/app.jar', dockerfilePath: 'Dockerfile', copySource: 'target/app.jar' }]);
});

test('findSecretReincludes flags a negation that brings a secret back', () => {
  const secretLines = ['**/.env', '**/.env.*', '**/*.pem'];
  assert.deepEqual(
    findSecretReincludes(
      ['!.env', '!**/*.example', '!certs/server.pem', '!/data/', '!**/.env.test', '!/certs/*.pem', '!/storage/*/*.example.*'],
      secretLines,
    ),
    ['!.env', '!certs/server.pem', '!**/.env.test', '!/certs/*.pem'],
  );
});
