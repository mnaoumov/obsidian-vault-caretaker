import type { App as AppOriginal } from 'obsidian';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { WriteProblemReportParams } from './problem-report.ts';

import { VAULT_SCOPE } from './check-scope.ts';
import {
  buildProblemReport,
  REPORT_SECTION_LIMIT,
  writeProblemReport
} from './problem-report.ts';

function createApp(): AppOriginal {
  const app = App.createConfigured__().asOriginalType__();
  app.vault.setConfig('newLinkFormat', 'absolute');
  return app;
}

function createParams(app: AppOriginal, problems: readonly LinkProblem[], reportPath = 'problems-report.md'): WriteProblemReportParams {
  return { app, createdAt: new Date(0), problems, reportPath, scope: VAULT_SCOPE };
}

function createProblem(sourcePath: string, message: string, kind: LinkProblem['row']['kind'] = 'link'): LinkProblem {
  return { cause: null, message, row: { id: message, key: null, kind, link: 'Missing', position: { end: { col: 1, line: 2, offset: 9 }, start: { col: 0, line: 2, offset: 8 } }, sourcePath, target: null, targetPath: null }, status: 'standing' };
}

describe('Problem report', () => {
  it('lists each kind with its count, links notes and only names other files', async () => {
    const app = createApp();
    await app.vault.create('Note.md', '');
    await app.vault.create('Bad #1.md', '');
    await app.vault.create('Image.png', '');
    const report = buildProblemReport(createParams(app, [
      createProblem('Note.md', 'Cannot resolve `odd` [[link]]'),
      createProblem('Image.png', 'Too long', 'path'),
      createProblem('Bad #1.md', 'Holds #', 'path'),
      { ...createProblem('Note.md', 'Outside', 'misplaced-attachment'), misplacedAttachment: { attachmentPath: 'Image.png', properAttachmentFolderPath: '/' } }
    ]));
    expect(report).toContain('problems-report: true');
    expect(report).toContain('4 problem(s) in the entire vault');
    expect(report).toContain('## Links (1)');
    expect(report).toMatch(/1\. Error: \[\[Note[^\n]*\]\], `Line 3`: `` Cannot resolve `odd` \[\[link\]\] ``/u);
    expect(report).toContain('## Path compatibility (2)');
    expect(report).toContain('1. Error: `Image.png`, `Line 3`: `Too long`');
    expect(report).toContain('1. Error: `Bad #1.md`');
    expect(report).toContain('1. Warning: [[Note');
  });

  it('caps a section and counts the rest', () => {
    const report = buildProblemReport(createParams(createApp(), Array.from({ length: REPORT_SECTION_LIMIT + 2 }, (_, index) => createProblem('Gone.md', String(index)))));
    expect(report.match(/^1\. /gmu)).toHaveLength(REPORT_SECTION_LIMIT);
    expect(report).toContain(`## Links (${String(REPORT_SECTION_LIMIT + 2)})`);
    expect(report).toContain('2 more not listed');
  });

  it('creates the note and its folder, replaces an earlier report or an empty note, and keeps a note somebody wrote', async () => {
    const app = createApp();
    await writeProblemReport(createParams(app, [], 'Reports/Problems.md'));
    const file = ensureNonNullable(app.vault.getFileByPath('Reports/Problems.md'));
    await writeProblemReport(createParams(app, [createProblem('Gone.md', 'Second run')], file.path));
    expect(await app.vault.read(file)).toContain('Second run');
    const own = await app.vault.create('Own.md', '');
    await writeProblemReport(createParams(app, [], own.path));
    expect(await app.vault.read(own)).toContain('problems-report: true');
    await app.vault.modify(own, 'My text');
    await expect(writeProblemReport(createParams(app, [], own.path))).rejects.toThrow('was not replaced');
    expect(await app.vault.read(own)).toBe('My text');
    await writeProblemReport(createParams(app, []));
    expect(app.vault.getFileByPath('problems-report.md')).not.toBeNull();
  });
});
