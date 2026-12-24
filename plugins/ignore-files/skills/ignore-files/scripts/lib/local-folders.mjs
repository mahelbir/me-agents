import { cleanDockerPattern } from './dockerfile.mjs';

const anyDepthPrefix = '**/';
const patternCharacters = /[*?[\]!#\\]/;

export function normalizeLocalFolder(folderText) {
  const folderPath = cleanDockerPattern(folderText);
  const isInsideProject = folderPath !== '' && folderPath.split('/')[0] !== '..';
  if (!isInsideProject || patternCharacters.test(folderPath)) return undefined;
  return folderText.trim().startsWith('/') ? `/${folderPath}` : folderPath;
}

export function createLocalFolderLine(localFolder) {
  return localFolder.startsWith('/') ? localFolder : `${anyDepthPrefix}${localFolder}`;
}

export function readLocalFolder(line) {
  if (!line.startsWith(anyDepthPrefix) && !line.startsWith('/')) return undefined;
  const localFolder = normalizeLocalFolder(line.startsWith('/') ? line : line.slice(anyDepthPrefix.length));
  return localFolder !== undefined && createLocalFolderLine(localFolder) === line ? localFolder : undefined;
}

function readFolderPath(folderText) {
  return normalizeLocalFolder(folderText.replace(/^(\*\*\/)+/, ''))?.replace(/^\//, '');
}

export function hasLocalFolderLine(lines, localFolder) {
  return lines.some((line) => readFolderPath(line) === readFolderPath(localFolder));
}
