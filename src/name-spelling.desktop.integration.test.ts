import {
  evalInObsidian,
  pollInObsidian
} from 'obsidian-integration-testing';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

const ROOT = 'Spelling probe';
const TIMEOUT_IN_MILLISECONDS = 120_000;
const DICTIONARY_TIMEOUT_IN_MILLISECONDS = 90_000;
/**
`Cтаття`, whose first letter is Latin.
*/
const MIXED_WORD = 'Cтаття';
const PATHS = [
  'Meating notes.md',
  'Estacion del proyecto.md',
  'Estación.md',
  '!!files/Zzqwx.md',
  'Nested/!!files/Zzqwx.md',
  'Nested/My !!files/Zzqwx.md',
  'Zzqwx.png',
  `${MIXED_WORD}.md`
];

interface SpellingSettings {
  readonly acceptedWords: readonly string[];
  readonly checkSeverities: object;
  readonly spellingExcludePaths: readonly string[];
  readonly spellingIncludePaths: readonly string[];
  readonly spellingLanguages: readonly string[];
}

async function applySettings(settings: SpellingSettings): Promise<void> {
  await evalInObsidian({
    async callback({ app, newSettings }) {
      const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
      await plugin.settingsComponent?.editAndSave((value) => {
        Object.assign(value, newSettings);
      });
    },
    input: { newSettings: settings }
  });
}

/**
Reads the real English and Spanish dictionaries from the web, as the check does once the user turns it on.
*/
describe('Spelling in file and folder names', () => {
  beforeAll(async () => {
    await evalInObsidian({
      async callback({ app, paths, root }) {
        for (const folder of ['', '/!!files', '/Nested', '/Nested/!!files', '/Nested/My !!files']) {
          await app.vault.createFolder(root + folder);
        }
        for (const path of paths) {
          await app.vault.create(`${root}/${path}`, '');
        }
        await app.vault.create(`${root}/Source.md`, `[[${root}/Meating notes]]`);
      },
      input: { paths: PATHS, root: ROOT }
    });
  });

  afterAll(async () => {
    await applySettings({ acceptedWords: [], checkSeverities: {}, spellingExcludePaths: [], spellingIncludePaths: [], spellingLanguages: [] });
    await evalInObsidian({
      async callback({ app, root }) {
        const folder = app.vault.getFolderByPath(root);
        if (folder) {
          await app.vault.delete(folder, true);
        }
      },
      input: { root: ROOT }
    });
  });

  it('lists the misspelled names outside the excluded folders, and renames one with its links', async () => {
    await applySettings({
      acceptedWords: [],
      // The enum's value: the settings are applied inside Obsidian.
      checkSeverities: { 'misspelled-name': 'Warning', 'mixed-script-name': 'Warning', 'unaccented-name': 'Warning' },
      spellingExcludePaths: ['**/!!files'],
      spellingIncludePaths: [ROOT],
      spellingLanguages: ['en', 'es']
    });
    const listed = await pollInObsidian({
      input: { root: ROOT },
      intervalInMilliseconds: 500,
      poll({ app, root }): string[] {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        return plugin.pendingScanCount > 0 ? [] : (plugin.linkEngine?.getAllProblems() ?? [])
          .filter((problem) => problem.nameSpelling && problem.row.sourcePath.startsWith(root))
          .map((problem) => `${problem.row.sourcePath.slice(root.length + 1)}: ${String(problem.nameSpelling?.kind)}`)
          .sort();
      },
      timeoutInMilliseconds: DICTIONARY_TIMEOUT_IN_MILLISECONDS,
      timeoutMessage: 'the names to be checked against the downloaded dictionaries',
      until(lines) {
        return lines.length > 0;
      }
    });
    expect(listed).toEqual([
      `${MIXED_WORD}.md: mixed-script`,
      'Estacion del proyecto.md: accent',
      'Meating notes.md: misspelled',
      'Nested/My !!files/Zzqwx.md: misspelled'
    ]);

    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil }, root }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const target = app.vault.getFileByPath(`${root}/Meating notes.md`);
        const source = app.vault.getFileByPath(`${root}/Source.md`);
        const problem = plugin.linkEngine?.getProblems(target?.path ?? '').find((item) => item.nameSpelling);
        if (!target || !source || !problem) {
          throw new Error('Missing problem');
        }
        const fixes = await plugin.problemFixes?.getFixes(problem) ?? [];
        await waitUntil({ predicate: () => app.metadataCache.resolvedLinks[source.path]?.[target.path] === 1, timeoutInMilliseconds: 8000 });
        await fixes.find((fix) => fix.label === 'Rename to Meeting notes.md')?.run();
        return {
          content: await app.vault.read(source),
          labels: fixes.map((fix) => fix.label),
          path: target.path,
          problemCount: (plugin.linkEngine?.getProblems(target.path) ?? []).length
        };
      },
      input: { root: ROOT }
    });
    expect(result.labels).toContain('Rename to Meeting notes.md');
    expect(result.labels.at(-1)).toBe('Add Meating to accepted words');
    expect(result.path).toBe(`${ROOT}/Meeting notes.md`);
    expect(result.content).toContain('Meeting notes');
    expect(result.problemCount).toBe(0);
  }, TIMEOUT_IN_MILLISECONDS);
});
