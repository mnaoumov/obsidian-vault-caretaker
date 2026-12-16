import type { MarkdownView } from 'obsidian';

import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Note severity property', () => {
  it('reads a bare off as Obsidian parses it, quiets the check in that note only, and shows read-only in Properties', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const body = 'Text %% never closed\n';
        const quiet = await app.vault.create('note-severity-quiet.md', `---\nvaultCaretaker:\n  checkSeverities:\n    unclosed-comment: off\n---\n${body}`);
        const loud = await app.vault.create('note-severity-loud.md', body);
        const leaf = app.workspace.getLeaf(true);
        try {
          function codes(path: string): string[] {
            return (plugin.linkEngine?.getProblems(path) ?? []).flatMap((problem) => problem.syntax?.code ?? []);
          }
          await waitUntil({ predicate: () => codes(loud.path).length === 1, timeoutInMilliseconds: 8000 });
          await waitUntil({ predicate: () => app.metadataCache.getFileCache(quiet)?.frontmatter !== undefined, timeoutInMilliseconds: 8000 });
          await leaf.openFile(quiet, { state: { mode: 'source', source: false } });
          const view = leaf.view as MarkdownView;
          // Obsidian writes the property key lowercased into the row's data attribute.
          const selector = '.metadata-property[data-property-key="vaultcaretaker"] .metadata-property-value';
          await waitUntil({ predicate: () => view.containerEl.querySelector(selector) !== null, timeoutInMilliseconds: 8000 });
          const value = view.containerEl.querySelector<HTMLElement>(selector);
          return {
            frontmatter: app.metadataCache.getFileCache(quiet)?.frontmatter ?? null,
            loudCodes: codes(loud.path),
            propertyEditorCount: value?.querySelectorAll('input, textarea, [contenteditable="true"]').length ?? null,
            propertyType: value?.dataset['propertyType'] ?? null,
            quietCodes: codes(quiet.path)
          };
        } finally {
          leaf.detach();
          await app.vault.delete(quiet);
          await app.vault.delete(loud);
        }
      }
    });
    // Obsidian parses frontmatter as YAML 1.2, so a bare `off` stays text and the docs need no quotes.
    expect(result.frontmatter).toEqual({ vaultCaretaker: { checkSeverities: { 'unclosed-comment': 'off' } } });
    expect(result.quietCodes).toEqual([]);
    expect(result.loudCodes).toEqual(['unclosed-comment']);
    // The Properties panel has no editor for a nested mapping: it shows the value as text, so it is edited in Source mode.
    expect(result.propertyType).toBe('unknown');
    expect(result.propertyEditorCount).toBe(0);
  });
});
