import { posix } from 'node:path';
import { splitText } from './lines.mjs';

const wildcardPattern = /[*?[]/;
const heredocPattern = /<<-?\s*["']?([A-Za-z_][\w-]*)["']?/g;

function joinDockerfileInstructions(dockerfileText) {
  const instructions = [];
  let pendingInstruction = '';
  let heredocTerminators = [];
  for (const rawLine of splitText(dockerfileText)) {
    const line = rawLine.trim();
    if (heredocTerminators.length > 0) {
      if (line === heredocTerminators[0]) heredocTerminators.shift();
      continue;
    }
    if (line === '' || line.startsWith('#')) continue;
    if (line.endsWith('\\')) {
      pendingInstruction += `${line.slice(0, -1)} `;
      continue;
    }
    const instruction = `${pendingInstruction}${line}`.trim();
    instructions.push(instruction);
    pendingInstruction = '';
    heredocTerminators = [...instruction.matchAll(heredocPattern)].map((heredocMatch) => heredocMatch[1]);
  }
  if (pendingInstruction.trim() !== '') instructions.push(pendingInstruction.trim());
  return instructions;
}

function readInstructionTokens(argumentsText) {
  if (argumentsText.startsWith('[')) {
    try {
      const parsedTokens = JSON.parse(argumentsText);
      if (Array.isArray(parsedTokens)) return parsedTokens.map(String);
    } catch {}
  }
  return argumentsText.split(/\s+/).filter(Boolean);
}

function cleanCopySource(copySource) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(copySource) || copySource.startsWith('git@') || copySource.includes('$')) {
    return undefined;
  }
  const sourceSegments = posix.normalize(copySource).replace(/^\/+/, '').replace(/\/+$/, '').split('/');
  const literalSegments = [];
  for (const segment of sourceSegments) {
    if (wildcardPattern.test(segment)) break;
    literalSegments.push(segment);
  }
  const literalPath = literalSegments.join('/');
  return literalPath === '' || literalPath === '.' ? undefined : literalPath;
}

export function readDockerfileCopySources(dockerfileText) {
  const copySources = [];
  for (const instruction of joinDockerfileInstructions(dockerfileText)) {
    const instructionMatch = /^(COPY|ADD)\s+(.*)$/i.exec(instruction);
    if (!instructionMatch) continue;
    const instructionTokens = readInstructionTokens(instructionMatch[2].trim());
    if (instructionTokens.some((token) => token.startsWith('--from'))) continue;
    const operandTokens = instructionTokens.filter((token) => !token.startsWith('--'));
    for (const sourceToken of operandTokens.slice(0, -1).filter((token) => !token.startsWith('<<'))) {
      const copySource = cleanCopySource(sourceToken);
      if (copySource !== undefined) copySources.push(copySource);
    }
  }
  return [...new Set(copySources)];
}

function escapeRegexCharacter(character) {
  return /[.+^${}()|\\/[\]]/.test(character) ? `\\${character}` : character;
}

export function convertDockerPatternToRegex(pattern) {
  let regexSource = '';
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === '*' && pattern[index + 1] === '*') {
      index += 1;
      if (pattern[index + 1] === '/') {
        index += 1;
        regexSource += '(?:.*/)?';
      } else {
        regexSource += '.*';
      }
    } else if (character === '*') {
      regexSource += '[^/]*';
    } else if (character === '?') {
      regexSource += '[^/]';
    } else if (character === '[' && pattern.indexOf(']', index + 1) !== -1) {
      const closingIndex = pattern.indexOf(']', index + 1);
      const classBody = pattern.slice(index + 1, closingIndex);
      regexSource += `[${classBody.startsWith('!') ? `^${classBody.slice(1)}` : classBody}]`;
      index = closingIndex;
    } else if (character === '\\' && index + 1 < pattern.length) {
      index += 1;
      regexSource += escapeRegexCharacter(pattern[index]);
    } else {
      regexSource += escapeRegexCharacter(character);
    }
  }
  return new RegExp(`^${regexSource}$`);
}

export function cleanDockerPattern(pattern) {
  const cleanedPattern = posix.normalize(pattern.trim()).replace(/^\/+/, '').replace(/\/+$/, '');
  return cleanedPattern === '.' ? '' : cleanedPattern;
}

export function createDockerMatcher(dockerignoreLines) {
  const matcherRules = dockerignoreLines
    .map((line) => {
      const isNegated = line.startsWith('!');
      const pattern = cleanDockerPattern(isNegated ? line.slice(1) : line);
      return { isNegated, pattern, regex: convertDockerPatternToRegex(pattern) };
    })
    .filter((matcherRule) => matcherRule.pattern !== '');
  const readPathMatch = (contextPath, parentRuleMatches) => {
    let isExcluded = false;
    const ruleMatches = matcherRules.map((matcherRule, index) => {
      let isRuleMatch = parentRuleMatches?.[index] === true;
      if (!isRuleMatch) {
        if (matcherRule.isNegated !== isExcluded) return false;
        isRuleMatch = matcherRule.regex.test(contextPath);
      }
      if (isRuleMatch) isExcluded = !matcherRule.isNegated;
      return isRuleMatch;
    });
    return { isExcluded, ruleMatches };
  };
  return (contextPath) => {
    const pathSegments = contextPath.split('/');
    let pathMatch;
    for (let index = 0; index < pathSegments.length; index += 1) {
      pathMatch = readPathMatch(pathSegments.slice(0, index + 1).join('/'), pathMatch?.ruleMatches);
    }
    return pathMatch.isExcluded;
  };
}

function readDockerfilesCopySources(dockerfiles) {
  return dockerfiles.flatMap(({ dockerfilePath, dockerfileText }) =>
    readDockerfileCopySources(dockerfileText).map((copySource) => ({ dockerfilePath, copySource })),
  );
}

export function findCopyReincludes(dockerfiles, dockerignoreLines) {
  const isExcluded = createDockerMatcher(dockerignoreLines);
  const seenLines = new Set(dockerignoreLines);
  return readDockerfilesCopySources(dockerfiles).flatMap(({ dockerfilePath, copySource }) => {
    const reincludeLine = `!${copySource}`;
    if (!isExcluded(copySource) || seenLines.has(reincludeLine)) return [];
    seenLines.add(reincludeLine);
    return [{ line: reincludeLine, dockerfilePath, copySource }];
  });
}

export function findBlockedCopySources(dockerfiles, dockerignoreLines) {
  const isExcluded = createDockerMatcher(dockerignoreLines);
  return readDockerfilesCopySources(dockerfiles).filter(({ copySource }) => isExcluded(copySource));
}

function createSamplePath(pattern) {
  return pattern
    .replace(/^(\*\*\/)+/, 'any-folder/')
    .replaceAll('**/', '')
    .replace(/\[!?([^\]])[^\]]*\]/g, '$1')
    .replace(/[*?]+/g, 'x');
}

export function createLineMatcher(dockerignoreLines) {
  const isExcluded = createDockerMatcher(dockerignoreLines);
  return (line) => {
    const pattern = cleanDockerPattern(line.replace(/^!/, ''));
    return pattern !== '' && isExcluded(createSamplePath(pattern));
  };
}

export function findSecretReincludes(dockerignoreLines, secretLines) {
  const isSecretLine = createLineMatcher(secretLines);
  return dockerignoreLines.filter((line) => line.startsWith('!') && isSecretLine(line));
}
