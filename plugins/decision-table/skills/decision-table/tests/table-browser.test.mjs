import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBrowserCommandPath } from '../scripts/decision-table.mjs';

test('readBrowserCommandPath reads the quoted path of an installed browser', () => {
  assert.equal(
    readBrowserCommandPath('"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --single-argument %1', {}),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  );
});

test('readBrowserCommandPath reads the unquoted path of a Microsoft Store browser', () => {
  const storeBrowserDir = 'C:\\Program Files\\WindowsApps\\Mozilla.Firefox_104.0.2.0_x64__n80bbvh6b1yt2\\VFS\\ProgramFiles\\Firefox Package Root';
  assert.equal(readBrowserCommandPath(`${storeBrowserDir}\\firefox.exe -osint -url "%1"`, {}), `${storeBrowserDir}\\firefox.exe`);
});

test('readBrowserCommandPath fills in environment variables', () => {
  assert.equal(
    readBrowserCommandPath('%ProgramFiles%\\Browser\\browser.exe %1', { ProgramFiles: 'C:\\Program Files' }),
    'C:\\Program Files\\Browser\\browser.exe',
  );
});

test('readBrowserCommandPath restores a user folder whose letters reg.exe garbled', () => {
  assert.equal(
    readBrowserCommandPath('"C:\\Users\\Zo\uFFFD-Ren\uFFFDe\\AppData\\Local\\Vivaldi\\Application\\vivaldi.exe" "%1"', { LOCALAPPDATA: 'C:\\Users\\Zoë-Renée\\AppData\\Local' }),
    'C:\\Users\\Zoë-Renée\\AppData\\Local\\Vivaldi\\Application\\vivaldi.exe',
  );
});

test('readBrowserCommandPath finds no path in an empty or missing command', () => {
  assert.equal(readBrowserCommandPath('', {}), null);
  assert.equal(readBrowserCommandPath('(value not set)', {}), null);
});
