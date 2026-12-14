import { cleanIgnoreLines, splitText } from './lines.mjs';

export const managedMarkerPrefix = '# ignore-files:';
export const projectMarkerLine = '# ignore-files: project';
export const guardMarkerLine = '# ignore-files: guard';

const toptalMarkerPattern =
  /^# (Created by|End of) https?:\/\/(?:www\.)?(?:toptal\.com\/developers\/gitignore|gitignore\.io)\/api\/(\S+)/;

export function parseTemplateKeyList(keyListText) {
  let decodedText = keyListText;
  try {
    decodedText = decodeURIComponent(keyListText);
  } catch {}
  return decodedText
    .split(',')
    .map((templateKey) => templateKey.trim().toLowerCase())
    .filter(Boolean);
}

function isHeaderLine(line) {
  const trimmedLine = line.trim();
  return trimmedLine.startsWith(managedMarkerPrefix) && trimmedLine !== projectMarkerLine && trimmedLine !== guardMarkerLine;
}

function parseManagedFile(fileLines, headerIndex) {
  const blockLines = { project: [], override: [] };
  let blockName = 'project';
  let hasGuard = false;
  fileLines.forEach((line, index) => {
    const trimmedLine = line.trim();
    if (index === headerIndex || trimmedLine === guardMarkerLine) {
      hasGuard ||= trimmedLine === guardMarkerLine;
      blockName = 'managed';
    } else if (trimmedLine === projectMarkerLine) {
      blockName = hasGuard ? 'override' : 'project';
    } else if (blockName !== 'managed') {
      blockLines[blockName].push(line);
    }
  });
  return {
    fileState: 'managed',
    previousKeys: parseTemplateKeyList(fileLines[headerIndex].trim().slice(managedMarkerPrefix.length)),
    projectLines: cleanIgnoreLines(blockLines.project.join('\n')),
    overrideLines: cleanIgnoreLines(blockLines.override.join('\n')),
    candidateLines: [],
  };
}

export function parseIgnoreFile(fileText) {
  if (fileText === undefined) {
    return { fileState: 'missing', previousKeys: [], projectLines: [], overrideLines: [], candidateLines: [] };
  }
  const fileLines = splitText(fileText);
  const headerIndex = fileLines.findIndex(isHeaderLine);
  if (headerIndex !== -1) return parseManagedFile(fileLines, headerIndex);
  const toptalKeys = [];
  const outsideLines = [];
  let isInsideToptalBlock = false;
  for (const line of fileLines) {
    const markerMatch = toptalMarkerPattern.exec(line.trim());
    if (markerMatch) {
      isInsideToptalBlock = markerMatch[1] === 'Created by';
      if (isInsideToptalBlock) toptalKeys.push(...parseTemplateKeyList(markerMatch[2]));
      continue;
    }
    if (!isInsideToptalBlock) outsideLines.push(line);
  }
  const hasClosedToptalBlock = toptalKeys.length > 0 && !isInsideToptalBlock;
  return {
    fileState: toptalKeys.length > 0 ? 'toptal' : 'custom',
    previousKeys: [...new Set(toptalKeys)],
    projectLines: undefined,
    overrideLines: [],
    candidateLines: cleanIgnoreLines((hasClosedToptalBlock ? outsideLines : fileLines).join('\n')),
  };
}

function joinSections(sections) {
  return sections
    .filter((section) => section.length > 0)
    .flatMap((section, index) => (index === 0 ? section : ['', ...section]));
}

export function renderIgnoreFile({ templateKeys, headSections, projectLines, guardSections = [], overrideLines = [] }) {
  const guardLines =
    guardSections.length > 0
      ? ['', guardMarkerLine, ...joinSections(guardSections), '', projectMarkerLine, ...overrideLines]
      : [];
  const fileLines = [
    `${managedMarkerPrefix} ${templateKeys.join(',')}`,
    ...joinSections(headSections),
    '',
    projectMarkerLine,
    ...projectLines,
    ...guardLines,
  ];
  return `${fileLines.join('\n')}\n`;
}
