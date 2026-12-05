import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Unquoted frontmatter wikilink', () => {
  it('matches what Obsidian reads, and reports it until it is quoted', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const target = await app.vault.create('unquoted-link-target.md', '');
        const file = await app.vault.create('unquoted-link.md', '---\nrelated: [[unquoted-link-target]]\n---\nBody\n');
        try {
          function syntaxCodes(): string[] {
            return (plugin.linkEngine?.getProblems(file.path) ?? []).flatMap((problem) => problem.syntax?.code ?? []);
          }
          await waitUntil({ predicate: () => syntaxCodes().length === 1, timeoutInMilliseconds: 8000 });
          const bare = {
            codes: syntaxCodes(),
            frontmatter: app.metadataCache.getFileCache(file)?.frontmatter ?? null,
            frontmatterLinks: app.metadataCache.getFileCache(file)?.frontmatterLinks?.map((link) => link.link) ?? []
          };
          await app.vault.modify(file, '---\nrelated: "[[unquoted-link-target]]"\n---\nBody\n');
          await waitUntil({ predicate: () => syntaxCodes().length === 0 && (app.metadataCache.getFileCache(file)?.frontmatterLinks?.length ?? 0) === 1, timeoutInMilliseconds: 8000 });
          return {
            bare,
            quotedLinks: app.metadataCache.getFileCache(file)?.frontmatterLinks?.map((link) => link.link) ?? []
          };
        } finally {
          await app.vault.delete(file);
          await app.vault.delete(target);
        }
      }
    });
    // YAML reads the bare link as a list holding a list, which Obsidian does not take as a link.
    expect(result.bare.frontmatter).toEqual({ related: [['unquoted-link-target']] });
    expect(result.bare.frontmatterLinks).toEqual([]);
    expect(result.bare.codes).toEqual(['unquoted-frontmatter-link']);
    expect(result.quotedLinks).toEqual(['unquoted-link-target']);
  });
});
