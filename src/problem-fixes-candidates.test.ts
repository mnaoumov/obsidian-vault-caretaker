import type { App as AppOriginal } from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { AutoRepairComponent } from './auto-repair-component.ts';
import type { LinkProblem } from './link-model.ts';
import type { PathRepairScope } from './problem-fixes.ts';

import { ProblemFixes } from './problem-fixes.ts';

async function candidateLabels(service: ProblemFixes, link: string): Promise<string[]> {
  const fixes = await service.getFixes(missingLinkProblem(link));
  return fixes.map((fix) => fix.label).filter((label) => label.startsWith('Use '));
}

async function createApp(paths: readonly string[]): Promise<AppOriginal> {
  const app = App.createConfigured__().asOriginalType__();
  for (const path of paths) {
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index++) {
      const folderPath = parts.slice(0, index).join('/');
      if (!app.vault.getFolderByPath(folderPath)) {
        await app.vault.createFolder(folderPath);
      }
    }
    await app.vault.create(path, '');
  }
  return app;
}

function createService(app: AppOriginal, folderNoteFileNames: readonly string[]): ProblemFixes {
  return new ProblemFixes({
    addAcceptedWord: vi.fn(),
    addExternalUrlIgnorePattern: vi.fn(),
    app,
    getFolderNoteFileNames: (): readonly string[] => folderNoteFileNames,
    getNameSuggestions: (): readonly string[] => [],
    getPathRepairScope: (): PathRepairScope => ({ forbiddenCharacterReplacement: '-', maxVaultRootPathLength: 0, platforms: [], shouldNormalizeUnicodeNames: false }),
    getProblems: (): readonly LinkProblem[] => [],
    normalizeUnicodeName: vi.fn(),
    notify: vi.fn(),
    repairs: castTo<AutoRepairComponent>({}),
    shouldUseGitHistory: (): boolean => false
  });
}

function missingLinkProblem(link: string): LinkProblem {
  return { cause: null, message: 'Missing', row: { id: link, key: null, kind: 'link', link, position: null, sourcePath: 'Source.md', target: null, targetPath: null }, status: 'standing' };
}

describe('ProblemFixes broken-link candidates, as Fix broken links in Consistent Attachments and Links offers them', () => {
  it('matches an alias against the folder name of a missing folder note only when its file name is a folder note name', async () => {
    const app = await createApp(['Archive/Renamed/index.md', 'Source.md']);
    vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => file.path === 'Archive/Renamed/index.md' ? { frontmatter: { aliases: ['Project'] } } : {});
    const withFolderNotes = await candidateLabels(createService(app, ['index.md']), 'Project/index');
    expect(withFolderNotes.some((label) => label.includes('aliases hold the old name "Project"'))).toBe(true);
    const withoutFolderNotes = await candidateLabels(createService(app, []), 'Project/index');
    expect(withoutFolderNotes.some((label) => label.includes('aliases hold'))).toBe(false);
  });

  it('finds a moved folder note by its folder and name', async () => {
    const app = await createApp(['Archive/Project/index.md', 'Source.md']);
    const labels = await candidateLabels(createService(app, ['index.md']), 'Project/index');
    expect(labels.some((label) => label.includes('Archive/Project/index.md'))).toBe(true);
  });

  it('finds a note whose folder was renamed', async () => {
    const app = await createApp(['New/Note.md', 'Source.md']);
    const labels = await candidateLabels(createService(app, []), 'Old/Note');
    expect(labels.some((label) => label.includes('New/Note.md'))).toBe(true);
  });
});
