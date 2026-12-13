#!/usr/bin/env node
// Agents: to use this script, run `node yedek.mjs --help` instead of reading this file.
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const ccSwitchBackupsPath = join(homedir(), '.cc-switch', 'backups');
const downloadsPath = join(homedir(), 'Downloads');
const transferFilePrefix = 'cc-switch-';
const backupFileExtension = '.db';
const backupMaxAgeMs = 60 * 60 * 1000;
const backupMenuPath = 'CC Switch → Ayarlar → Gelişmiş → Yedekleme ve Geri Yükleme';

const usageText = `yedek: CC Switch yedeğini bir makineden ötekine taşır. Yedeği CC Switch alır ve geri yükler,
bu script yalnızca dosyayı taşır ve CC Switch'in verisine dokunmaz.

Kullanım:
  node yedek.mjs export   CC Switch'in en yeni yedeğini İndirilenler'e kopyalar
  node yedek.mjs import   İndirilenler'deki en yeni ${transferFilePrefix}*${backupFileExtension} dosyasını CC Switch'in yedek listesine taşır
  node yedek.mjs --help   bu yardımı gösterir

Adımlar:
  1. Eski makinede ${backupMenuPath} → Şimdi Yedekle.
  2. Eski makinede node yedek.mjs export, sonra İndirilenler'deki dosyayı LocalSend ile gönder.
  3. Yeni makinede node yedek.mjs import.
  4. Yeni makinede ${backupMenuPath} → taşınan dosya → Geri yükle.

Yedekte API anahtarların açık durur. Gönderdikten sonra eski makinedeki kopyayı sil. import dosyayı
İndirilenler'den taşır, orada kopya bırakmaz.

Çıkış kodları:
  0  Tamam.
  1  Hatalı komut, yedek yok, yedek bir saatten eski ya da yedek listede zaten var.`;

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
    throw new CliError(`${ccSwitchBackupsPath} içinde yedek yok. ${backupMenuPath} → Şimdi Yedekle, sonra bunu yeniden çalıştır.`);
  }
  if (Date.now() - newestBackup.backupModifiedMs > backupMaxAgeMs) {
    const backupDateText = new Date(newestBackup.backupModifiedMs).toLocaleString('tr-TR');
    throw new CliError(
      `En yeni yedek ${newestBackup.backupName}, ${backupDateText} tarihinde alınmış. ${backupMenuPath} → Şimdi Yedekle, sonra bunu yeniden çalıştır.`,
    );
  }
  mkdirSync(downloadsPath, { recursive: true });
  const transferPath = join(downloadsPath, `${transferFilePrefix}${newestBackup.backupName}`);
  copyFileSync(newestBackup.backupPath, transferPath);
  console.log(`Kopyalandı: ${transferPath}`);
  console.log('LocalSend ile gönder, sonra bu kopyayı sil. İçinde API anahtarların var.');
}

function importBackup() {
  const [newestTransfer, ...olderTransfers] = listBackupFiles(downloadsPath, transferFilePrefix);
  if (!newestTransfer) {
    throw new CliError(`${downloadsPath} içinde ${transferFilePrefix}*${backupFileExtension} yok. Önce eski makinede export çalıştırıp dosyayı LocalSend ile gönder.`);
  }
  const backupName = newestTransfer.backupName.slice(transferFilePrefix.length);
  const backupPath = join(ccSwitchBackupsPath, backupName);
  mkdirSync(ccSwitchBackupsPath, { recursive: true });
  try {
    copyFileSync(newestTransfer.backupPath, backupPath, constants.COPYFILE_EXCL);
  } catch (copyError) {
    if (copyError.code === 'EEXIST') throw new CliError(`${backupPath} zaten var. ${newestTransfer.backupPath} yerinde bırakıldı.`);
    throw copyError;
  }
  unlinkSync(newestTransfer.backupPath);
  console.log(`Taşındı: ${backupPath}`);
  for (const olderTransfer of olderTransfers) console.log(`Eski bir kopya kaldı, onu sil: ${olderTransfer.backupPath}`);
  console.log(`Şimdi ${backupMenuPath} → ${backupName} → Geri yükle.`);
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
    throw new CliError(`komut olarak export ya da import ver\n\n${usageText}`);
  }
  return cliCommand;
}

try {
  const cliCommand = readCliCommand(process.argv.slice(2));
  if (cliCommand === 'help') console.log(usageText);
  else cliCommandRunners[cliCommand]();
} catch (cliError) {
  if (!(cliError instanceof CliError)) throw cliError;
  console.error(`hata: ${cliError.message}`);
  process.exitCode = 1;
}
