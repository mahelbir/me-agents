#!/usr/bin/env node
// Agents: to use this script, run `node streamshare.mjs --help` instead of reading this file.
import { createReadStream } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fetchBundledCaFirst } from './fetch.mjs';

const localExitCode = 1;
const remoteExitCode = 2;
const hostName = 'streamshare';
const deleteMethod = 'DELETE';
const filesLocalPath = process.env.UPLOAD_FILES_PATH ?? fileURLToPath(new URL('files.local.json', import.meta.url));
const streamshareBaseUrl = 'https://streamshare.wireway.ch';
const chunkBytes = 8 * 1024 * 1024;
const requestTimeoutMs = 20_000;
const socketTimeoutMs = 120_000;
const fencePattern = /^ {0,3}(`{3,}|~{3,})/;
const markdownTargetPattern = /(!?\[[^\]\n]*\]\()([^)\n]*)(\))/g;
const htmlImagePattern = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"'\n]*)\2/gi;
const markdownTitlePattern = /^(.*?)(\s+(?:"[^"]*"|'[^']*'))?$/;
const urlSchemePattern = /^[a-z][a-z0-9+.-]*:/i;
const windowsDrivePattern = /^[a-z]:[\\/]/i;

const usageText = `streamshare: upload files of any type to streamshare.wireway.ch and print their download links.
Needs Node.js 22 or newer and no packages.

Usage:
  node streamshare.mjs <file>... [--json]
  node streamshare.mjs --rewrite <markdown-file> [--json]

Modes:
  <file>...                  Upload each file and print one download link per line, in argument order.
  --rewrite <markdown-file>  Upload every local file path in the file, written as [text](path),
                             ![alt](path) or <img src="path">, and replace each in place with its
                             download link. Web links, #anchors and fenced code blocks stay as they
                             are. A relative path resolves from the file's folder, then the working
                             directory.

Options:
  --json                     Print [{path,url,deleteUrl}] in place of links.
  -h, --help                 Show this help.

Links:
  A download link answers with Content-Disposition: attachment, so GitHub shows no inline image
  for it; use imgbb.mjs for images that must render.

Delete links:
  Every upload's delete link is added to files.local.json next to this script, as
  {host,path,url,deleteUrl,deleteMethod,uploadedAt,expiresAt}. A DELETE request deletes the file:
  curl -X DELETE <deleteUrl>

Exit codes:
  0  Done.
  1  Local problem: bad option, missing file, or no local file path in the --rewrite file.
     Nothing is uploaded and the file stays unchanged.
  2  streamshare problem: site unreachable, or it refused or dropped the upload.
     The --rewrite file stays unchanged.

Environment:
  STREAMSHARE_BASE_URL       Site to upload to. Default: ${streamshareBaseUrl}
  UPLOAD_FILES_PATH          Delete link file. Default: files.local.json next to this script

Examples:
  node streamshare.mjs demo.mp4
  url=$(node streamshare.mjs build.zip) && gh pr comment 12 --body "[Build]($url)"
  node streamshare.mjs --rewrite body.md && gh pr create --body-file body.md`;

class CliError extends Error {
  constructor(message, exitCode) {
    super(message);
    this.exitCode = exitCode;
  }
}

function parseReplyJson(replyText) {
  try {
    return JSON.parse(replyText);
  } catch {
    return undefined;
  }
}

async function fetchStreamshare(requestUrl, requestInit) {
  try {
    return await fetchBundledCaFirst(requestUrl, { ...requestInit, signal: AbortSignal.timeout(requestTimeoutMs) });
  } catch (error) {
    throw new CliError(`streamshare unreachable: ${error.cause?.message ?? error.message}`, remoteExitCode);
  }
}

async function createStreamshareFile(baseUrl, fileName) {
  const createResponse = await fetchStreamshare(`${baseUrl}/api/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ name: fileName }),
  });
  const replyJson = parseReplyJson(await createResponse.text());
  if (!createResponse.ok || !replyJson?.fileIdentifier || !replyJson?.deletionToken) {
    const refusalText = createResponse.ok ? 'its reply holds no fileIdentifier' : `HTTP ${createResponse.status}`;
    throw new CliError(`streamshare refused ${fileName}: ${refusalText}`, remoteExitCode);
  }
  return { fileIdentifier: String(replyJson.fileIdentifier), deletionToken: String(replyJson.deletionToken) };
}

function readSocketText(messageData) {
  return typeof messageData === 'string' ? messageData : Buffer.from(messageData).toString('utf8');
}

function waitForSocketEvent(uploadSocket, eventName) {
  return new Promise((resolveEvent, rejectEvent) => {
    const timeoutId = setTimeout(() => finishWait(new Error(`no ${eventName} within ${socketTimeoutMs / 1000} s`)), socketTimeoutMs);
    const handleEvent = (socketEvent) => finishWait(undefined, socketEvent);
    const handleError = () => finishWait(new Error('connection error'));
    const handleClose = (closeEvent) =>
      finishWait(new Error(`connection closed with code ${closeEvent.code}${closeEvent.reason ? ` (${closeEvent.reason})` : ''}`));
    function finishWait(waitError, socketEvent) {
      clearTimeout(timeoutId);
      uploadSocket.removeEventListener(eventName, handleEvent);
      uploadSocket.removeEventListener('error', handleError);
      uploadSocket.removeEventListener('close', handleClose);
      if (waitError) rejectEvent(waitError);
      else resolveEvent(socketEvent);
    }
    uploadSocket.addEventListener(eventName, handleEvent);
    uploadSocket.addEventListener('error', handleError);
    uploadSocket.addEventListener('close', handleClose);
  });
}

async function sendStreamshareChunks(socketUrl, filePath) {
  const uploadSocket = new WebSocket(socketUrl);
  uploadSocket.binaryType = 'arraybuffer';
  try {
    await waitForSocketEvent(uploadSocket, 'open');
    for await (const fileChunk of createReadStream(filePath, { highWaterMark: chunkBytes })) {
      const ackWait = waitForSocketEvent(uploadSocket, 'message');
      uploadSocket.send(fileChunk);
      const ackText = readSocketText((await ackWait).data);
      if (ackText !== 'ACK') throw new Error(`server answered "${ackText.slice(0, 80)}" in place of ACK`);
    }
    const closeWait = waitForSocketEvent(uploadSocket, 'close');
    uploadSocket.close(1000, 'FILE_UPLOAD_DONE');
    await closeWait;
  } catch (error) {
    if (uploadSocket.readyState !== WebSocket.CLOSED) uploadSocket.close();
    throw error;
  }
}

async function uploadStreamshareFile(baseUrl, filePath) {
  const fileName = basename(filePath);
  const { fileIdentifier, deletionToken } = await createStreamshareFile(baseUrl, fileName);
  const fileCode = encodeURIComponent(fileIdentifier);
  try {
    await sendStreamshareChunks(`${baseUrl.replace(/^http/, 'ws')}/api/upload/${fileCode}`, filePath);
  } catch (error) {
    throw new CliError(`streamshare dropped ${fileName}: ${error.message}`, remoteExitCode);
  }
  return {
    path: filePath,
    url: `${baseUrl}/download/${fileCode}`,
    deleteUrl: `${baseUrl}/api/delete/${fileCode}/${encodeURIComponent(deletionToken)}`,
  };
}

function isLocalFileTarget(targetText) {
  if (!targetText || targetText.startsWith('#') || targetText.startsWith('//')) return false;
  return windowsDrivePattern.test(targetText) || !urlSchemePattern.test(targetText);
}

function splitMarkdownTarget(innerText) {
  const trimmedText = innerText.trim();
  if (trimmedText.startsWith('<')) {
    const closeIndex = trimmedText.indexOf('>');
    if (closeIndex > 0) return { targetText: trimmedText.slice(1, closeIndex), titleText: trimmedText.slice(closeIndex + 1).trimEnd() };
  }
  const titleMatch = trimmedText.match(markdownTitlePattern);
  return { targetText: titleMatch[1], titleText: titleMatch[2] ?? '' };
}

function readFenceRun(lineText) {
  return lineText.match(fencePattern)?.[1];
}

function isFenceClosing(lineText, openingRun) {
  const fenceRun = readFenceRun(lineText);
  return Boolean(fenceRun) && fenceRun[0] === openingRun[0] && fenceRun.length >= openingRun.length && lineText.trim() === fenceRun;
}

function mapFileTargets(markdownText, mapTarget) {
  let openingRun;
  return markdownText
    .split('\n')
    .map((lineText, lineIndex) => {
      if (openingRun) {
        if (isFenceClosing(lineText, openingRun)) openingRun = undefined;
        return lineText;
      }
      openingRun = readFenceRun(lineText);
      if (openingRun) return lineText;
      const lineNumber = lineIndex + 1;
      return lineText
        .replace(markdownTargetPattern, (matchText, openText, innerText, closeText) => {
          const { targetText, titleText } = splitMarkdownTarget(innerText);
          const mappedTarget = mapTarget(targetText, lineNumber);
          return mappedTarget === undefined ? matchText : `${openText}${mappedTarget}${titleText}${closeText}`;
        })
        .replace(htmlImagePattern, (matchText, openText, quoteText, targetText) => {
          const mappedTarget = mapTarget(targetText, lineNumber);
          return mappedTarget === undefined ? matchText : `${openText}${quoteText}${mappedTarget}${quoteText}`;
        });
    })
    .join('\n');
}

function readCliOptions(argumentTexts) {
  let parsedArguments;
  try {
    parsedArguments = parseArgs({
      args: argumentTexts,
      allowPositionals: true,
      options: {
        rewrite: { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new CliError(`${error.message}\n${usageText}`, localExitCode);
  }
  const { values: optionValues, positionals: filePaths } = parsedArguments;
  if (optionValues.help) return { isHelp: true };
  if (optionValues.rewrite !== undefined && filePaths.length > 0) {
    throw new CliError(`give file paths or --rewrite, not both\n${usageText}`, localExitCode);
  }
  if (optionValues.rewrite === undefined && filePaths.length === 0) throw new CliError(`no file given\n${usageText}`, localExitCode);
  return {
    isHelp: false,
    filePaths,
    markdownPath: optionValues.rewrite,
    isJson: optionValues.json,
  };
}

function expandHomePath(pathText) {
  return pathText === '~' || pathText.startsWith('~/') ? join(homedir(), pathText.slice(1)) : pathText;
}

async function readFileProblem(filePath) {
  const fileStats = await stat(filePath).catch(() => undefined);
  return fileStats?.isFile() ? undefined : `file not found: ${filePath}`;
}

async function resolveFilePath(targetText, baseDirs) {
  const expandedPath = expandHomePath(targetText);
  const candidatePaths = isAbsolute(expandedPath) ? [expandedPath] : baseDirs.map((baseDir) => resolve(baseDir, expandedPath));
  for (const candidatePath of candidatePaths) {
    const candidateStats = await stat(candidatePath).catch(() => undefined);
    if (candidateStats?.isFile()) return candidatePath;
  }
  return candidatePaths[0];
}

async function checkFilePaths(fileEntries) {
  const fileProblems = [];
  for (const fileEntry of fileEntries) {
    const fileProblem = await readFileProblem(fileEntry.path);
    if (fileProblem) fileProblems.push(fileEntry.label ? `${fileEntry.label}: ${fileProblem}` : fileProblem);
  }
  if (fileProblems.length > 0) throw new CliError(fileProblems.join('\n'), localExitCode);
}

async function readFileRecords() {
  const recordsText = await readFile(filesLocalPath, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return '[]';
    throw error;
  });
  const fileRecords = JSON.parse(recordsText);
  if (!Array.isArray(fileRecords)) throw new Error('it holds no JSON array');
  return fileRecords;
}

async function saveFileRecord(fileRecord) {
  try {
    const fileRecords = await readFileRecords();
    if (fileRecord.deleteUrl && fileRecords.some((savedRecord) => savedRecord.deleteUrl === fileRecord.deleteUrl)) return;
    fileRecords.push(fileRecord);
    const temporaryPath = `${filesLocalPath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(fileRecords, null, 2)}\n`);
    await rename(temporaryPath, filesLocalPath);
  } catch (error) {
    process.stderr.write(`${hostName}: delete link not saved to ${filesLocalPath} (${error.message}): ${fileRecord.deleteUrl}\n`);
  }
}

function createFileRecord(uploadRecord) {
  const uploadedAt = new Date();
  return {
    host: hostName,
    path: uploadRecord.path,
    url: uploadRecord.url,
    deleteUrl: uploadRecord.deleteUrl,
    deleteMethod,
    uploadedAt: uploadedAt.toISOString(),
    expiresAt: uploadRecord.expirationSeconds
      ? new Date(uploadedAt.getTime() + uploadRecord.expirationSeconds * 1000).toISOString()
      : null,
  };
}

async function uploadFilePaths(filePaths) {
  const baseUrl = process.env.STREAMSHARE_BASE_URL ?? streamshareBaseUrl;
  const uploadRecords = [];
  for (const filePath of filePaths) {
    const uploadRecord = await uploadStreamshareFile(baseUrl, filePath);
    await saveFileRecord(createFileRecord(uploadRecord));
    uploadRecords.push(uploadRecord);
  }
  return uploadRecords;
}

async function uploadLocalFiles(filePaths) {
  const resolvedPaths = filePaths.map((filePath) => resolve(expandHomePath(filePath)));
  await checkFilePaths(resolvedPaths.map((resolvedPath) => ({ path: resolvedPath })));
  const uploadRecords = await uploadFilePaths([...new Set(resolvedPaths)]);
  const recordByPath = new Map(uploadRecords.map((uploadRecord) => [uploadRecord.path, uploadRecord]));
  return resolvedPaths.map((resolvedPath) => recordByPath.get(resolvedPath));
}

async function rewriteMarkdownFile(markdownPath) {
  const markdownText = await readFile(markdownPath, 'utf8').catch(() => {
    throw new CliError(`markdown file not found: ${markdownPath}`, localExitCode);
  });
  const fileTargets = [];
  mapFileTargets(markdownText, (targetText, lineNumber) => {
    if (isLocalFileTarget(targetText)) fileTargets.push({ targetText, lineNumber });
    return undefined;
  });
  if (fileTargets.length === 0) throw new CliError(`no local file path in ${markdownPath}`, localExitCode);
  const baseDirs = [dirname(resolve(markdownPath)), process.cwd()];
  const pathByTarget = new Map();
  for (const { targetText } of fileTargets) {
    if (!pathByTarget.has(targetText)) pathByTarget.set(targetText, await resolveFilePath(targetText, baseDirs));
  }
  await checkFilePaths(fileTargets.map(({ targetText, lineNumber }) => ({ path: pathByTarget.get(targetText), label: `line ${lineNumber}` })));
  const uploadRecords = await uploadFilePaths([...new Set(pathByTarget.values())]);
  const urlByPath = new Map(uploadRecords.map((uploadRecord) => [uploadRecord.path, uploadRecord.url]));
  const rewrittenText = mapFileTargets(markdownText, (targetText) =>
    isLocalFileTarget(targetText) ? urlByPath.get(pathByTarget.get(targetText)) : undefined,
  );
  await writeFile(markdownPath, rewrittenText);
  return uploadRecords;
}

function formatUploadRecords(uploadRecords, isJson) {
  return isJson ? JSON.stringify(uploadRecords) : uploadRecords.map((uploadRecord) => uploadRecord.url).join('\n');
}

async function runCli(argumentTexts) {
  const cliOptions = readCliOptions(argumentTexts);
  if (cliOptions.isHelp) {
    process.stdout.write(`${usageText}\n`);
    return;
  }
  const uploadRecords =
    cliOptions.markdownPath !== undefined
      ? await rewriteMarkdownFile(cliOptions.markdownPath)
      : await uploadLocalFiles(cliOptions.filePaths);
  process.stdout.write(`${formatUploadRecords(uploadRecords, cliOptions.isJson)}\n`);
}

runCli(process.argv.slice(2)).catch((error) => {
  if (!(error instanceof CliError)) throw error;
  process.stderr.write(`${hostName}: ${error.message}\n`);
  process.exitCode = error.exitCode;
});
