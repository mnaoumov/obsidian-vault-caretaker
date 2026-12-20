import type {
  Editor,
  MarkdownFileInfo
} from 'obsidian';

import { EditorCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/editor-command-handler';
import { GlobalCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/global-command-handler';

import type { ReadableBlockIdComponent } from '../readable-block-id-component.ts';

/**
Copies a link to the block under the cursor, writing a readable id first when the block has none.
*/
export class CopyLinkToBlockCommandHandler extends EditorCommandHandler {
  public constructor(private readonly component: ReadableBlockIdComponent) {
    super({ editorMenuItemName: 'Copy link to block with a readable id', icon: 'link', id: 'copy-link-to-block-with-readable-id', name: 'Copy link to block with a readable id' });
  }

  protected override canExecuteEditor(_editor: Editor, context: MarkdownFileInfo): boolean {
    return context.file !== null;
  }

  protected override async executeEditor(editor: Editor, context: MarkdownFileInfo): Promise<void> {
    if (context.file) {
      await this.component.copyLinkToBlock(editor, context.file);
    }
  }

  protected override shouldAddToEditorMenu(): boolean {
    return true;
  }
}

/**
Renames the id of the block under the cursor, with every link to it.
*/
export class RenameBlockIdCommandHandler extends EditorCommandHandler {
  public constructor(private readonly component: ReadableBlockIdComponent) {
    super({ editorMenuItemName: 'Rename block id', icon: 'pencil', id: 'rename-block-id', name: 'Rename block id' });
  }

  protected override canExecuteEditor(_editor: Editor, context: MarkdownFileInfo): boolean {
    return context.file !== null;
  }

  protected override async executeEditor(editor: Editor, context: MarkdownFileInfo): Promise<void> {
    if (context.file) {
      await this.component.renameBlockIdAtCursor(editor, context.file);
    }
  }

  protected override shouldAddToEditorMenu(): boolean {
    return true;
  }
}

/**
Renames a reviewed list of block ids read from a JSON file in the vault.
*/
export class RenameBlockIdsFromListCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly renameFromList: () => Promise<void>) {
    super({ icon: 'list-ordered', id: 'rename-block-ids-from-list', name: 'Rename block ids from a JSON list...' });
  }

  protected override async execute(): Promise<void> {
    await this.renameFromList();
  }
}
