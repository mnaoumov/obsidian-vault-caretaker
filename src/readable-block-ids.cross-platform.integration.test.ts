import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Readable block ids', () => {
  it('copies a link to a block with an id proposed from its words', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { clickElement, useInMemoryClipboard, waitUntil }, obsidianModule: { MarkdownView } }) {
        // Four waits stay under the 30 s cap of one evalInObsidian call.
        const timeoutInMilliseconds = 6000;
        const clipboard = useInMemoryClipboard();
        const file = await app.vault.create('readable-block-id-copy.md', 'Intro\n\nCall the bank about the loan\n\nAfter\n');
        const leaf = app.workspace.getLeaf(true);
        try {
          await waitUntil({ message: 'the note is indexed', predicate: () => (app.metadataCache.getFileCache(file)?.sections?.length ?? 0) === 3, timeoutInMilliseconds });
          await leaf.openFile(file, { active: true });
          await app.workspace.revealLeaf(leaf);
          if (!(leaf.view instanceof MarkdownView)) {
            throw new TypeError('Expected a Markdown editor.');
          }
          const { editor } = leaf.view;
          await waitUntil({ message: 'the editor holds the note', predicate: () => editor.getValue().includes('Call the bank'), timeoutInMilliseconds });
          editor.setCursor({ ch: 3, line: 2 });
          editor.focus();
          app.commands.executeCommandById('vault-caretaker:copy-link-to-block-with-readable-id');
          function findSave(): HTMLElement | null {
            return [...document.querySelectorAll<HTMLElement>('.modal-container button')].find((button) => button.textContent === 'Save') ?? null;
          }
          await waitUntil({ message: 'the id prompt opens', predicate: () => findSave() !== null, timeoutInMilliseconds });
          const proposed = document.querySelector<HTMLInputElement>('.modal-container input')?.value ?? null;
          const save = findSave();
          if (!save) {
            throw new Error('Missing Save button');
          }
          await clickElement({ element: save });
          await waitUntil({ message: 'the link is copied', predicate: () => clipboard.writtenTexts.length > 0, timeoutInMilliseconds });
          return { copied: clipboard.text, proposed, value: editor.getValue() };
        } finally {
          clipboard.restore();
          leaf.detach();
          await app.vault.delete(file);
        }
      }
    });
    expect(result).toEqual({
      copied: '[[readable-block-id-copy#^call-the-bank-about-the-loan]]',
      proposed: 'call-the-bank-about-the-loan',
      value: 'Intro\n\nCall the bank about the loan ^call-the-bank-about-the-loan\n\nAfter\n'
    });
  });

  it('renames a list of ids with every link to them, and Obsidian resolves the new links', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const timeoutInMilliseconds = 8000;
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const root = 'readable-block-id-rename';
        await app.vault.createFolder(root);
        try {
          const target = await app.vault.create(`${root}/Target.md`, 'House photo ^k3x9q2\n\nReceipt ^ab12cd\n');
          const source = await app.vault.create(`${root}/Source.md`, `[[${root}/Target#^k3x9q2|the photo]] and [receipt](<${root}/Target.md#^ab12cd>)\n`);
          await waitUntil({ message: 'the links resolve', predicate: () => app.metadataCache.resolvedLinks[source.path]?.[target.path] === 2, timeoutInMilliseconds });
          const renamed = await plugin.renameBlockIds([
            { newId: 'house-photo', oldId: 'k3x9q2', path: target.path },
            { newId: 'receipt', oldId: 'ab12cd', path: target.path }
          ]);
          await waitUntil({ message: 'the target lists its new ids', predicate: () => Object.keys(app.metadataCache.getFileCache(target)?.blocks ?? {}).sort().join(',') === 'house-photo,receipt', timeoutInMilliseconds });
          return {
            renamed,
            source: await app.vault.read(source),
            target: await app.vault.read(target)
          };
        } finally {
          const folder = app.vault.getFolderByPath(root);
          if (folder) {
            await app.vault.delete(folder, true);
          }
        }
      }
    });
    expect(result.renamed).toEqual({ linkCount: 2, noteCount: 2, renameCount: 2 });
    expect(result.target).toBe('House photo ^house-photo\n\nReceipt ^receipt\n');
    // Each link is written again in the vault's link format, as the plugin's other repairs write it; its text stays.
    expect(result.source).toMatch(/^\[\[[^\]]*Target#\^house-photo\|the photo\]\] and \[receipt\]\(<?[^)]*Target\.md#\^receipt>?\)\n$/u);
  });

  it('offers the readable rename after a random id is written the way Obsidian writes one, and not after typing', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil }, obsidianModule: { MarkdownView } }) {
        const timeoutInMilliseconds = 8000;
        const file = await app.vault.create('readable-block-id-offer.md', 'A paragraph\n\nAnother\n');
        const leaf = app.workspace.getLeaf(true);
        function countOffers(): number {
          return [...document.querySelectorAll('.notice button')].filter((button) => button.textContent === 'Rename to readable words').length;
        }
        try {
          await leaf.openFile(file, { active: true });
          if (!(leaf.view instanceof MarkdownView)) {
            throw new TypeError('Expected a Markdown editor.');
          }
          const { editor } = leaf.view;
          await waitUntil({ message: 'the editor holds the note', predicate: () => editor.getValue().startsWith('A paragraph'), timeoutInMilliseconds });
          // Obsidian writes a random id as one insertion with no user event (read in its own source code, where `Bookmark block`
          // calls the shared writer), which the plugin's listener recognizes; typed text carries `input.type`.
          editor.cm.dispatch({ changes: { from: 'A paragraph\n\nAnother'.length, insert: ' ^a1b2c3' }, userEvent: 'input.type' });
          const offersAfterTyping = countOffers();
          editor.cm.dispatch({ changes: { from: 'A paragraph'.length, insert: ' ^d4e5f6' } });
          await waitUntil({ message: 'the offer is shown', predicate: () => countOffers() === offersAfterTyping + 1, timeoutInMilliseconds });
          return { offersAfterTyping, value: editor.getValue() };
        } finally {
          document.querySelectorAll<HTMLElement>('.notice').forEach((notice) => {
            notice.remove();
          });
          leaf.detach();
          await app.vault.delete(file);
        }
      }
    });
    expect(result).toEqual({ offersAfterTyping: 0, value: 'A paragraph ^d4e5f6\n\nAnother ^a1b2c3\n' });
  });
});
