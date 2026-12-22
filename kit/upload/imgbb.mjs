#!/usr/bin/env node
// Agents: to use this script, run `node imgbb.mjs --help` instead of reading this file.
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { fetchBundledCaFirst } from './fetch.mjs';

const localExitCode = 1;
const remoteExitCode = 2;
const hostName = 'imgbb';
const deleteMethod = 'browser';
const filesLocalPath = process.env.UPLOAD_FILES_PATH ?? fileURLToPath(new URL('files.local.json', import.meta.url));
const imgbbBaseUrl = 'https://imgbb.com';
const imageMaxBytes = 32_000_000;
const expirationValues = [
  'PT5M',
  'PT15M',
  'PT30M',
  'PT1H',
  'PT3H',
  'PT6H',
  'PT12H',
  'P1D',
  'P2D',
  'P3D',
  'P4D',
  'P5D',
  'P6D',
  'P1W',
  'P2W',
  'P3W',
  'P1M',
  'P2M',
  'P3M',
  'P4M',
  'P5M',
  'P6M',
];
const browserUserAgent =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const pageTimeoutMs = 20_000;
const uploadTimeoutMs = 120_000;
const fencePattern = /^ {0,3}(`{3,}|~{3,})/;
const markdownImagePattern = /(!\[[^\]\n]*\]\()([^)\n]*)(\))/g;
const htmlImagePattern = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"'\n]*)\2/gi;
const markdownTitlePattern = /^(.*?)(\s+(?:"[^"]*"|'[^']*'))?$/;
const urlSchemePattern = /^[a-z][a-z0-9+.-]*:/i;
const windowsDrivePattern = /^[a-z]:[\\/]/i;

const usageText = `imgbb: upload images to imgbb.com without an API key and print their direct links.
Needs Node.js 20 or newer and no packages.

Usage:
  node imgbb.mjs <image>... [--expiration <duration>] [--json]
  node imgbb.mjs --rewrite <markdown-file> [--expiration <duration>] [--json]

Modes:
  <image>...                 Upload each image and print one direct link per line, in argument order.
  --rewrite <markdown-file>  Upload every local image path in the file, written as ![alt](path) or
                             <img src="path">, and replace each in place with its direct link.
                             Web links and fenced code blocks stay as they are. A relative path
                             resolves from the file's folder, then the working directory.

Options:
  --expiration <duration>    Delete the image after this time. Default: keep it forever.
                             ${expirationValues.join(' ')}
  --json                     Print [{path,url,viewerUrl,deleteUrl,expirationSeconds}] in place of links.
  -h, --help                 Show this help.

Delete links:
  Every upload's delete link is added to files.local.json next to this script, as
  {host,path,url,deleteUrl,deleteMethod,uploadedAt,expiresAt}. deleteMethod is "browser": open
  deleteUrl in a browser and confirm to take the image down.

Exit codes:
  0  Done.
  1  Local problem: bad option, missing image, image over ${imageMaxBytes / 1_000_000} MB, or no local image
     path in the --rewrite file. Nothing is uploaded and the file stays unchanged.
  2  imgbb problem: site unreachable, upload refused, or the page no longer carries auth_token.
     The --rewrite file stays unchanged.

Environment:
  IMGBB_BASE_URL             Site to upload to. Default: ${imgbbBaseUrl}
  UPLOAD_FILES_PATH          Delete link file. Default: files.local.json next to this script

Examples:
  node imgbb.mjs shot.png
  url=$(node imgbb.mjs shot.png) && gh pr comment 12 --body "![Login page]($url)"
  node imgbb.mjs --rewrite body.md && gh pr create --body-file body.md`;

class CliError extends Error {
  constructor(message, exitCode) {
    super(message);
    this.exitCode = exitCode;
  }
}

function readPageConfig(pageText, configName) {
  const configMatch = pageText.match(new RegExp(`PF\\.obj\\.config\\.${configName}\\s*=\\s*"([^"]+)"`));
  return configMatch?.[1];
}

function readCookieHeader(pageResponse) {
  return pageResponse.headers
    .getSetCookie()
    .map((cookieText) => cookieText.split(';', 1)[0].trim())
    .filter(Boolean)
    .join('; ');
}

function readErrorText(replyJson, httpStatus) {
  const errorText = replyJson?.error?.message ?? replyJson?.status_txt ?? `HTTP ${httpStatus}`;
  return String(errorText).replace(/<[^>]*>/g, '').trim();
}

function parseReplyJson(replyText) {
  try {
    return JSON.parse(replyText);
  } catch {
    return undefined;
  }
}

async function fetchImgbb(requestUrl, requestInit, timeoutMs) {
  try {
    return await fetchBundledCaFirst(requestUrl, {
      ...requestInit,
      headers: { 'User-Agent': browserUserAgent, ...requestInit.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new CliError(`imgbb unreachable: ${error.cause?.message ?? error.message}`, remoteExitCode);
  }
}

async function openImgbbSession(baseUrl) {
  const pageResponse = await fetchImgbb(`${baseUrl}/`, { headers: { Accept: 'text/html' } }, pageTimeoutMs);
  if (!pageResponse.ok) throw new CliError(`imgbb home page answered HTTP ${pageResponse.status}`, remoteExitCode);
  const pageText = await pageResponse.text();
  const authToken = readPageConfig(pageText, 'auth_token');
  if (!authToken) throw new CliError('imgbb home page carries no PF.obj.config.auth_token: the site changed', remoteExitCode);
  return {
    baseUrl,
    authToken,
    jsonApiUrl: new URL(readPageConfig(pageText, 'json_api') ?? '/json', baseUrl).href,
    cookieHeader: readCookieHeader(pageResponse),
  };
}

async function uploadImgbbImage(imgbbSession, imagePath, expiration) {
  const imageBytes = await readFile(imagePath);
  const uploadForm = new FormData();
  uploadForm.append('source', new Blob([imageBytes]), basename(imagePath));
  const uploadFields = {
    type: 'file',
    action: 'upload',
    timestamp: String(Date.now()),
    auth_token: imgbbSession.authToken,
    expiration,
  };
  for (const [fieldName, fieldText] of Object.entries(uploadFields)) {
    if (fieldText) uploadForm.append(fieldName, fieldText);
  }
  const uploadResponse = await fetchImgbb(
    imgbbSession.jsonApiUrl,
    {
      method: 'POST',
      body: uploadForm,
      headers: {
        Accept: 'application/json',
        Cookie: imgbbSession.cookieHeader,
        Origin: imgbbSession.baseUrl,
        Referer: `${imgbbSession.baseUrl}/`,
      },
    },
    uploadTimeoutMs,
  );
  const replyJson = parseReplyJson(await uploadResponse.text());
  const uploadedImage = replyJson?.image;
  if (!uploadResponse.ok || !uploadedImage?.url) {
    throw new CliError(`imgbb refused ${basename(imagePath)}: ${readErrorText(replyJson, uploadResponse.status)}`, remoteExitCode);
  }
  return {
    path: imagePath,
    url: uploadedImage.url,
    viewerUrl: uploadedImage.url_viewer ?? null,
    deleteUrl: uploadedImage.delete_url ?? null,
    expirationSeconds: Number(uploadedImage.expiration) || null,
  };
}

function isLocalImageTarget(targetText) {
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

function mapImageTargets(markdownText, mapTarget) {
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
        .replace(markdownImagePattern, (matchText, openText, innerText, closeText) => {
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
        expiration: { type: 'string' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new CliError(`${error.message}\n${usageText}`, localExitCode);
  }
  const { values: optionValues, positionals: imagePaths } = parsedArguments;
  if (optionValues.help) return { isHelp: true };
  if (optionValues.rewrite !== undefined && imagePaths.length > 0) {
    throw new CliError(`give image paths or --rewrite, not both\n${usageText}`, localExitCode);
  }
  if (optionValues.rewrite === undefined && imagePaths.length === 0) throw new CliError(`no image given\n${usageText}`, localExitCode);
  if (optionValues.expiration !== undefined && !expirationValues.includes(optionValues.expiration)) {
    throw new CliError(`unknown --expiration ${optionValues.expiration}; use one of: ${expirationValues.join(' ')}`, localExitCode);
  }
  return {
    isHelp: false,
    imagePaths,
    markdownPath: optionValues.rewrite,
    expiration: optionValues.expiration,
    isJson: optionValues.json,
  };
}

function expandHomePath(pathText) {
  return pathText === '~' || pathText.startsWith('~/') ? join(homedir(), pathText.slice(1)) : pathText;
}

async function readImageProblem(imagePath) {
  const imageStats = await stat(imagePath).catch(() => undefined);
  if (!imageStats?.isFile()) return `image not found: ${imagePath}`;
  if (imageStats.size > imageMaxBytes) return `image over ${imageMaxBytes / 1_000_000} MB: ${imagePath}`;
  return undefined;
}

async function resolveImagePath(targetText, baseDirs) {
  const expandedPath = expandHomePath(targetText);
  const candidatePaths = isAbsolute(expandedPath) ? [expandedPath] : baseDirs.map((baseDir) => resolve(baseDir, expandedPath));
  for (const candidatePath of candidatePaths) {
    const candidateStats = await stat(candidatePath).catch(() => undefined);
    if (candidateStats?.isFile()) return candidatePath;
  }
  return candidatePaths[0];
}

async function checkImagePaths(imageEntries) {
  const imageProblems = [];
  for (const imageEntry of imageEntries) {
    const imageProblem = await readImageProblem(imageEntry.path);
    if (imageProblem) imageProblems.push(imageEntry.label ? `${imageEntry.label}: ${imageProblem}` : imageProblem);
  }
  if (imageProblems.length > 0) throw new CliError(imageProblems.join('\n'), localExitCode);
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

async function uploadImagePaths(imagePaths, expiration) {
  const imgbbSession = await openImgbbSession(process.env.IMGBB_BASE_URL ?? imgbbBaseUrl);
  const uploadRecords = [];
  for (const imagePath of imagePaths) {
    const uploadRecord = await uploadImgbbImage(imgbbSession, imagePath, expiration);
    await saveFileRecord(createFileRecord(uploadRecord));
    uploadRecords.push(uploadRecord);
  }
  return uploadRecords;
}

async function uploadImageFiles(imagePaths, expiration) {
  const resolvedPaths = imagePaths.map((imagePath) => resolve(expandHomePath(imagePath)));
  await checkImagePaths(resolvedPaths.map((resolvedPath) => ({ path: resolvedPath })));
  const uploadRecords = await uploadImagePaths([...new Set(resolvedPaths)], expiration);
  const recordByPath = new Map(uploadRecords.map((uploadRecord) => [uploadRecord.path, uploadRecord]));
  return resolvedPaths.map((resolvedPath) => recordByPath.get(resolvedPath));
}

async function rewriteMarkdownFile(markdownPath, expiration) {
  const markdownText = await readFile(markdownPath, 'utf8').catch(() => {
    throw new CliError(`markdown file not found: ${markdownPath}`, localExitCode);
  });
  const imageTargets = [];
  mapImageTargets(markdownText, (targetText, lineNumber) => {
    if (isLocalImageTarget(targetText)) imageTargets.push({ targetText, lineNumber });
    return undefined;
  });
  if (imageTargets.length === 0) throw new CliError(`no local image path in ${markdownPath}`, localExitCode);
  const baseDirs = [dirname(resolve(markdownPath)), process.cwd()];
  const pathByTarget = new Map();
  for (const { targetText } of imageTargets) {
    if (!pathByTarget.has(targetText)) pathByTarget.set(targetText, await resolveImagePath(targetText, baseDirs));
  }
  await checkImagePaths(imageTargets.map(({ targetText, lineNumber }) => ({ path: pathByTarget.get(targetText), label: `line ${lineNumber}` })));
  const uploadRecords = await uploadImagePaths([...new Set(pathByTarget.values())], expiration);
  const urlByPath = new Map(uploadRecords.map((uploadRecord) => [uploadRecord.path, uploadRecord.url]));
  const rewrittenText = mapImageTargets(markdownText, (targetText) =>
    isLocalImageTarget(targetText) ? urlByPath.get(pathByTarget.get(targetText)) : undefined,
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
      ? await rewriteMarkdownFile(cliOptions.markdownPath, cliOptions.expiration)
      : await uploadImageFiles(cliOptions.imagePaths, cliOptions.expiration);
  process.stdout.write(`${formatUploadRecords(uploadRecords, cliOptions.isJson)}\n`);
}

runCli(process.argv.slice(2)).catch((error) => {
  if (!(error instanceof CliError)) throw error;
  process.stderr.write(`${hostName}: ${error.message}\n`);
  process.exitCode = error.exitCode;
});
