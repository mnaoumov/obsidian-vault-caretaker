/**
@file

A name stored on disk in decomposed form (NFD) is reported, and its quick fix stores it in NFC on disk.

The fixture is written straight to disk with `fs`, the way such names arrive in a real vault (an old macOS volume, an
archive, another tool): Obsidian composes every name it creates itself. It then indexes the file under the NFC vault path
and keeps the NFD name in the adapter entry's `realpath`, which is the state the check reads.

The assertion a unit test cannot make: the note is still in the vault well after the rename. A bare `fs.rename` passes
every other check, and then the watcher's report of the old name reads as a deletion and removes the note 100 ms later.
*/

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

// `й` composed (U+0439); its NFD form is `и` (U+0438) followed by U+0306 COMBINING BREVE.
const NFC_NOTE_BASENAME = 'note-й';
const NFC_FOLDER_NAME = 'folder-й';

// Longer than the watcher's deferred-deletion retry (100 ms), with margin for a busy machine.
const SETTLE_IN_MILLISECONDS = 1500;

describe('Unicode name form', () => {
  it('reports a decomposed file and folder, stores both in NFC on disk, and keeps them and the link in the vault', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil }, nfcFolderName, nfcNoteBasename, settleInMilliseconds }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        interface AdapterFileEntry {
          readonly realpath: string;
        }
        interface RawAdapter {
          readonly files: Record<string, AdapterFileEntry | undefined>;
          readonly fsPromises: typeof import('node:fs/promises');
          readonly getFullRealPath: (realPath: string) => string;
        }
        const adapter = app.vault.adapter as RawAdapter & typeof app.vault.adapter;
        const rootPath = `unicode-probe-${Date.now().toString()}`;
        const notePath = `${rootPath}/${nfcNoteBasename}.md`;
        const folderPath = `${rootPath}/${nfcFolderName}`;
        const childPath = `${folderPath}/child.md`;
        const sourcePath = `${rootPath}/source.md`;
        function getRealPath(path: string): null | string {
          return adapter.files[path]?.realpath ?? null;
        }
        function unicodeProblem(path: string): null | Parameters<NonNullable<Plugin['problemFixes']>['getFixes']>[0] {
          return (plugin.linkEngine?.getProblems(path) ?? []).find((problem) => String(problem.pathViolation?.type) === 'UnicodeNotNormalized') ?? null;
        }
        try {
          await app.vault.createFolder(rootPath);
          await adapter.fsPromises.writeFile(adapter.getFullRealPath(notePath.normalize('NFD')), '# Decomposed\n');
          await adapter.fsPromises.mkdir(adapter.getFullRealPath(folderPath.normalize('NFD')));
          await adapter.fsPromises.writeFile(adapter.getFullRealPath(childPath.normalize('NFD')), '# Child\n');
          await waitUntil({ predicate: () => app.vault.getFileByPath(notePath) !== null && app.vault.getFileByPath(childPath) !== null, timeoutInMilliseconds: 5000 });
          await app.vault.create(sourcePath, `# Source\n\n[[${nfcNoteBasename}]]\n`);
          await waitUntil({ predicate: () => app.metadataCache.resolvedLinks[sourcePath]?.[notePath] === 1, timeoutInMilliseconds: 5000 });
          await waitUntil({ predicate: () => unicodeProblem(notePath) !== null && unicodeProblem(folderPath) !== null, timeoutInMilliseconds: 5000 });
          const realPathsBefore = { folder: getRealPath(folderPath), note: getRealPath(notePath) };
          const problem = unicodeProblem(notePath);
          const fixes = problem ? await plugin.problemFixes?.getFixes(problem) : undefined;
          const fix = fixes?.[0];
          if (!fix) {
            throw new Error('Missing Unicode fix');
          }
          await fix.run();
          const folderProblem = unicodeProblem(folderPath);
          if (folderProblem) {
            const [folderFix] = await plugin.problemFixes?.getFixes(folderProblem) ?? [];
            await folderFix?.run();
          }
          await waitUntil({ predicate: () => getRealPath(notePath) === notePath && getRealPath(folderPath) === folderPath, timeoutInMilliseconds: 5000 });
          await new Promise((resolve) => {
            window.setTimeout(resolve, settleInMilliseconds);
          });
          return {
            childContent: await app.vault.adapter.read(childPath),
            diskRootNames: await adapter.fsPromises.readdir(adapter.getFullRealPath(rootPath)),
            isChildInVault: app.vault.getFileByPath(childPath) !== null,
            isLinkResolved: app.metadataCache.resolvedLinks[sourcePath]?.[notePath] === 1,
            isNoteInVault: app.vault.getFileByPath(notePath) !== null,
            label: fix.label,
            problemsAfter: [notePath, folderPath].filter((path) => unicodeProblem(path) !== null),
            realPathsBefore
          };
        } finally {
          const folder = app.vault.getFolderByPath(rootPath);
          if (folder) {
            await app.fileManager.trashFile(folder);
          }
        }
      },
      input: { nfcFolderName: NFC_FOLDER_NAME, nfcNoteBasename: NFC_NOTE_BASENAME, settleInMilliseconds: SETTLE_IN_MILLISECONDS }
    });

    // The fixture really was decomposed on disk, which is what makes the rest of this mean anything.
    expect(result.realPathsBefore.note).toMatch(new RegExp(String.raw`${NFC_NOTE_BASENAME.normalize('NFD')}\.md$`, 'u'));
    expect(result.realPathsBefore.folder).toMatch(new RegExp(`${NFC_FOLDER_NAME.normalize('NFD')}$`, 'u'));
    expect(result.label).toBe('Store the name in Unicode NFC');
    expect(result.diskRootNames).toContain(`${NFC_NOTE_BASENAME}.md`);
    expect(result.diskRootNames).toContain(NFC_FOLDER_NAME);
    expect(result.diskRootNames).not.toContain(`${NFC_NOTE_BASENAME.normalize('NFD')}.md`);
    expect(result.diskRootNames).not.toContain(NFC_FOLDER_NAME.normalize('NFD'));
    expect(result.problemsAfter).toEqual([]);
    expect(result.isNoteInVault).toBe(true);
    expect(result.isChildInVault).toBe(true);
    expect(result.childContent).toBe('# Child\n');
    expect(result.isLinkResolved).toBe(true);
  });
});
