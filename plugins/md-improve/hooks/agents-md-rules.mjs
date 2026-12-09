#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

const guidePath = new URL('../skills/md-improve/references/agents-md.md', import.meta.url);
const instructionFileNames = new Set(['agents.md', 'claude.md', 'agents.local.md', 'claude.local.md']);

function readHookInput() {
  try {
    return JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return null;
  }
}

function readGuideText() {
  try {
    return readFileSync(guidePath, 'utf8').replace(/\r/g, '').replace(/\n+$/, '');
  } catch {
    return '';
  }
}

const hookInput = readHookInput();
const filePath = hookInput?.tool_input?.file_path;
const fileName = typeof filePath === 'string' ? basename(filePath) : '';
const guideText = instructionFileNames.has(fileName.toLowerCase()) ? readGuideText() : '';

if (guideText) {
  const additionalContext = `MANDATORY — you are writing ${fileName}. Follow every rule below; they override your defaults.\n\n${guideText}`;
  process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext } })}\n`);
}
