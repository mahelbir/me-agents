#!/usr/bin/env node
// Agents: to use this script, run `node skill-listesi.mjs --help` instead of reading this file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ccSwitchDatabasePath = join(homedir(), '.cc-switch', 'cc-switch.db');
const skillListPath = join(dirname(fileURLToPath(import.meta.url)), 'skills.json');
const appColumnPrefix = 'enabled_';

const usageText = `skill-listesi: CC Switch'e bir repodan kurulmuş skill'lerin listesini skills.json dosyasına yazar.
Her satırda skill'in adı, geldiği repo ve açık olduğu uygulamalar durur. Reposu olmayan yerel skill'ler, yani özel
olanlar listeye girmez. CC Switch'in veritabanını yalnızca okur.

Kullanım:
  node skill-listesi.mjs         listeyi yazar, liste değişmediyse dosyaya dokunmaz
  node skill-listesi.mjs --help  bu yardımı gösterir

kur.mjs ile git hook'unu açtıysan .githooks/pre-commit her commit'te bunu çalıştırır ve skills.json'ı o commit'e ekler.

Çıkış kodları:
  0  Tamam. CC Switch bu makinede yoksa ya da içinde repodan kurulmuş skill yoksa hiçbir şey yazmaz.
  1  Hatalı seçenek ya da veritabanı okunamadı.`;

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
  console.log(`Güncellendi: ${skillListPath}`);
}

try {
  const { values: cliOptions } = parseArgs({ options: { help: { type: 'boolean', short: 'h' } } });
  if (cliOptions.help) console.log(usageText);
  else writeSkillList();
} catch (skillListError) {
  console.error(`hata: skill listesi yazılamadı: ${skillListError.message}`);
  process.exitCode = 1;
}
