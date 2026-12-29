#!/usr/bin/env node
// Agents: to use this script, run `node skill-cleanup.mjs --help` instead of reading this file.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const ccSwitchSkillsPath = join(homedir(), '.cc-switch', 'skills');
const agySkillsPath = join(homedir(), '.gemini', 'config', 'skills');
const finderFileName = '.DS_Store';

const usageText = `Remove the ${finderFileName} files that Finder leaves in skill folders.
CC Switch compares the skill in Antigravity with its own copy. Even if only ${finderFileName} differs,
CC Switch reports that the skills have the same name but different contents and refuses to update,
disable or remove the skill.

Usage:
  node skill-cleanup.mjs         Delete the files and print each path.
  node skill-cleanup.mjs --help  Show this help.

Folders to check:
  ${ccSwitchSkillsPath}
  ${agySkillsPath}

If you enabled Git hooks with setup.mjs, .githooks/pre-commit runs this script on every commit.
Run it manually if you see this error while updating a skill before your next commit.

Exit codes:
  0  Success. The script prints nothing if there are no files to delete.
  1  Invalid option or unable to read a folder or delete a file.`;

function listSkillPaths(skillsPath) {
  if (!existsSync(skillsPath)) return [];
  return readdirSync(skillsPath)
    .map((skillName) => join(skillsPath, skillName))
    .filter((skillPath) => statSync(skillPath, { throwIfNoEntry: false })?.isDirectory());
}

function listFinderFilePaths(folderPath) {
  return readdirSync(folderPath, { withFileTypes: true }).flatMap((folderEntry) => {
    const entryPath = join(folderPath, folderEntry.name);
    if (folderEntry.isDirectory()) return listFinderFilePaths(entryPath);
    return folderEntry.isFile() && folderEntry.name === finderFileName ? [entryPath] : [];
  });
}

function removeFinderFiles() {
  const skillPaths = [ccSwitchSkillsPath, agySkillsPath].flatMap(listSkillPaths);
  for (const finderFilePath of skillPaths.flatMap((skillPath) => listFinderFilePaths(skillPath))) {
    rmSync(finderFilePath, { force: true });
    console.log(`Deleted: ${finderFilePath}`);
  }
}

try {
  const { values: cliOptions } = parseArgs({ options: { help: { type: 'boolean', short: 'h' } } });
  if (cliOptions.help) console.log(usageText);
  else removeFinderFiles();
} catch (cleanupError) {
  console.error(`error: Could not clean up the skill folders: ${cleanupError.message}`);
  process.exitCode = 1;
}
