#!/usr/bin/env node
// Agents: to use this script, run `node skill-list.mjs --help` instead of reading this file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ccSwitchDatabasePath = join(homedir(), '.cc-switch', 'cc-switch.db');
const skillListPath = join(dirname(fileURLToPath(import.meta.url)), 'skills.json');
const appColumnPrefix = 'enabled_';

const usageText = `Write the list of skills installed from repositories in CC Switch to skills.json.
Each line lists the skill name, its repository and the apps where it's enabled.
The script skips private local skills without a repository and opens the CC Switch database in read-only mode.

Usage:
  node skill-list.mjs         Write skills.json only if the list has changed.
  node skill-list.mjs --help  Show this help.

If you enabled Git hooks with setup.mjs, .githooks/pre-commit runs this script
and stages skills.json for each commit.

Exit codes:
  0  Success. The script writes nothing if CC Switch is missing or has no skills from repositories.
  1  Invalid option or unable to read the database or write the list.`;

function readSkillRows() {
  const ccSwitchDatabase = new DatabaseSync(ccSwitchDatabasePath, { readOnly: true });
  try {
    return ccSwitchDatabase.prepare("SELECT * FROM skills WHERE repo_owner <> '' ORDER BY directory").all();
  } finally {
    ccSwitchDatabase.close();
  }
}

function buildSkillEntry(skillRow) {
  return {
    name: skillRow.directory,
    repoUrl: `https://${skillRow.repo_host || 'github.com'}/${skillRow.repo_owner}/${skillRow.repo_name}`,
    apps: Object.keys(skillRow)
      .filter((columnName) => columnName.startsWith(appColumnPrefix) && skillRow[columnName])
      .map((columnName) => columnName.slice(appColumnPrefix.length))
      .sort(),
  };
}

function writeSkillList() {
  if (!existsSync(ccSwitchDatabasePath)) return;
  const skillLines = readSkillRows().map((skillRow) => `  ${JSON.stringify(buildSkillEntry(skillRow))}`);
  if (skillLines.length === 0) return;
  const skillListText = `[\n${skillLines.join(',\n')}\n]\n`;
  if (existsSync(skillListPath) && readFileSync(skillListPath, 'utf8') === skillListText) return;
  writeFileSync(skillListPath, skillListText);
  console.log(`Updated: ${skillListPath}`);
}

try {
  const { values: cliOptions } = parseArgs({ options: { help: { type: 'boolean', short: 'h' } } });
  if (cliOptions.help) console.log(usageText);
  else writeSkillList();
} catch (skillListError) {
  console.error(`error: Could not write the skill list: ${skillListError.message}`);
  process.exitCode = 1;
}
