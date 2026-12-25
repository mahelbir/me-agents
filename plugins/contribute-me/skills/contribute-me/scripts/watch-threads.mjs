#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const usageText = [
  'usage: watch-threads.mjs <owner>/<repo> [--thread <number>]... [--once] [--interval <seconds>] [--days <days>]',
  'Ends at the first change by someone else in the issues and pull requests of <owner>/<repo> that involve you.',
  '  --thread <number>      watch this one too, also in later runs, until it closes; repeat it for more',
  '  --once                 look one time, print what changed since the last look, and end',
  '  --interval <seconds>   time between two looks (300)',
  '  --days <days>          longest time to watch (7)',
  'Exit codes: 0 a change, or --once is done; 1 GitHub cannot be read; 3 wrong command; 4 no change in <days>;',
  '            5 a newer watch of the same repository took over',
].join('\n');
const repoNamePattern = /^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/;
const snapshotNamePattern = /^\d+\.json$/;
const changeExitCode = 0;
const githubExitCode = 1;
const usageExitCode = 3;
const expiredExitCode = 4;
const replacedExitCode = 5;
const githubTimeoutMs = 30_000;
const githubMaxBytes = 64 * 1024 * 1024;
const unreadableMaxSeconds = 2 * 60 * 60;
const pullTryMax = 3;
const pullTryPauseMs = 5_000;
const eventSettleMs = 5_000;
const messageMaxLength = 240;
const failedCheckConclusions = new Set(['failure', 'timed_out', 'action_required', 'startup_failure']);
const failedStatusStates = new Set(['failure', 'error']);
const pullEventTypes = [
  'review.submitted',
  'comment.created',
  'state.changed',
  'merge_conflict',
  'check_suite.status.changed',
].map((eventName) => `com.github.pull_request.${eventName}.v1`);
const execFileAsync = promisify(execFile);

class WatchError extends Error {
  constructor(errorText, exitCode) {
    super(errorText);
    this.exitCode = exitCode;
  }
}

async function readGithub(ghArgs) {
  const { stdout } = await execFileAsync('gh', ['api', ...ghArgs], {
    timeout: githubTimeoutMs,
    maxBuffer: githubMaxBytes,
    windowsHide: true,
  });
  return JSON.parse(stdout);
}

async function readGithubPages(apiPath, apiFields = {}) {
  const fieldArgs = Object.entries({ per_page: 100, ...apiFields }).flatMap(([fieldName, fieldValue]) => ['-f', `${fieldName}=${fieldValue}`]);
  return readGithub(['-X', 'GET', apiPath, '--paginate', '--slurp', ...fieldArgs]);
}

export function describeMessages(messageLabel, messages, login) {
  return messages
    .filter((message) => message.user?.login !== login)
    .map((message) => {
      const messageText = (message.body ?? '').replace(/\s+/g, ' ').trim().slice(0, messageMaxLength);
      const reviewState = message.state ? ` ${message.state}` : '';
      return `${messageLabel} ${message.id} by ${message.user?.login ?? 'ghost'}${reviewState} ${message.updated_at ?? message.submitted_at}: ${messageText}`;
    });
}

export function describeIssue(issue) {
  return [
    `state: ${issue.state}${issue.state_reason ? ` (${issue.state_reason})` : ''}`,
    `title: ${issue.title}`,
    `labels: ${issue.labels.map((label) => label.name).sort().join(', ')}`,
    `locked: ${issue.locked}`,
  ];
}

export function describePull(pull) {
  return [`merged: ${pull.merged}`, `draft: ${pull.draft}`, `conflict: ${pull.state === 'open' && pull.mergeable === false}`];
}

export function describeChecks({ workflowRuns, checkSuites, checkRuns, commitStatus }) {
  const workflowLines = workflowRuns
    .filter((workflowRun) => workflowRun.conclusion !== 'action_required')
    .map((workflowRun) => `CI workflow ${workflowRun.name} ${workflowRun.id} attempt ${workflowRun.run_attempt}: ${workflowRun.conclusion ?? 'started'}`);
  const suiteLines = checkSuites
    .filter((checkSuite) => checkSuite.app?.slug !== 'github-actions' && checkSuite.latest_check_runs_count > 0)
    .map((checkSuite) => `CI ${checkSuite.app?.name} ${checkSuite.id}: ${checkSuite.conclusion ?? 'started'}`);
  const checkLines = checkRuns
    .filter((checkRun) => failedCheckConclusions.has(checkRun.conclusion))
    .map((checkRun) => `failed check ${checkRun.id}: ${checkRun.name} (${checkRun.conclusion})`);
  const statusLines = commitStatus.statuses
    .filter((status) => failedStatusStates.has(status.state))
    .map((status) => `failed check ${status.id}: ${status.context} (${status.state})`);
  const isStatusSettled = commitStatus.total_count > 0 && commitStatus.state !== 'pending';
  return [...workflowLines, ...suiteLines, ...checkLines, ...statusLines, ...(isStatusSettled ? [`CI statuses ${commitStatus.sha}: ${commitStatus.state}`] : [])];
}

export function listNewLines(linesBefore, linesAfter) {
  const knownLines = new Set(linesBefore);
  return linesAfter.filter((line) => !knownLines.has(line));
}

async function readPull(repoPath, threadNumber) {
  for (let tryNumber = 1; tryNumber <= pullTryMax; tryNumber++) {
    const pull = await readGithub([`${repoPath}/pulls/${threadNumber}`]);
    if (pull.state !== 'open' || pull.mergeable !== null) return pull;
    if (tryNumber < pullTryMax) await sleep(pullTryPauseMs);
  }
  throw new Error(`GitHub is still checking pull request ${threadNumber} for conflicts`);
}

async function readCheckLines(repoPath, headSha) {
  const commitPath = `${repoPath}/commits/${headSha}`;
  const [runPages, suitePages, checkPages, commitStatus] = await Promise.all([
    readGithubPages(`${repoPath}/actions/runs`, { event: 'pull_request', head_sha: headSha }),
    readGithubPages(`${commitPath}/check-suites`),
    readGithubPages(`${commitPath}/check-runs`),
    readGithub([`${commitPath}/status`]),
  ]);
  return describeChecks({
    workflowRuns: runPages.flatMap((page) => page.workflow_runs),
    checkSuites: suitePages.flatMap((page) => page.check_suites),
    checkRuns: checkPages.flatMap((page) => page.check_runs),
    commitStatus,
  });
}

async function readThreadLines(repoPath, thread, login) {
  const [issue, commentPages] = await Promise.all([
    readGithub([`${repoPath}/issues/${thread.number}`]),
    readGithubPages(`${repoPath}/issues/${thread.number}/comments`),
  ]);
  const issueLines = [...describeIssue(issue), ...describeMessages('comment', commentPages.flat(), login)];
  if (!thread.isPull) return issueLines;
  const [pull, reviewPages, lineCommentPages] = await Promise.all([
    readPull(repoPath, thread.number),
    readGithubPages(`${repoPath}/pulls/${thread.number}/reviews`),
    readGithubPages(`${repoPath}/pulls/${thread.number}/comments`),
  ]);
  return [
    ...issueLines,
    ...describePull(pull),
    ...describeMessages('review', reviewPages.flat(), login),
    ...describeMessages('review comment', lineCommentPages.flat(), login),
    ...(await readCheckLines(repoPath, pull.head.sha)),
  ];
}

async function listOpenSnapshotNumbers(watchDir) {
  const snapshotNames = (await readdir(watchDir)).filter((fileName) => snapshotNamePattern.test(fileName));
  const snapshots = await Promise.all(snapshotNames.map((fileName) => readSnapshot(join(watchDir, fileName))));
  return snapshotNames.filter((_, snapshotIndex) => snapshots[snapshotIndex]?.isOpen).map((fileName) => parseInt(fileName, 10));
}

async function listThreads({ repoName, login, dir, threadNumbers }) {
  const searchPages = await readGithubPages('search/issues', { q: `repo:${repoName} involves:${login}` });
  const involvedItems = searchPages.flatMap((page) => page.items);
  const involvedNumbers = new Set(involvedItems.map((item) => item.number));
  const extraNumbers = new Set([...threadNumbers, ...(await listOpenSnapshotNumbers(dir))]);
  const extraItems = await Promise.all(
    [...extraNumbers].filter((threadNumber) => !involvedNumbers.has(threadNumber)).map((threadNumber) => readGithub([`repos/${repoName}/issues/${threadNumber}`])),
  );
  return [...involvedItems, ...extraItems].map((item) => ({
    number: item.number,
    title: item.title,
    url: item.html_url,
    updatedAt: item.updated_at,
    isPull: Boolean(item.pull_request),
    isOpen: item.state === 'open',
  }));
}

async function readSnapshot(snapshotPath) {
  try {
    return JSON.parse(await readFile(snapshotPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function saveSnapshot(snapshotPath, snapshot) {
  await writeFile(`${snapshotPath}.new`, JSON.stringify(snapshot, null, 2));
  await rename(`${snapshotPath}.new`, snapshotPath);
}

async function checkThread(watch, thread) {
  const snapshotPath = join(watch.dir, `${thread.number}.json`);
  const snapshot = await readSnapshot(snapshotPath);
  const isUnchanged = snapshot?.updatedAt === thread.updatedAt && !(thread.isPull && thread.isOpen);
  if (isUnchanged) return false;
  const threadLines = await readThreadLines(`repos/${watch.repoName}`, thread, watch.login);
  const threadLabel = `${thread.isPull ? 'pull request' : 'issue'} ${thread.url} ${JSON.stringify(thread.title)}`;
  const newLines = snapshot ? listNewLines(snapshot.lines, threadLines) : [];
  if (!snapshot) console.log(`WATCHING ${threadLabel}`);
  if (newLines.length) console.log([`CHANGED ${threadLabel}`, ...newLines.map((line) => `  ${line}`)].join('\n'));
  await saveSnapshot(snapshotPath, { updatedAt: thread.updatedAt, isOpen: thread.isOpen, lines: threadLines });
  return newLines.length > 0;
}

function createEventBell() {
  let isRung = false;
  let wakeWaiter = () => {};
  return {
    ring() {
      isRung = true;
      wakeWaiter();
    },
    async wait(waitMs) {
      if (!isRung) await Promise.race([sleep(waitMs), new Promise((resolve) => (wakeWaiter = resolve))]);
      if (isRung) await sleep(eventSettleMs);
      isRung = false;
    },
  };
}

function syncListeners(listeners, threads, onEvent) {
  const openPulls = new Map(threads.filter((thread) => thread.isPull && thread.isOpen).map((thread) => [thread.number, thread]));
  for (const [threadNumber, listener] of listeners) {
    if (openPulls.has(threadNumber) && listener.exitCode === null && listener.signalCode === null && listener.pid) continue;
    listener.kill();
    listeners.delete(threadNumber);
  }
  for (const [threadNumber, thread] of openPulls) {
    if (listeners.has(threadNumber)) continue;
    const listener = spawn(
      'gh',
      ['event', 'listen', '--resource', thread.url, '--event', pullEventTypes.join(','), '--follow', '--jq', '.type'],
      { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    );
    listener.on('error', () => {});
    listener.stdout.on('data', onEvent);
    listeners.set(threadNumber, listener);
  }
}

async function lookOnce(watch, onThreads = () => {}) {
  const threads = await listThreads(watch);
  onThreads(threads);
  let isChanged = false;
  let threadError = null;
  for (const thread of threads) {
    try {
      isChanged = (await checkThread(watch, thread)) || isChanged;
    } catch (error) {
      threadError = error;
    }
  }
  if (threadError && !isChanged) throw threadError;
  return isChanged;
}

async function watchThreads(watch, { intervalSeconds, watchDays }) {
  const listeners = new Map();
  const eventBell = createEventBell();
  process.on('exit', () => listeners.forEach((listener) => listener.kill()));
  for (const signalName of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signalName, () => process.exit(githubExitCode));
  const ownerPath = join(watch.dir, 'watch.pid');
  await writeFile(ownerPath, String(process.pid));
  const expiresAt = Date.now() + watchDays * 24 * 60 * 60 * 1000;
  let unreadableRounds = 0;
  while (Date.now() < expiresAt) {
    try {
      const isChanged = await lookOnce(watch, (threads) => syncListeners(listeners, threads, eventBell.ring));
      if (isChanged) return changeExitCode;
      unreadableRounds = 0;
    } catch (error) {
      unreadableRounds++;
      if (unreadableRounds * intervalSeconds >= unreadableMaxSeconds) throw error;
    }
    await eventBell.wait(intervalSeconds * 1000);
    if ((await readFile(ownerPath, 'utf8')) !== String(process.pid)) {
      console.log(`REPLACED: a newer watch of ${watch.repoName} took over`);
      return replacedExitCode;
    }
  }
  console.log(`EXPIRED: nothing changed in ${watchDays} days`);
  return expiredExitCode;
}

function readWatchArgs(commandArgs) {
  try {
    const { values, positionals } = parseArgs({
      args: commandArgs,
      allowPositionals: true,
      options: {
        thread: { type: 'string', multiple: true, default: [] },
        once: { type: 'boolean', default: false },
        interval: { type: 'string', default: '300' },
        days: { type: 'string', default: '7' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
    const watchArgs = {
      repoName: positionals[0],
      threadNumbers: values.thread.map(Number),
      isOnce: values.once,
      isHelp: values.help,
      intervalSeconds: Number(values.interval),
      watchDays: Number(values.days),
    };
    const isNumberWrong =
      [watchArgs.intervalSeconds, watchArgs.watchDays].some((watchNumber) => !(watchNumber > 0)) ||
      watchArgs.threadNumbers.some((threadNumber) => !Number.isInteger(threadNumber) || threadNumber < 1);
    if (!watchArgs.isHelp && (positionals.length !== 1 || !repoNamePattern.test(watchArgs.repoName) || isNumberWrong)) throw new Error(usageText);
    return watchArgs;
  } catch (error) {
    throw new WatchError(error.message === usageText ? usageText : `${error.message}\n${usageText}`, usageExitCode);
  }
}

async function runWatch(commandArgs) {
  const { repoName, threadNumbers, isOnce, isHelp, intervalSeconds, watchDays } = readWatchArgs(commandArgs);
  if (isHelp) {
    console.log(usageText);
    return changeExitCode;
  }
  const watch = {
    repoName,
    threadNumbers,
    dir: join(homedir(), '.agents', 'data', 'contribute-me', ...repoName.split('/'), 'watch'),
    login: (await readGithub(['user'])).login,
  };
  await mkdir(watch.dir, { recursive: true });
  if (!isOnce) return watchThreads(watch, { intervalSeconds, watchDays });
  if (!(await lookOnce(watch))) console.log('NO CHANGE');
  return changeExitCode;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runWatch(process.argv.slice(2)).then(
    (exitCode) => process.exit(exitCode),
    (error) => {
      console.error(`watch-threads: ${(error.stderr || error.message).trim()}`);
      process.exit(error.exitCode ?? githubExitCode);
    },
  );
}
