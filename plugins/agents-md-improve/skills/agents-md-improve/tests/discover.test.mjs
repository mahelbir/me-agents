import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(new URL('../scripts/discover.mjs', import.meta.url));
const fixturesRoot = realpathSync.native(mkdtempSync(join(tmpdir(), 'agents-md-improve-discover-')));
after(() => rmSync(fixturesRoot, { recursive: true, force: true }));

const gitConfigPath = join(fixturesRoot, 'gitconfig');
writeFileSync(gitConfigPath, '');
const fixtureEnvironment = {
  ...Object.fromEntries(Object.entries(process.env).filter(([environmentName]) => !environmentName.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: gitConfigPath,
  XDG_CONFIG_HOME: fixturesRoot,
  GIT_CEILING_DIRECTORIES: fixturesRoot,
};

function writeFixtureFile(fixtureRoot, relativePath, fileText = '# Instructions\n') {
  const filePath = join(fixtureRoot, relativePath);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, fileText);
}

function runFixtureGit(fixtureRoot, gitArguments) {
  execFileSync('git', gitArguments, { cwd: fixtureRoot, env: fixtureEnvironment, stdio: 'ignore' });
}

function createFixture(fixtureName, { isGitRepository }) {
  const fixtureRoot = join(fixturesRoot, fixtureName);
  mkdirSync(fixtureRoot);
  if (isGitRepository) runFixtureGit(fixtureRoot, ['init', '-q']);
  return fixtureRoot;
}

function runDiscover(workingDirectory, discoverArguments = []) {
  const discoverProcess = spawnSync(process.execPath, [scriptPath, ...discoverArguments], {
    cwd: workingDirectory,
    env: fixtureEnvironment,
    encoding: 'utf8',
  });
  return { reportText: discoverProcess.stdout, exitCode: discoverProcess.status };
}

function formatFileEntry(fixtureRoot, relativePath, detailLines = []) {
  return [relativePath, `  EDIT TARGET: ${join(fixtureRoot, relativePath)}`, ...detailLines, ''];
}

function formatReport(fixtureRoot, fileCount, entryLines) {
  return `${[`PROJECT ROOT: ${fixtureRoot}`, `FOUND ${fileCount} file(s)`, '', ...entryLines].join('\n')}\n`;
}

const repositoryRoot = createFixture('repository', { isGitRepository: true });
writeFixtureFile(repositoryRoot, '.gitignore', 'CLAUDE.local.md\n.claude/\ngenerated/\n');
writeFixtureFile(repositoryRoot, 'AGENTS.md');
writeFixtureFile(repositoryRoot, 'CLAUDE.local.md');
writeFixtureFile(repositoryRoot, '.claude/CLAUDE.md');
writeFixtureFile(repositoryRoot, '.agents/AGENTS.md');
writeFixtureFile(repositoryRoot, '.agents/skills/AGENTS.md');
writeFixtureFile(repositoryRoot, '.agents/skills/review/SKILL.md');
writeFixtureFile(repositoryRoot, '.agents/skills/review/AGENTS.md');
writeFixtureFile(repositoryRoot, '.agents/skills/review/references/CLAUDE.md');
writeFixtureFile(repositoryRoot, '.claude/skills/audit/SKILL.md');
writeFixtureFile(repositoryRoot, '.claude/skills/audit/AGENTS.md');
writeFixtureFile(repositoryRoot, 'docs/AGENTS.md', '<!-- CLAUDE.md is a symlink. Edit AGENTS.md. -->\n# Docs\n');
writeFixtureFile(repositoryRoot, 'packages/web/claude.md');
writeFixtureFile(repositoryRoot, 'packages/api/AGENTS.local.md');
writeFixtureFile(repositoryRoot, 'generated/AGENTS.md');
writeFixtureFile(repositoryRoot, 'node_modules/pkg/AGENTS.md');
writeFixtureFile(repositoryRoot, 'vendor/CLAUDE.md');
writeFixtureFile(repositoryRoot, 'nested/AGENTS.md');
runFixtureGit(repositoryRoot, ['add', 'AGENTS.md', 'nested/AGENTS.md']);
runFixtureGit(repositoryRoot, ['add', '-f', 'node_modules/pkg/AGENTS.md']);
runFixtureGit(join(repositoryRoot, 'nested'), ['init', '-q']);

const repositoryReport = formatReport(repositoryRoot, 8, [
  ...formatFileEntry(repositoryRoot, 'AGENTS.md'),
  ...formatFileEntry(repositoryRoot, 'CLAUDE.local.md'),
  ...formatFileEntry(repositoryRoot, '.agents/AGENTS.md'),
  ...formatFileEntry(repositoryRoot, '.claude/CLAUDE.md'),
  ...formatFileEntry(repositoryRoot, 'docs/AGENTS.md', ['  LEGACY MARKER: line 1']),
  ...formatFileEntry(repositoryRoot, '.agents/skills/AGENTS.md'),
  ...formatFileEntry(repositoryRoot, 'packages/api/AGENTS.local.md'),
  ...formatFileEntry(repositoryRoot, 'packages/web/claude.md', [
    '  NAME CASE: packages/web/claude.md (canonical CLAUDE.md)',
  ]),
  '.agents/skills/review/',
  '  SKIPPED: 2 file(s), skill directory',
  '',
  '.claude/skills/audit/',
  '  SKIPPED: 1 file(s), skill directory',
  '',
  'generated/',
  '  SKIPPED: 1 file(s), git-ignored directory',
  '',
  'nested/',
  '  SKIPPED: 1 file(s), nested repository or worktree',
  '',
  'node_modules/',
  '  SKIPPED: 1 file(s), dependency or build directory',
  '',
  'vendor/',
  '  SKIPPED: 1 file(s), dependency or build directory',
  '',
]);

test('discover reports every instruction file by depth and skips foreign directories', () => {
  assert.deepEqual(runDiscover(repositoryRoot), { reportText: repositoryReport, exitCode: 0 });
});

test('discover uses the git top level when started in a subdirectory', () => {
  assert.deepEqual(runDiscover(join(repositoryRoot, 'packages/web')), { reportText: repositoryReport, exitCode: 0 });
});

test('discover audits explicit paths past every skip and reports a missing one', () => {
  assert.deepEqual(runDiscover(repositoryRoot, ['generated/AGENTS.md', 'nested/AGENTS.md', 'missing/AGENTS.md']), {
    reportText: formatReport(repositoryRoot, 2, [
      ...formatFileEntry(repositoryRoot, 'generated/AGENTS.md'),
      ...formatFileEntry(repositoryRoot, 'nested/AGENTS.md'),
      'missing/AGENTS.md',
      '  NOT FOUND',
      '',
    ]),
    exitCode: 1,
  });
});

test('discover folds symlinks into their real file and flags a broken one', (testContext) => {
  const linksRoot = createFixture('links', { isGitRepository: true });
  writeFixtureFile(linksRoot, 'AGENTS.md');
  mkdirSync(join(linksRoot, 'broken'));
  try {
    symlinkSync('AGENTS.md', join(linksRoot, 'CLAUDE.md'));
    symlinkSync('../missing.md', join(linksRoot, 'broken/CLAUDE.md'));
  } catch (error) {
    testContext.skip(`symlinks unavailable: ${error.code}`);
    return;
  }
  assert.deepEqual(runDiscover(linksRoot), {
    reportText: formatReport(linksRoot, 1, [
      ...formatFileEntry(linksRoot, 'AGENTS.md', ['  SYMLINKS: CLAUDE.md']),
      'broken/CLAUDE.md',
      `  BROKEN SYMLINK: points at missing ${join(linksRoot, 'missing.md')}`,
      '',
    ]),
    exitCode: 1,
  });
});

test('discover audits the root file of a project that is itself a skill', () => {
  for (const isGitRepository of [true, false]) {
    const skillRoot = createFixture(`skill-${isGitRepository ? 'git' : 'plain'}`, { isGitRepository });
    writeFixtureFile(skillRoot, 'SKILL.md');
    writeFixtureFile(skillRoot, 'AGENTS.md');
    assert.deepEqual(runDiscover(skillRoot), {
      reportText: formatReport(skillRoot, 1, formatFileEntry(skillRoot, 'AGENTS.md')),
      exitCode: 0,
    });
  }
});

test('discover walks a folder outside git and skips dependency folders, nested repositories and skills', () => {
  const plainRoot = createFixture('plain', { isGitRepository: false });
  writeFixtureFile(plainRoot, 'AGENTS.md');
  writeFixtureFile(plainRoot, '.claude/CLAUDE.md');
  writeFixtureFile(plainRoot, 'generated/AGENTS.md');
  writeFixtureFile(plainRoot, 'node_modules/pkg/AGENTS.md');
  writeFixtureFile(plainRoot, 'sub/.git/HEAD', 'ref: refs/heads/main\n');
  writeFixtureFile(plainRoot, 'sub/AGENTS.md');
  writeFixtureFile(plainRoot, '.agents/skills/review/SKILL.md');
  writeFixtureFile(plainRoot, '.agents/skills/review/AGENTS.md');
  assert.deepEqual(runDiscover(plainRoot), {
    reportText: formatReport(plainRoot, 3, [
      ...formatFileEntry(plainRoot, 'AGENTS.md'),
      ...formatFileEntry(plainRoot, '.claude/CLAUDE.md'),
      ...formatFileEntry(plainRoot, 'generated/AGENTS.md'),
    ]),
    exitCode: 0,
  });
});

test('discover says so when a repository has no instruction file', () => {
  const emptyRoot = createFixture('empty', { isGitRepository: true });
  writeFixtureFile(emptyRoot, 'README.md', '# Readme\n');
  assert.deepEqual(runDiscover(emptyRoot), {
    reportText: formatReport(emptyRoot, 0, ['NO INSTRUCTION FILE FOUND']),
    exitCode: 1,
  });
});
