#!/usr/bin/env node
// Agents: to use this script, run `node skill-temizligi.mjs --help` instead of reading this file.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const ccSwitchSkillsPath = join(homedir(), '.cc-switch', 'skills');
const agySkillsPath = join(homedir(), '.gemini', 'config', 'skills');
const finderFileName = '.DS_Store';

const usageText = `skill-temizligi: Finder'ın skill klasörlerine bıraktığı ${finderFileName} dosyalarını siler.
CC Switch, Antigravity'deki skill'i kendi kopyasıyla karşılaştırır. Aradaki tek fark ${finderFileName} olsa bile
"同名但内容不同的 Skill，拒绝覆盖或删除" hatasını verip skill'i güncellemez, kapatmaz ve kaldırmaz.

Kullanım:
  node skill-temizligi.mjs         dosyaları siler, sildiklerini yazar
  node skill-temizligi.mjs --help  bu yardımı gösterir

Baktığı klasörler:
  ${ccSwitchSkillsPath}
  ${agySkillsPath}

kur.mjs ile git hook'unu açtıysan .githooks/pre-commit her commit'te bunu çalıştırır. Commit atmadan bir skill
güncelleyeceksen ve bu hatayı alıyorsan elle çalıştır.

Çıkış kodları:
  0  Tamam. Silinecek dosya yoksa hiçbir şey yazmaz.
  1  Hatalı seçenek ya da bir klasör okunamadı, bir dosya silinemedi.`;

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
    console.log(`Silindi: ${finderFilePath}`);
  }
}

try {
  const { values: cliOptions } = parseArgs({ options: { help: { type: 'boolean', short: 'h' } } });
  if (cliOptions.help) console.log(usageText);
  else removeFinderFiles();
} catch (cleanupError) {
  console.error(`hata: skill klasörleri temizlenemedi: ${cleanupError.message}`);
  process.exitCode = 1;
}
