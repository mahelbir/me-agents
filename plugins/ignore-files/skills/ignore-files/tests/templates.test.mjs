import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadToptalTemplates, readGithubTemplates } from '../scripts/lib/templates.mjs';
import { createFixtureCatalog, createTarArchive } from './fixtures.mjs';

test('readGithubTemplates prefers root over Global over community and follows links', () => {
  const archiveBuffer = createTarArchive([
    { path: 'gitignore-main/community/JavaScript/Vue.gitignore', text: 'community-vue\n' },
    { path: 'gitignore-main/Global/Vue.gitignore', text: 'global-vue\n' },
    { path: 'gitignore-main/Global/macOS.gitignore', text: '.DS_Store\n' },
    { path: 'gitignore-main/Leiningen.gitignore', text: 'lein\n' },
    { path: 'gitignore-main/Clojure.gitignore', typeFlag: '2', linkTarget: 'Leiningen.gitignore' },
    { path: 'ignored', paxPath: 'gitignore-main/Global/LongName.gitignore', text: 'long\n' },
    { path: 'gitignore-main/LongLink.gitignore', typeFlag: '2', paxLinkPath: 'Global/LongName.gitignore' },
    { path: 'gitignore-main/README.md', text: 'readme\n' },
  ]);
  const githubTemplates = readGithubTemplates(archiveBuffer);
  assert.equal(githubTemplates.get('vue').text, 'global-vue\n');
  assert.equal(githubTemplates.get('macos').path, 'Global/macOS.gitignore');
  assert.equal(githubTemplates.get('clojure').text, 'lein\n');
  assert.equal(githubTemplates.get('longname').text, 'long\n');
  assert.equal(githubTemplates.get('longlink').text, 'long\n');
  assert.equal(githubTemplates.has('readme'), false);
});

test('loadToptalTemplates reads the frozen set with patches, stacks and order', () => {
  const { toptalTemplates, toptalOrder } = loadToptalTemplates();
  assert.equal([...toptalTemplates.values()].filter((toptalTemplate) => toptalTemplate.text).length, 571);
  assert.ok(toptalTemplates.get('jetbrains+all').patchText.includes('!.idea/codeStyles'));
  assert.equal(toptalTemplates.get('django').stackTexts.length, 1);
  assert.deepEqual(toptalOrder.slice(0, 2), ['java', 'gradle']);
});

test('composeTemplateLines uses github first and adds the Toptal patch', () => {
  const templateCatalog = createFixtureCatalog();
  const jetbrainsLines = templateCatalog.composeTemplateLines('jetbrains+all');
  assert.deepEqual(jetbrainsLines.slice(0, 2), ['.idea/**/workspace.xml', '.idea/**/tasks.xml']);
  assert.ok(jetbrainsLines.includes('!.idea/codeStyles'));
  assert.ok(templateCatalog.composeTemplateLines('node').includes('.webpack/'));
  assert.deepEqual(templateCatalog.composeTemplateLines('dotenv'), ['.env']);
});

test('composeTemplateLines applies the patch file', () => {
  const pythonLines = createFixtureCatalog().composeTemplateLines('python');
  assert.ok(pythonLines.includes('/lib/') && pythonLines.includes('/lib64/'));
  assert.ok(!pythonLines.includes('lib/'));
});

test('hasTemplate and suggestTemplateKeys cover both sources', () => {
  const templateCatalog = createFixtureCatalog();
  assert.equal(templateCatalog.hasTemplate('django'), true);
  assert.equal(templateCatalog.hasTemplate('no-such-template'), false);
  assert.ok(templateCatalog.suggestTemplateKeys('jetbrain').includes('jetbrains+all'));
  assert.ok(templateCatalog.readOrderRank('gradle') > templateCatalog.readOrderRank('node'));
  assert.equal(templateCatalog.readOrderRank('java'), templateCatalog.readOrderRank('node'));
});
