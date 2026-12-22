import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Link resolution', () => {
  it('resolves every link to the file Obsidian resolves it to', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil }, obsidianModule: { parseLinktext } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const root = 'linkpath-resolver';
        const files = [
          'note.md',
          'a/note.md',
          'a/b/note.md',
          'a/!!files/image.png',
          'ab/!!files/image.png',
          'a/b/!!files/image.png',
          'c/note.md',
          'c/d/deep.md',
          'Mixed/Case Note.md',
          'x.y.md',
          'x.y'
        ];
        const links = [
          'note',
          'Note.md',
          'a/note',
          '/note',
          './note.md',
          '../note.md',
          './../note.md',
          '../../c/d/deep.md',
          'b/note',
          '!!files/image.png',
          './!!files/image.png',
          '../!!files/image.png',
          'image.png',
          'deep',
          'case note',
          'x.y',
          'missing'
        ];
        const sources = ['source.md', 'a/source.md', 'a/b/source.md', 'c/d/source.md', 'ab/source.md'];
        const body = links.map((link) => `[link](${encodeURI(link)})`).join('\n');
        await app.vault.createFolder(root);
        try {
          for (const path of [...files, ...sources]) {
            const fullPath = `${root}/${path}`;
            const folder = fullPath.slice(0, fullPath.lastIndexOf('/'));
            if (!app.vault.getFolderByPath(folder)) {
              await app.vault.createFolder(folder);
            }
            await app.vault.create(fullPath, sources.includes(path) ? body : '');
          }
          const sourcePaths = sources.map((path) => `${root}/${path}`);
          // Every source's metadata, before its links are judged.
          await waitUntil({
            predicate: () => sourcePaths.every((path) => (app.metadataCache.getCache(path)?.links?.length ?? 0) === links.length),
            timeoutInMilliseconds: 10_000
          });
          plugin.linkEngine?.checkLinks(sourcePaths);
          const mismatches: string[] = [];
          let count = 0;
          for (const sourcePath of sourcePaths) {
            for (const row of plugin.linkEngine?.getRows(sourcePath) ?? []) {
              const { path } = parseLinktext(decodeURI(row.link));
              const expected = app.metadataCache.getFirstLinkpathDest(path, sourcePath)?.path ?? null;
              count++;
              if (row.targetPath !== expected) {
                mismatches.push(`${row.link} from ${sourcePath}: ${String(row.targetPath)}, Obsidian ${String(expected)}`);
              }
            }
          }
          return { count, mismatches };
        } finally {
          const folder = app.vault.getFolderByPath(root);
          if (folder) {
            await app.vault.delete(folder, true);
          }
        }
      }
    });
    expect(result.count).toBe(85);
    expect(result.mismatches).toEqual([]);
  });
});
