import { cleanDockerPattern } from './dockerfile.mjs';

const anyDepthPrefix = '**/';
const patternCharacters = /[*?[\]!#\\]/;

export function normalizeLocalFolder(folderText) {
  const folderPath = cleanDockerPattern(folderText);
  const isInsideProject = folderPath !== '' && folderPath.split('/')[0] !== '..';
  return isInsideProject && !patternCharacters.test(folderPath) ? folderPath : undefined;
}

export function createLocalFolderLine(localFolder) {
  return `${anyDepthPrefix}${localFolder}`;
}

export function readLocalFolder(line) {
  if (!line.startsWith(anyDepthPrefix)) return undefined;
  const localFolder = normalizeLocalFolder(line.slice(anyDepthPrefix.length));
  return localFolder !== undefined && createLocalFolderLine(localFolder) === line ? localFolder : undefined;
}

export function hasLocalFolderLine(lines, localFolder) {
  return lines.some((line) => normalizeLocalFolder(line.replace(/^(\*\*\/)+/, '')) === localFolder);
}
