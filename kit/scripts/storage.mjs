import {randomUUID} from 'node:crypto';
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join, posix, win32} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

export function normalizePath(pathValue, platform = process.platform) {
  if (platform !== 'win32') return posix.resolve(pathValue);
  const path = pathValue.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
  return win32.resolve(path).toLowerCase();
}

export function agentDataPath(agentId, ...segments) {
  return join(homedir(), '.agents', 'data', 'agents', agentId, ...segments);
}

export async function readOptional(filePath) {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function writeAtomic(filePath, contents, mode = 0o600) {
  await mkdir(dirname(filePath), {recursive: true, mode: 0o700});
  const stagingPath = filePath + '.' + randomUUID();
  try {
    await writeFile(stagingPath, contents, {flag: 'wx', mode, flush: true});
    await rename(stagingPath, filePath);
  } finally {
    await rm(stagingPath, {force: true});
  }
}

export async function withFileLock(filePath, operation, timeoutMs = 15000) {
  await mkdir(dirname(filePath), {recursive: true, mode: 0o700});
  const lockPath = filePath + '.lock';
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await writeFile(lockPath, String(process.pid), {flag: 'wx', mode: 0o600});
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) {
        throw new Error(`Busy: ${filePath}. Check the process in ${lockPath} before clearing a stale lock.`);
      }
      await delay(80);
    }
  }
  try {
    return await operation();
  } finally {
    await rm(lockPath, {force: true});
  }
}
