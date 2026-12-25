import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../scripts/watch-threads.mjs', import.meta.url));
const testRoot = mkdtempSync(join(tmpdir(), 'watch-threads-'));
after(() => rmSync(testRoot, { recursive: true, force: true }));

const fakeGhText = `#!${process.execPath}
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const ghArgs = process.argv.slice(2);
if (ghArgs[0] === 'event') {
  writeFileSync(join(__dirname, 'listening'), ghArgs.join(' '));
  setInterval(() => existsSync(join(__dirname, 'event')) && console.log('event'), 50);
} else {
  const apiPath = ghArgs.find((ghArg) => ghArg === 'user' || ghArg.includes('/'));
  const reply = JSON.parse(readFileSync(join(__dirname, 'replies.json'), 'utf8'))[apiPath];
  if (reply === undefined) {
    console.error('gh: no reply for ' + apiPath);
    process.exit(1);
  }
  console.log(JSON.stringify(ghArgs.includes('--slurp') ? [reply] : reply));
}
`;

function createComment(id, login, body) {
  return { id, body, user: { login }, updated_at: '2026-12-25T10:00:00Z' };
}

function createProject({ threads, comments = {}, runs = [], reviews = [], checkRuns = [] }) {
  const repoPath = 'repos/up/stream';
  const replies = { user: { login: 'me' }, 'search/issues': { items: [] } };
  for (const { number, isPull = false, state = 'open', updatedAt = 't1', labels = [], isInvolved = true, isUnreadable = false } of threads) {
    const issue = {
      number,
      state,
      labels,
      title: `Thread ${number}`,
      locked: false,
      html_url: `https://github.com/up/stream/issues/${number}`,
      updated_at: updatedAt,
      ...(isPull && { pull_request: {} }),
    };
    if (isInvolved) replies['search/issues'].items.push(issue);
    if (isUnreadable) continue;
    replies[`${repoPath}/issues/${number}`] = issue;
    replies[`${repoPath}/issues/${number}/comments`] = comments[number] ?? [];
    if (!isPull) continue;
    replies[`${repoPath}/pulls/${number}`] = { state, merged: false, draft: false, mergeable: true, head: { sha: 'abc' } };
    replies[`${repoPath}/pulls/${number}/reviews`] = reviews;
    replies[`${repoPath}/pulls/${number}/comments`] = [];
  }
  replies[`${repoPath}/actions/runs`] = { workflow_runs: runs };
  replies[`${repoPath}/commits/abc/check-suites`] = { check_suites: [] };
  replies[`${repoPath}/commits/abc/check-runs`] = { check_runs: checkRuns };
  replies[`${repoPath}/commits/abc/status`] = { sha: 'abc', state: 'pending', total_count: 0, statuses: [] };
  return replies;
}

function createFakeGithub(testName) {
  const homeDir = join(testRoot, testName);
  const binDir = join(homeDir, 'bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, 'gh'), fakeGhText);
  chmodSync(join(binDir, 'gh'), 0o755);
  return {
    binDir,
    watchDir: join(homeDir, '.agents/data/contribute-me/up/stream/watch'),
    reply: (project) => writeFileSync(join(binDir, 'replies.json'), JSON.stringify(createProject(project))),
    run: (...watchArgs) =>
      new Promise((resolve) => {
        const watchEnv = { ...process.env, HOME: homeDir, USERPROFILE: homeDir, PATH: binDir + delimiter + process.env.PATH };
        const watchRun = spawn(process.execPath, [scriptPath, ...watchArgs], { env: watchEnv });
        const output = { stdout: '', stderr: '' };
        watchRun.stdout.on('data', (chunk) => (output.stdout += chunk));
        watchRun.stderr.on('data', (chunk) => (output.stderr += chunk));
        watchRun.on('close', (exitCode) => resolve({ ...output, exitCode }));
      }),
  };
}

async function waitFor(isReady) {
  while (!isReady()) await new Promise((resolve) => setTimeout(resolve, 20));
}

const posixOptions = { skip: process.platform === 'win32', concurrency: true, timeout: 30_000 };

test('a wrong command prints the usage and exits with 3', posixOptions, async () => {
  const github = createFakeGithub('usage');
  for (const watchArgs of [[], ['stream'], ['up/..'], ['up/stream', 'more'], ['up/stream', '--interval', 'soon'], ['up/stream', '--thread', 'x'], ['up/stream', '--wrong']]) {
    const watchRun = await github.run(...watchArgs);
    assert.equal(watchRun.exitCode, 3);
    assert.match(watchRun.stderr, /usage: watch-threads\.mjs <owner>\/<repo>/);
  }
});

test('the first look only remembers, the next one reports what others added', posixOptions, async () => {
  const github = createFakeGithub('comments');
  const oldComment = createComment(1, 'maintainer', 'old question');
  github.reply({ threads: [{ number: 7 }], comments: { 7: [oldComment] } });
  const firstLook = await github.run('up/stream', '--once');
  assert.match(firstLook.stdout, /^WATCHING issue .*\/issues\/7 "Thread 7"\nNO CHANGE\n$/);

  const newComments = [oldComment, createComment(2, 'me', 'my answer'), createComment(3, 'maintainer', 'thanks,\nmerging')];
  github.reply({ threads: [{ number: 7, updatedAt: 't2', labels: [{ name: 'bug' }] }], comments: { 7: newComments } });
  const secondLook = await github.run('up/stream', '--once');
  assert.equal(secondLook.exitCode, 0);
  assert.match(secondLook.stdout, /^CHANGED issue .*\/issues\/7/);
  assert.match(secondLook.stdout, /comment 3 by maintainer .*: thanks, merging/);
  assert.match(secondLook.stdout, /labels: bug/);
  assert.doesNotMatch(secondLook.stdout, /old question|my answer/);

  assert.equal((await github.run('up/stream', '--once')).stdout, 'NO CHANGE\n');
});

test('CI reports its start, its end and failed checks, but not the wait for approval', posixOptions, async () => {
  const github = createFakeGithub('checks');
  const threads = [{ number: 8, isPull: true }];
  const createRun = (conclusion) => ({ id: 5, name: 'Tests', run_attempt: 1, conclusion });
  github.reply({ threads });
  await github.run('up/stream', '--once');

  github.reply({ threads, runs: [createRun('action_required')] });
  assert.equal((await github.run('up/stream', '--once')).stdout, 'NO CHANGE\n');
  github.reply({ threads, runs: [createRun(null)] });
  assert.match((await github.run('up/stream', '--once')).stdout, /CI workflow Tests 5 attempt 1: started/);
  github.reply({ threads, runs: [createRun('failure')], checkRuns: [{ id: 6, name: 'windows', conclusion: 'failure' }] });
  const lastLook = await github.run('up/stream', '--once');
  assert.match(lastLook.stdout, /CI workflow Tests 5 attempt 1: failure/);
  assert.match(lastLook.stdout, /failed check 6: windows \(failure\)/);
});

test('a thread nobody touched is not read again, and one that cannot be read exits with 1', posixOptions, async () => {
  const github = createFakeGithub('unreadable');
  github.reply({ threads: [{ number: 9, state: 'closed' }] });
  await github.run('up/stream', '--once');
  github.reply({ threads: [{ number: 9, state: 'closed', isUnreadable: true }] });
  assert.equal((await github.run('up/stream', '--once')).stdout, 'NO CHANGE\n');

  github.reply({ threads: [{ number: 9, state: 'closed', updatedAt: 't2', isUnreadable: true }] });
  const failedLook = await github.run('up/stream', '--once');
  assert.equal(failedLook.exitCode, 1);
  assert.match(failedLook.stderr, /no reply for repos\/up\/stream\/issues\/9/);
});

test('a thread named once stays watched until it closes', posixOptions, async () => {
  const github = createFakeGithub('named');
  const createReplies = (state, comments) => ({ threads: [{ number: 12, state, isInvolved: false, updatedAt: `${state}${comments.length}` }], comments: { 12: comments } });
  github.reply(createReplies('open', []));
  assert.equal((await github.run('up/stream', '--once')).stdout, 'NO CHANGE\n');
  assert.match((await github.run('up/stream', '--once', '--thread', '12')).stdout, /^WATCHING issue .*\/issues\/12/);

  const comments = [createComment(1, 'maintainer', 'go ahead')];
  github.reply(createReplies('open', comments));
  assert.match((await github.run('up/stream', '--once')).stdout, /comment 1 by maintainer .*: go ahead/);
  github.reply(createReplies('closed', comments));
  assert.match((await github.run('up/stream', '--once')).stdout, /state: closed/);
  github.reply(createReplies('closed', [...comments, createComment(2, 'maintainer', 'late remark')]));
  assert.equal((await github.run('up/stream', '--once')).stdout, 'NO CHANGE\n');
});

test('an event on an open pull request ends the watch long before the next look', posixOptions, async () => {
  const github = createFakeGithub('event');
  const threads = [{ number: 8, isPull: true }];
  github.reply({ threads });
  const watchStart = Date.now();
  const watchRun = github.run('up/stream', '--interval', '600');
  await waitFor(() => existsSync(join(github.watchDir, '8.json')) && existsSync(join(github.binDir, 'listening')));
  const review = { ...createComment(4, 'maintainer', 'one fix please'), state: 'CHANGES_REQUESTED' };
  github.reply({ threads, reviews: [review] });
  writeFileSync(join(github.binDir, 'event'), '');
  const { exitCode, stdout } = await watchRun;
  assert.equal(exitCode, 0);
  assert.match(stdout, /review 4 by maintainer CHANGES_REQUESTED .*: one fix please/);
  assert.ok(Date.now() - watchStart < 20_000);
});

test('a watch ends when a newer one takes over or its days are up', posixOptions, async () => {
  const github = createFakeGithub('ends');
  github.reply({ threads: [{ number: 7 }] });
  const oldWatch = github.run('up/stream', '--interval', '1');
  await waitFor(() => existsSync(join(github.watchDir, '7.json')));
  writeFileSync(join(github.watchDir, 'watch.pid'), '1');
  assert.equal((await oldWatch).exitCode, 5);

  const shortWatch = await github.run('up/stream', '--interval', '1', '--days', '0.00001');
  assert.equal(shortWatch.exitCode, 4);
  assert.match(shortWatch.stdout, /EXPIRED/);
});
