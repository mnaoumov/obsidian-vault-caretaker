import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';
import type { ProblemsView } from './problems-view.ts';

describe('Problems view in a collapsed sidebar', () => {
  it('follows no change while collapsed, shows it once expanded, and classifies missing targets after a quiet time', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const leaf = app.workspace.getRightLeaf(false);
        if (!leaf) {
          throw new Error('No sidebar leaf');
        }
        await leaf.setViewState({ type: 'vault-caretaker-problems' });
        await app.workspace.revealLeaf(leaf);
        const { contentEl } = leaf.view as ProblemsView;
        await waitUntil({ predicate: () => contentEl.isShown(), timeoutInMilliseconds: 4000 });
        app.workspace.rightSplit.collapse();
        await waitUntil({ predicate: () => !contentEl.isShown(), timeoutInMilliseconds: 4000 });
        const list = contentEl.querySelector<HTMLElement>('.vault-caretaker-list-header');
        if (!list) {
          throw new Error('Missing problem list');
        }
        // Each render empties the list's header once.
        const originalEmpty = list.empty.bind(list);
        let renderCount = 0;
        list.empty = (): void => {
          renderCount++;
          originalEmpty();
        };
        const source = await app.vault.create('problems-visibility.md', '[[Nowhere to be found]]\n');
        try {
          await waitUntil({ predicate: () => plugin.linkEngine?.getProblems(source.path).length === 1, timeoutInMilliseconds: 4000 });
          // Longer than the view's quiet time, so a render that should not happen has had its chance.
          await sleep(3000);
          const collapsed = { hasRow: contentEl.textContent.includes(source.path), renderCount };
          app.workspace.rightSplit.expand();
          await waitUntil({ predicate: () => contentEl.textContent.includes(source.path), timeoutInMilliseconds: 4000 });
          await waitUntil({ predicate: () => contentEl.querySelector('.vault-caretaker-missing-target') !== null, timeoutInMilliseconds: 4000 });
          return { collapsed, isHidden: contentEl.ownerDocument.hidden };
        } finally {
          await app.fileManager.trashFile(source);
          leaf.detach();
        }
      }
    });
    expect(result).toEqual({ collapsed: { hasRow: false, renderCount: 0 }, isHidden: false });
  });
});
