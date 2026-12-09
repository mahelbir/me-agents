export function splitText(text) {
  return text.split(/\r?\n/);
}

export function trimIgnoreLine(line) {
  return line.replace(/\r+$/, '[\r]').replace(/(?<!\\) +$/, '');
}

export function cleanIgnoreLines(text) {
  return splitText(text)
    .map(trimIgnoreLine)
    .filter((line) => line.trim() !== '' && !line.startsWith('#'));
}

export function normalizeGitignoreLine(line) {
  const isNegated = line.startsWith('!');
  const pattern = isNegated ? line.slice(1) : line;
  if (!pattern.startsWith('**/')) return line;
  const remainder = pattern.slice(3);
  const body = remainder.endsWith('/') ? remainder.slice(0, -1) : remainder;
  if (body.includes('/')) return line;
  return `${isNegated ? '!' : ''}${remainder}`;
}

export function dedupeSections(sections, normalizeLine = (line) => line) {
  const seenKeys = new Set();
  return sections
    .map((section) =>
      section.filter((line) => {
        const lineKey = normalizeLine(line);
        if (seenKeys.has(lineKey)) return false;
        seenKeys.add(lineKey);
        return true;
      }),
    )
    .filter((section) => section.length > 0);
}

export function dedupeLines(lines, normalizeLine = (line) => line) {
  return dedupeSections([lines], normalizeLine)[0] ?? [];
}

export function convertGitignoreLineToDocker(line) {
  const isNegated = line.startsWith('!');
  const pattern = isNegated ? line.slice(1) : line;
  const body = pattern.endsWith('/') ? pattern.slice(0, -1) : pattern;
  const converted = body.includes('/') ? pattern : `**/${pattern}`;
  return `${isNegated ? '!' : ''}${converted}`;
}

export function subtractLines(lines, excludedLines, normalizeLine = (line) => line) {
  const excludedKeys = new Set(excludedLines.map(normalizeLine));
  return lines.filter((line) => !excludedKeys.has(normalizeLine(line)));
}
