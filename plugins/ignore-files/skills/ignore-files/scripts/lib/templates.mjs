import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fetchBundledCaFirst } from './fetch.mjs';
import { skillDataDirectory } from './skill-data.mjs';
import { cleanIgnoreLines } from './lines.mjs';

export const githubTemplatesUrl = 'https://codeload.github.com/github/gitignore/tar.gz/refs/heads/main';

const variantKeyPattern = /^(.+?)\+[a-z]+$/;

export async function fetchGithubTemplates() {
  let response;
  try {
    response = await fetchBundledCaFirst(githubTemplatesUrl, { signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new Error(`github/gitignore download failed: ${error.message}`);
  }
  if (!response.ok) throw new Error(`github/gitignore download failed: HTTP ${response.status}`);
  return readGithubTemplates(Buffer.from(await response.arrayBuffer()));
}

export function readGithubTemplates(archiveBuffer) {
  const archiveFiles = readTarFiles(gunzipSync(archiveBuffer));
  const templateEntries = [...archiveFiles.keys()]
    .filter((archivePath) => archivePath.endsWith('.gitignore'))
    .map((archivePath) => {
      const relativePath = archivePath.split('/').slice(1).join('/');
      const locationRank = relativePath.includes('/') ? (relativePath.startsWith('Global/') ? 1 : 2) : 0;
      return { archivePath, relativePath, locationRank };
    })
    .sort((left, right) => left.locationRank - right.locationRank || left.relativePath.localeCompare(right.relativePath));
  const githubTemplates = new Map();
  for (const { archivePath, relativePath } of templateEntries) {
    const templateName = posix.basename(relativePath, '.gitignore');
    const templateKey = templateName.toLowerCase();
    if (!githubTemplates.has(templateKey)) {
      githubTemplates.set(templateKey, { name: templateName, path: relativePath, text: archiveFiles.get(archivePath) });
    }
  }
  return githubTemplates;
}

function readTarFiles(tarBuffer) {
  const tarFiles = new Map();
  const tarLinks = new Map();
  let offset = 0;
  let paxRecords = {};
  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const bodySize = Number.parseInt(readTarField(header, 124, 12).trim() || '0', 8);
    const typeFlag = String.fromCharCode(header[156]);
    const namePrefix = readTarField(header, 345, 155);
    const entryName = readTarField(header, 0, 100);
    const entryPath = paxRecords.path ?? (namePrefix ? `${namePrefix}/${entryName}` : entryName);
    const entryBody = tarBuffer.subarray(offset + 512, offset + 512 + bodySize);
    if (typeFlag === 'x') {
      paxRecords = readPaxRecords(entryBody);
    } else {
      if (typeFlag === '0' || typeFlag === '\0') tarFiles.set(entryPath, entryBody.toString('utf8'));
      if (typeFlag === '2') tarLinks.set(entryPath, paxRecords.linkpath ?? readTarField(header, 157, 100));
      paxRecords = {};
    }
    offset += 512 + Math.ceil(bodySize / 512) * 512;
  }
  for (const [linkPath, linkTarget] of tarLinks) {
    const targetPath = posix.normalize(posix.join(posix.dirname(linkPath), linkTarget));
    if (tarFiles.has(targetPath)) tarFiles.set(linkPath, tarFiles.get(targetPath));
  }
  return tarFiles;
}

function readTarField(header, start, length) {
  const field = header.subarray(start, start + length);
  const endIndex = field.indexOf(0);
  return field.subarray(0, endIndex === -1 ? length : endIndex).toString('utf8');
}

function readPaxRecords(paxBody) {
  const paxRecords = {};
  for (const record of paxBody.toString('utf8').split('\n')) {
    const recordMatch = /^\d+ (path|linkpath)=(.*)$/.exec(record);
    if (recordMatch) paxRecords[recordMatch[1]] = recordMatch[2];
  }
  return paxRecords;
}

export function loadToptalTemplates(templatesDirectory = join(skillDataDirectory, 'toptal', 'templates')) {
  const toptalTemplates = new Map();
  let toptalOrder = [];
  const ensureTemplate = (templateName) => {
    const templateKey = templateName.toLowerCase();
    if (!toptalTemplates.has(templateKey)) {
      toptalTemplates.set(templateKey, { name: templateName, text: undefined, patchText: undefined, stackTexts: [] });
    }
    return toptalTemplates.get(templateKey);
  };
  for (const fileName of readdirSync(templatesDirectory).sort()) {
    const fileText = readFileSync(join(templatesDirectory, fileName), 'utf8');
    const fileExtension = posix.extname(fileName);
    const fileStem = fileName.slice(0, fileName.length - fileExtension.length);
    if (fileName === 'order') toptalOrder = cleanIgnoreLines(fileText).map((line) => line.toLowerCase());
    if (fileExtension === '.gitignore') ensureTemplate(fileStem).text = fileText;
    if (fileExtension === '.patch') ensureTemplate(fileStem).patchText = fileText;
    if (fileExtension === '.stack') ensureTemplate(fileStem.split('.')[0]).stackTexts.push(fileText);
  }
  return { toptalTemplates, toptalOrder };
}

export function createTemplateCatalog({ githubTemplates, toptalTemplates, toptalOrder, templatePatches, agentWorkLists = {} }) {
  const agentWorkKeys = Object.keys(agentWorkLists);

  const findGithubTemplate = (templateKey) => {
    const directTemplate = githubTemplates.get(templateKey);
    if (directTemplate) return directTemplate;
    const baseKey = variantKeyPattern.exec(templateKey)?.[1];
    return baseKey && toptalTemplates.get(templateKey)?.patchText !== undefined ? githubTemplates.get(baseKey) : undefined;
  };

  const applyPatches = (templateKey, lines) => {
    const replacements = Object.assign(
      {},
      ...templatePatches.filter((patch) => patch.keys.includes(templateKey)).map((patch) => patch.replace ?? {}),
    );
    return lines.map((line) => replacements[line] ?? line);
  };

  const hasTemplate = (templateKey) =>
    agentWorkKeys.includes(templateKey) ||
    findGithubTemplate(templateKey) !== undefined ||
    toptalTemplates.get(templateKey)?.text !== undefined;

  const composeToptalLines = (templateKey) => {
    const toptalTemplate = toptalTemplates.get(templateKey);
    if (!toptalTemplate?.text) return [];
    return [toptalTemplate.text, toptalTemplate.patchText ?? '', ...toptalTemplate.stackTexts].flatMap(cleanIgnoreLines);
  };

  const composeTemplateLines = (templateKey) => {
    if (agentWorkKeys.includes(templateKey)) return agentWorkLists[templateKey];
    const githubTemplate = findGithubTemplate(templateKey);
    const toptalTemplate = toptalTemplates.get(templateKey);
    if (!githubTemplate) return applyPatches(templateKey, composeToptalLines(templateKey));
    const extraTexts = toptalTemplate ? [toptalTemplate.patchText ?? '', ...toptalTemplate.stackTexts] : [];
    return applyPatches(templateKey, [githubTemplate.text, ...extraTexts].flatMap(cleanIgnoreLines));
  };

  const suggestTemplateKeys = (templateKey) =>
    [...new Set([...agentWorkKeys, ...githubTemplates.keys(), ...toptalTemplates.keys()])]
      .filter((candidateKey) => hasTemplate(candidateKey))
      .filter((candidateKey) => candidateKey.includes(templateKey) || templateKey.includes(candidateKey))
      .sort()
      .slice(0, 8);

  const readOrderRank = (templateKey) => Math.max(toptalOrder.indexOf(templateKey), 0);

  return { hasTemplate, composeTemplateLines, composeToptalLines, suggestTemplateKeys, readOrderRank };
}

export function readTemplateBaseKey(templateKey) {
  return variantKeyPattern.exec(templateKey)?.[1] ?? templateKey;
}
