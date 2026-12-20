import type {
  Editor,
  MarkdownFileInfo,
  TFile
} from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ReadableBlockIdComponent } from './readable-block-id-component.ts';

import {
  CopyLinkToBlockCommandHandler,
  RenameBlockIdCommandHandler,
  RenameBlockIdsFromListCommandHandler
} from './command-handlers/block-id-command-handlers.ts';

describe('Block id commands', () => {
  /**
   The handlers' hooks are protected; the library calls them from its command and menu events.
   */
  type ProtectedMembers = Readonly<Record<string, (...$arguments: readonly unknown[]) => unknown>>;

  it('run on the note in the editor, appear in the editor menu, and do nothing without a note', async () => {
    const copyLinkToBlock = vi.fn(noopAsync);
    const renameBlockIdAtCursor = vi.fn(noopAsync);
    const component = castTo<ReadableBlockIdComponent>({ copyLinkToBlock, renameBlockIdAtCursor });
    const editor = castTo<Editor>({});
    const file = castTo<TFile>({ path: 'Note.md' });
    for (const handler of [new CopyLinkToBlockCommandHandler(component), new RenameBlockIdCommandHandler(component)]) {
      const members = castTo<ProtectedMembers>(handler);
      expect(members['canExecuteEditor']?.(editor, castTo<MarkdownFileInfo>({ file }))).toBe(true);
      expect(members['canExecuteEditor']?.(editor, castTo<MarkdownFileInfo>({ file: null }))).toBe(false);
      expect(members['shouldAddToEditorMenu']?.()).toBe(true);
      await members['executeEditor']?.(editor, castTo<MarkdownFileInfo>({ file }));
      await members['executeEditor']?.(editor, castTo<MarkdownFileInfo>({ file: null }));
    }
    expect(copyLinkToBlock.mock.calls).toEqual([[editor, file]]);
    expect(renameBlockIdAtCursor.mock.calls).toEqual([[editor, file]]);
  });

  it('rename the ids of a list', async () => {
    const renameFromList = vi.fn(noopAsync);
    await castTo<ProtectedMembers>(new RenameBlockIdsFromListCommandHandler(renameFromList))['execute']?.();
    expect(renameFromList).toHaveBeenCalledOnce();
  });
});
