#!/usr/bin/env node
// Agents: to use this script, run `node backup.mjs --help` instead of reading this file.
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const ccSwitchBackupsPath = join(homedir(), '.cc-switch', 'backups');
const downloadsPath = join(homedir(), 'Downloads');
const transferFilePrefix = 'cc-switch-';
const backupFileExtension = '.db';
const backupMaxAgeMs = 60 * 60 * 1000;
const backupMenuPath = 'CC Switch → Settings → Advanced → Backup & Restore';

const usageText = `Transfer a CC Switch backup between machines.
CC Switch creates and restores the backup. This script only transfers the file
and leaves your active CC Switch data unchanged.

Usage:
  node backup.mjs export  Copy the latest CC Switch backup to Downloads.
  node backup.mjs import  Move the latest ${transferFilePrefix}*${backupFileExtension} file from Downloads to the CC Switch backups folder.
  node backup.mjs --help  Show this help.

Steps:
  1. On the old machine, choose ${backupMenuPath} → Backup Now.
  2. Run node backup.mjs export, then send the file from Downloads with LocalSend.
  3. On the new machine, run node backup.mjs import.
  4. Choose ${backupMenuPath} → the imported file → Restore.

The backup contains your API keys in plain text. Delete the copy in Downloads on the old machine
after sending it. On the new machine, import moves the file out of Downloads.

Exit codes:
  0  Success.
  1  Invalid command, missing backup, backup over an hour old or backup already in the list.`;

class CliError extends Error {}

function listBackupFiles(folderPath, fileNamePrefix = '') {
  if (!existsSync(folderPath)) return [];
  return readdirSync(folderPath, { withFileTypes: true })
    .filter(
      (folderEntry) => folderEntry.isFile() && folderEntry.name.startsWith(fileNamePrefix) && folderEntry.name.endsWith(backupFileExtension),
    )
    .map((folderEntry) => {
      const backupPath = join(folderPath, folderEntry.name);
      return { backupName: folderEntry.name, backupPath, backupModifiedMs: statSync(backupPath).mtimeMs };
    })
    .sort((leftBackup, rightBackup) => rightBackup.backupModifiedMs - leftBackup.backupModifiedMs);
}

function exportBackup() {
  const [newestBackup] = listBackupFiles(ccSwitchBackupsPath);
  if (!newestBackup) {
    throw new CliError(`No backups found in ${ccSwitchBackupsPath}. Choose ${backupMenuPath} → Backup Now, then run export again.`);
  }
  if (Date.now() - newestBackup.backupModifiedMs > backupMaxAgeMs) {
    const backupDateText = new Date(newestBackup.backupModifiedMs).toLocaleString('en-GB');
    throw new CliError(
      `The latest backup, ${newestBackup.backupName} (${backupDateText}), is over an hour old. Choose ${backupMenuPath} → Backup Now, then run export again.`,
    );
  }
  mkdirSync(downloadsPath, { recursive: true });
  const transferPath = join(downloadsPath, `${transferFilePrefix}${newestBackup.backupName}`);
  copyFileSync(newestBackup.backupPath, transferPath);
  console.log(`Copied to ${transferPath}`);
  console.log('Send the file with LocalSend, then delete this copy. It contains your API keys.');
}

function importBackup() {
  const [newestTransfer, ...olderTransfers] = listBackupFiles(downloadsPath, transferFilePrefix);
  if (!newestTransfer) {
    throw new CliError(`No ${transferFilePrefix}*${backupFileExtension} file found in ${downloadsPath}. Run export on the old machine and send the file with LocalSend.`);
  }
  const backupName = newestTransfer.backupName.slice(transferFilePrefix.length);
  const backupPath = join(ccSwitchBackupsPath, backupName);
  mkdirSync(ccSwitchBackupsPath, { recursive: true });
  try {
    copyFileSync(newestTransfer.backupPath, backupPath, constants.COPYFILE_EXCL);
  } catch (copyError) {
    if (copyError.code === 'EEXIST') throw new CliError(`${backupPath} already exists. The file is still at ${newestTransfer.backupPath}.`);
    throw copyError;
  }
  unlinkSync(newestTransfer.backupPath);
  console.log(`Moved to ${backupPath}`);
  for (const olderTransfer of olderTransfers) console.log(`Delete the older copy at ${olderTransfer.backupPath}`);
  console.log(`Now choose ${backupMenuPath} → ${backupName} → Restore.`);
}

const cliCommandRunners = { export: exportBackup, import: importBackup };

function readCliCommand(argumentTexts) {
  let parsedArguments;
  try {
    parsedArguments = parseArgs({
      args: argumentTexts,
      allowPositionals: true,
      options: { help: { type: 'boolean', short: 'h', default: false } },
    });
  } catch (parseError) {
    throw new CliError(`${parseError.message}\n\n${usageText}`);
  }
  if (parsedArguments.values.help) return 'help';
  const [cliCommand, ...extraPositionals] = parsedArguments.positionals;
  if (!Object.hasOwn(cliCommandRunners, cliCommand ?? '') || extraPositionals.length > 0) {
    throw new CliError(`Specify either export or import.\n\n${usageText}`);
  }
  return cliCommand;
}

try {
  const cliCommand = readCliCommand(process.argv.slice(2));
  if (cliCommand === 'help') console.log(usageText);
  else cliCommandRunners[cliCommand]();
} catch (cliError) {
  if (!(cliError instanceof CliError)) throw cliError;
  console.error(`error: ${cliError.message}`);
  process.exitCode = 1;
}
