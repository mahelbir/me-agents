import { gzipSync } from 'node:zlib';
import { loadSkillData } from '../scripts/lib/skill-data.mjs';
import { createTemplateCatalog, loadToptalTemplates } from '../scripts/lib/templates.mjs';

export const githubTemplateTexts = {
  linux: '# Linux\n*~\n.directory\n',
  macos: '# General\n.DS_Store\nIcon[\r]\n',
  windows: 'Thumbs.db\n[Dd]esktop.ini\n',
  jetbrains: '# JetBrains\n.idea/**/workspace.xml\n.idea/**/tasks.xml\n',
  visualstudiocode: '.vscode/*\n!.vscode/settings.json\n',
  node: '# Logs\nlogs\n*.log\nnode_modules/\ndist\n.env\n.env.*\n!.env.example\n',
  python: '__pycache__/\nbuild/\nlib/\nlib64/\n.venv\n',
};

export function createGithubTemplates(templateTexts = githubTemplateTexts) {
  return new Map(
    Object.entries(templateTexts).map(([templateKey, text]) => [templateKey, { name: templateKey, path: `${templateKey}.gitignore`, text }]),
  );
}

export const skillData = loadSkillData();

export function createFixtureCatalog(templateTexts) {
  return createTemplateCatalog({
    githubTemplates: createGithubTemplates(templateTexts),
    ...loadToptalTemplates(),
    templatePatches: skillData.templatePatches,
    agentWorkLists: skillData.agentWorkLists,
  });
}

function writeTarField(header, value, start, length) {
  header.write(value.slice(0, length), start, 'utf8');
}

function createTarHeader({ path, size = 0, typeFlag = '0', linkTarget = '' }) {
  const header = Buffer.alloc(512);
  writeTarField(header, path, 0, 100);
  writeTarField(header, '0000644\0', 100, 8);
  writeTarField(header, size.toString(8).padStart(11, '0'), 124, 12);
  header.write(typeFlag, 156, 'utf8');
  writeTarField(header, linkTarget, 157, 100);
  writeTarField(header, 'ustar\0', 257, 6);
  return header;
}

function padTarBody(body) {
  return Buffer.concat([body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

export function createTarArchive(tarEntries) {
  const blocks = [];
  for (const tarEntry of tarEntries) {
    const paxRecords = [
      ['path', tarEntry.paxPath],
      ['linkpath', tarEntry.paxLinkPath],
    ].filter(([, recordValue]) => recordValue);
    if (paxRecords.length > 0) {
      const paxBody = Buffer.from(
        paxRecords
          .map(([recordName, recordValue]) => {
            const record = ` ${recordName}=${recordValue}\n`;
            return `${record.length + String(record.length).length}${record}`;
          })
          .join(''),
      );
      blocks.push(createTarHeader({ path: 'PaxHeader', size: paxBody.length, typeFlag: 'x' }), padTarBody(paxBody));
    }
    const body = Buffer.from(tarEntry.text ?? '');
    blocks.push(createTarHeader({ ...tarEntry, size: body.length }), padTarBody(body));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}
