import type { App as AppOriginal } from 'obsidian';
import type { Mock } from 'vitest';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { NameSpellingFinding } from './name-spelling.ts';
import type { PathRepairScope } from './problem-fixes.ts';

import { ProblemFixes } from './problem-fixes.ts';

interface Fixture {
  readonly addAcceptedWord: Mock<(word: string) => Promise<void>>;
  readonly app: AppOriginal;
  readonly fixes: ProblemFixes;
}

async function fixture(suggestions: readonly string[] = []): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  await app.vault.createFolder('Project');
  await app.vault.create('Project/Plna.md', '');
  const addAcceptedWord = vi.fn<(word: string) => Promise<void>>().mockResolvedValue();
  const fixes = new ProblemFixes({
    addAcceptedWord,
    addExternalUrlIgnorePattern: vi.fn(),
    app,
    getNameSuggestions: (): readonly string[] => suggestions,
    getPathRepairScope: (): PathRepairScope => castTo<PathRepairScope>({}),
    getProblems: (): readonly LinkProblem[] => [],
    normalizeUnicodeName: vi.fn(),
    notify: vi.fn(),
    repairs: castTo({})
  });
  return { addAcceptedWord, app, fixes };
}

function spellingProblem(path: string, finding: NameSpellingFinding): LinkProblem {
  return {
    cause: null,
    message: '',
    nameSpelling: finding,
    row: { id: `spelling:${finding.word}`, key: null, kind: 'spelling', link: path, position: null, sourcePath: path, target: null, targetPath: null },
    status: 'standing'
  };
}

describe('Quick fixes of a spelling problem', () => {
  it('renames the note in its folder to a suggestion, through Obsidian, so its links follow', async () => {
    const { app, fixes } = await fixture(['Plan', 'Plea', 'a/b']);
    const renameFile = vi.spyOn(app.fileManager, 'renameFile');
    const offered = await fixes.getFixes(spellingProblem('Project/Plna.md', { kind: 'misspelled', offsets: [0], replacements: [], word: 'Plna' }));
    expect(offered.map((fix) => fix.label)).toEqual(['Rename to Plan.md', 'Rename to Plea.md', 'Add Plna to accepted words']);
    await ensureNonNullable(offered[0]).run();
    expect(renameFile).toHaveBeenCalledTimes(1);
    expect(app.vault.getFileByPath('Project/Plan.md')).not.toBeNull();
  });

  it('renames a folder at the vault root, and accepts the word', async () => {
    const { addAcceptedWord, app, fixes } = await fixture();
    const offered = await fixes.getFixes(spellingProblem('Project', { kind: 'accent', offsets: [0], replacements: ['Próject'], word: 'Project' }));
    expect(offered.map((fix) => fix.label)).toEqual(['Rename to Próject', 'Add Project to accepted words']);
    await ensureNonNullable(offered[1]).run();
    expect(addAcceptedWord).toHaveBeenCalledWith('Project');
    await ensureNonNullable(offered[0]).run();
    expect(app.vault.getFileByPath('Próject/Plna.md')).not.toBeNull();
  });

  it('offers nothing for a name that left the vault, and is never batched', async () => {
    const { fixes } = await fixture(['Plan']);
    const finding: NameSpellingFinding = { kind: 'misspelled', offsets: [0], replacements: [], word: 'Plna' };
    await expect(fixes.getFixes(spellingProblem('Gone.md', finding))).resolves.toEqual([]);
    const plan = await fixes.planUnambiguousFixes([spellingProblem('Project/Plna.md', finding)]);
    expect(plan.fixes).toEqual([]);
  });
});
