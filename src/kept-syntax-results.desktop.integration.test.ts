import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Kept syntax results', () => {
  it('reads only the notes changed since the last check, and every note again after they are forgotten', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const root = 'kept-syntax-probe';
        const scope = { kind: 'folder', path: root } as const;
        const reads: string[] = [];
        const vault = app.vault;
        // Another plugin may have patched the method as an own property, which is put back as it was.
        const ownCachedRead = Object.getOwnPropertyDescriptor(vault, 'cachedRead');
        const originalCachedRead = vault.cachedRead.bind(vault);
        async function setMode(mode: string): Promise<void> {
          await plugin.settingsComponent?.editAndSave((value) => {
            // The enum's value; the callback runs inside Obsidian, where nothing can be imported.
            Object.assign(value, { checkMode: mode });
          });
        }
        async function countReadsOfCheck(): Promise<string[]> {
          reads.length = 0;
          await plugin.runCheck(scope);
          return reads.filter((path) => path.startsWith(root)).sort();
        }
        function getSyntaxPaths(): string[] {
          return (plugin.linkEngine?.getAllProblems() ?? []).filter((problem) => problem.row.kind === 'syntax' && problem.row.sourcePath.startsWith(root)).map((problem) => problem.row.sourcePath);
        }
        try {
          await setMode('OnDemand');
          await app.vault.createFolder(root);
          const broken = await app.vault.create(`${root}/Broken.md`, 'An `unclosed code span\n');
          const clean = await app.vault.create(`${root}/Clean.md`, 'Clean\n');
          await waitUntil({ predicate: () => Boolean(app.metadataCache.getFileCache(broken) && app.metadataCache.getFileCache(clean)), timeoutInMilliseconds: 8000 });
          app.commands.executeCommandById('vault-caretaker:forget-kept-syntax-results');
          Object.defineProperty(vault, 'cachedRead', {
            configurable: true,
            value: async (file: import('obsidian').TFile): Promise<string> => {
              reads.push(file.path);
              return originalCachedRead(file);
            },
            writable: true
          });
          const first = await countReadsOfCheck();
          const second = await countReadsOfCheck();
          const listedAfterSecond = getSyntaxPaths();
          // The modification time has a resolution of one millisecond on some file systems; the size changes too.
          await app.vault.modify(clean, 'Still clean, and longer\n');
          const third = await countReadsOfCheck();
          return { first, listedAfterSecond, second, third };
        } finally {
          if (ownCachedRead) {
            Object.defineProperty(vault, 'cachedRead', ownCachedRead);
          } else {
            Reflect.deleteProperty(vault, 'cachedRead');
          }
          await setMode('Continuous');
          const folder = app.vault.getAbstractFileByPath(root);
          if (folder) {
            await app.fileManager.trashFile(folder);
          }
        }
      }
    });
    expect(result.first).toEqual(['kept-syntax-probe/Broken.md', 'kept-syntax-probe/Clean.md']);
    expect(result.second).toEqual([]);
    expect(result.listedAfterSecond).toEqual(['kept-syntax-probe/Broken.md']);
    expect(result.third).toEqual(['kept-syntax-probe/Clean.md']);
  });
});
