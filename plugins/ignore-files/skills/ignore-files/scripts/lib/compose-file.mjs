import { splitText } from './lines.mjs';

const variableDefaultPattern = /\$\{\w+:?-([^}]*)\}/g;
const workingDirectoryPattern = /\$(?:PWD\b|\{PWD\})/g;
const shortVolumePattern = /(?:^|[\s"'[,])(\.{1,2}(?:\/[^\s:"',\]]*)?):\//g;
const longVolumePattern = /\b(?:source|device):\s*["']?(\.{1,2}(?:\/[^\s"',}]*)?)(?=["',}\s]|$)/g;

export function readComposeVolumeSources(composeText) {
  const volumeSources = splitText(composeText)
    .filter((line) => !line.trimStart().startsWith('#'))
    .map((line) => line.replace(variableDefaultPattern, '$1').replace(workingDirectoryPattern, '.'))
    .flatMap((line) => [...line.matchAll(shortVolumePattern), ...line.matchAll(longVolumePattern)])
    .map((volumeMatch) => volumeMatch[1]);
  return [...new Set(volumeSources)];
}
