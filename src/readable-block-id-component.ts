import type {
  StateField,
  Transaction
} from '@codemirror/state';
import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App,
  CachedMetadata,
  Editor,
  MarkdownFileInfo,
  SectionCache,
  TFile
} from 'obsidian';

import { EditorView } from '@codemirror/view';
import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { prompt } from '@mnaoumov/obsidian-lib/modals/prompt';
import { readSafe } from '@mnaoumov/obsidian-lib/vault';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { editorInfoField } from 'obsidian';

import type { RepairFileEdit } from './auto-repair-component.ts';
import type { BlockIdNoteTransform } from './block-id-renamer.ts';
import type { BlockIdRename } from './readable-block-id.ts';

import {
  readBlockId,
  readBlockIds
} from './auto-repair.ts';
import { planBlockIdRenames } from './block-id-renamer.ts';
import {
  createRandomBlockId,
  planSiblingRename,
  proposeBlockId,
  proposeBlockIdWords,
  toBlockIdWords
} from './readable-block-id.ts';

/**
How many renames a notice names before it counts the rest.
*/
const NOTICE_RENAME_LIMIT = 3;

/**
What Obsidian's `Copy link to block` inserts: a space and the id at the end of a line, or the id on a line of its own
after a block such as a table or a quote.
*/
const RANDOM_BLOCK_ID_INSERTION_PATTERN = /^(?:[\t ]|\n\n)\^(?<id>[\da-z]{6})\n?$/u;

/**
Collaborators the component writes through: the repair journal's compare-and-swap edits, and the plugin's notices.
*/
export interface ReadableBlockIdComponentConstructorParams {
  readonly app: App;
  readonly applyEdits: (edits: readonly RepairFileEdit[]) => Promise<void>;
  readonly isOfferEnabled: () => boolean;
  readonly notify: (message: string, undo: () => Promise<void>) => void;
  readonly pluginNoticeComponent: PluginNoticeComponent;
  readonly undoEdits: (edits: readonly RepairFileEdit[]) => Promise<void>;
  readonly writeClipboard?: (text: string) => Promise<void>;
}

/**
What a list of renames changed.
*/
export interface RenameBlockIdsResult {
  readonly linkCount: number;
  readonly noteCount: number;
  readonly renameCount: number;
}

interface BlockIdChange {
  readonly deleted: number;
  readonly inserted: string;
}

interface BlockIdInsertion {
  readonly line: number;
  readonly text: string;
}

interface ReadableBlockIdComponentAskForIdParams {
  readonly defaultValue: string;
  readonly isEmptyAllowed: boolean;
  readonly otherIds: readonly string[];
  readonly title: string;
}

/**
Readable block ids: copying a link to a block with an id made of words, renaming an id with every link to it, renaming a
reviewed list, and offering the rename when Obsidian writes a random id.
*/
export class ReadableBlockIdComponent extends ComponentEx {
  public readonly extension = EditorView.updateListener.of((update) => {
    if (!update.docChanged) {
      return;
    }
    const path = update.state.field(castTo<StateField<MarkdownFileInfo>>(editorInfoField), false)?.file?.path;
    if (!path) {
      return;
    }
    for (const transaction of update.transactions) {
      const id = findInsertedRandomBlockId(transaction);
      if (id !== null) {
        this.onRandomBlockId(path, id);
      }
    }
  });

  private readonly ownIds = new Set<string>();
  private readonly params: ReadableBlockIdComponentConstructorParams;

  public constructor(params: ReadableBlockIdComponentConstructorParams) {
    super();
    this.params = params;
  }

  /**
  Copies a link to the block under the cursor. A block that already has an id is linked as it is; otherwise the id is
  proposed from the block's words, numbered against the note's other ids, edited by the user and written first.
  */
  public async copyLinkToBlock(editor: Editor, file: TFile): Promise<void> {
    const { app } = this.params;
    const lineIndex = editor.getCursor().line;
    const cache = app.metadataCache.getFileCache(file);
    const existingId = readBlockId(editor.getLine(lineIndex)) ?? findCachedBlockId(cache, lineIndex);
    if (existingId) {
      await this.copyLink(file, `#^${existingId}`);
      return;
    }
    const section = cache?.sections?.find((candidate) => candidate.position.start.line <= lineIndex && lineIndex <= candidate.position.end.line);
    if (!cache || !section || section.type === 'yaml' || !editor.getLine(lineIndex).trim()) {
      this.params.pluginNoticeComponent.showNotice('Put the cursor on a block to link it.');
      return;
    }
    if (section.type === 'heading') {
      const heading = cache.headings?.find((candidate) => candidate.position.start.line === section.position.start.line);
      if (heading) {
        await this.copyLink(file, `#${heading.heading}`);
        return;
      }
    }
    const content = editor.getValue();
    const otherIds = readBlockIds(content);
    const newId = await this.askForId({
      defaultValue: proposeBlockId(proposeBlockIdWords(editor.getLine(lineIndex)), otherIds),
      isEmptyAllowed: true,
      otherIds,
      title: 'Block id for the link'
    });
    if (newId === null) {
      return;
    }
    const id = newId || createRandomBlockId();
    const insertion = getInsertion(editor, cache, section, lineIndex, id);
    const sibling = planSiblingRename(id, otherIds);
    if (sibling === null) {
      this.ownIds.add(id);
      const line = editor.getLine(insertion.line);
      editor.replaceRange(insertion.text, { ch: line.length, line: insertion.line });
      await this.copyLink(file, `#^${id}`);
      return;
    }
    const expectedLine = editor.getLine(insertion.line);
    function transform(text: string): string {
      const lines = text.split('\n');
      const line = lines[insertion.line];
      if (line === undefined || readBlockId(line) !== readBlockId(expectedLine)) {
        throw new Error(`Cannot write ^${id}: ${file.path} changed while the id was chosen.`);
      }
      lines[insertion.line] = line + insertion.text;
      return lines.join('\n');
    }
    await this.renameAndNotify(
      [{ newId: id.replace(/-2$/u, '-1'), oldId: sibling, path: file.path }],
      new Map<string, BlockIdNoteTransform>([[file.path, transform]]),
      `Wrote ^${id}`
    );
    await this.copyLink(file, `#^${id}`);
  }

  /**
  Renames the id of the block under the cursor, with every link to it.
  */
  public async renameBlockIdAtCursor(editor: Editor, file: TFile): Promise<void> {
    const lineIndex = editor.getCursor().line;
    const id = readBlockId(editor.getLine(lineIndex)) ?? findCachedBlockId(this.params.app.metadataCache.getFileCache(file), lineIndex);
    if (!id) {
      this.params.pluginNoticeComponent.showNotice('The block under the cursor has no id to rename.');
      return;
    }
    await this.renameBlockIdInteractively(file, id);
  }

  /**
  Asks for the new id of one block, proposed from the block's words, then renames it with every link to it. Returns the
  new id, or nothing when the user cancelled.
  */
  public async renameBlockIdInteractively(file: TFile, oldId: string): Promise<null | string> {
    const content = await readSafe(this.params.app, file);
    if (content === null) {
      return null;
    }
    const otherIds = readBlockIds(content).filter((id) => id.toLowerCase() !== oldId.toLowerCase());
    const words = proposeBlockIdWords(findBlockWordsLine(content, oldId));
    const newId = await this.askForId({
      defaultValue: proposeBlockId(words, otherIds) || oldId,
      isEmptyAllowed: false,
      otherIds,
      title: `Rename ^${oldId}`
    });
    if (newId === null || newId === oldId) {
      return null;
    }
    const renames: BlockIdRename[] = [{ newId, oldId, path: file.path }];
    const sibling = planSiblingRename(newId, otherIds);
    if (sibling !== null) {
      renames.push({ newId: newId.replace(/-2$/u, '-1'), oldId: sibling, path: file.path });
    }
    await this.renameAndNotify(renames);
    return newId;
  }

  /**
  Renames a reviewed list of block ids, each with every link to it, as one step with one Undo. The whole list is refused
  when any entry is at fault ({@link planBlockIdRenames}).
  */
  public async renameBlockIds(renames: readonly BlockIdRename[]): Promise<RenameBlockIdsResult> {
    return this.renameAndNotify(renames);
  }

  private async askForId(params: ReadableBlockIdComponentAskForIdParams): Promise<null | string> {
    const taken = new Set(params.otherIds.map((id) => id.toLowerCase()));
    const value = await prompt({
      app: this.params.app,
      defaultValue: params.defaultValue,
      okButtonText: 'Save',
      placeholder: params.isEmptyAllowed ? 'Words that say what the block is; empty for a random id' : 'Words that say what the block is',
      title: params.title,
      valueValidator: (text) => {
        const id = toBlockIdWords(text);
        if (!id) {
          return params.isEmptyAllowed && !text.trim() ? null : 'Write words in Latin or Cyrillic letters, or digits.';
        }
        return taken.has(id) ? `^${id} is already the id of another block in this note.` : null;
      }
    });
    return value === null ? null : toBlockIdWords(value);
  }

  private async copyLink(file: TFile, subpath: string): Promise<void> {
    const link = this.params.app.fileManager.generateMarkdownLink(file, '', subpath);
    const write = this.params.writeClipboard ?? ((text: string): Promise<void> => activeWindow.navigator.clipboard.writeText(text));
    await write(link);
    this.params.pluginNoticeComponent.showNotice(`Copied the link to ${subpath}.`);
  }

  private onRandomBlockId(path: string, id: string): void {
    if (this.ownIds.delete(id) || !this.params.isOfferEnabled()) {
      return;
    }
    const fragment = createFragment();
    fragment.append(`Obsidian wrote the random block id ^${id}. `);
    const button = fragment.createEl('button', { text: 'Rename to readable words' });
    const notice = this.params.pluginNoticeComponent.showNotice(fragment, { shouldHideOnClick: false });
    button.addEventListener('click', () => {
      notice.hide();
      invokeAsyncSafely(async () => {
        const file = this.params.app.vault.getFileByPath(path);
        if (!file) {
          return;
        }
        const newId = await this.renameBlockIdInteractively(file, id);
        if (newId !== null) {
          await this.copyLink(file, `#^${newId}`);
        }
      });
    });
  }

  private async renameAndNotify(
    renames: readonly BlockIdRename[],
    transforms: ReadonlyMap<string, BlockIdNoteTransform> = new Map(),
    prefix = ''
  ): Promise<RenameBlockIdsResult> {
    const plan = await planBlockIdRenames(this.params.app, renames, transforms);
    await this.params.applyEdits(plan.edits);
    const renamed = renames.map((rename) => `^${rename.oldId} → ^${rename.newId}`);
    const shown = renamed.length > NOTICE_RENAME_LIMIT
      ? [...renamed.slice(0, NOTICE_RENAME_LIMIT), `and ${String(renamed.length - NOTICE_RENAME_LIMIT)} more`]
      : renamed;
    const message = [prefix, shown.length > 0 ? `Renamed ${shown.join(', ')}` : '', `updated ${String(plan.linkCount)} link(s).`]
      .filter(Boolean)
      .join('; ');
    this.params.notify(message, () => this.params.undoEdits(plan.edits));
    return { linkCount: plan.linkCount, noteCount: plan.edits.length, renameCount: renames.length };
  }
}

/**
The line whose words name the block with the id: the line holding it, or, for an id on a line of its own after a block,
the first line of that block.
*/
export function findBlockWordsLine(content: string, id: string): string {
  const lines = content.split('\n');
  let index = lines.findIndex((line) => readBlockId(line)?.toLowerCase() === id.toLowerCase());
  if (index < 0) {
    return '';
  }
  // Every index read below is within the lines.
  const line = ensureNonNullable(lines[index]);
  if (line.replace(/\^[\dA-Za-z-]*\s*$/u, '').trim()) {
    return line;
  }
  index--;
  while (index >= 0 && !ensureNonNullable(lines[index]).trim()) {
    index--;
  }
  while (index > 0 && ensureNonNullable(lines[index - 1]).trim()) {
    index--;
  }
  return index >= 0 ? ensureNonNullable(lines[index]) : '';
}

/**
The random id a transaction wrote the way Obsidian's `Copy link to block` writes one, or nothing. The user's own typing,
pasting, deleting, undoing and redoing are never taken for it.
*/
export function findInsertedRandomBlockId(transaction: Transaction): null | string {
  if (['input.type', 'input.paste', 'input.drop', 'delete', 'undo', 'redo'].some((userEvent) => transaction.isUserEvent(userEvent))) {
    return null;
  }
  const changes: BlockIdChange[] = [];
  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, text) => {
    changes.push({ deleted: toA - fromA, inserted: text.toString() });
  });
  const [change] = changes;
  if (changes.length !== 1 || ensureNonNullable(change).deleted !== 0) {
    return null;
  }
  const match = RANDOM_BLOCK_ID_INSERTION_PATTERN.exec(ensureNonNullable(change).inserted);
  // The pattern always captures its `id` group.
  return match === null ? null : ensureNonNullable(ensureNonNullable(match.groups)['id']);
}

function findCachedBlockId(cache: CachedMetadata | null, lineIndex: number): null | string {
  const block = Object.values(cache?.blocks ?? {}).find((candidate) => candidate.position.start.line <= lineIndex && lineIndex <= candidate.position.end.line);
  return block?.id ?? null;
}

/**
Where the id goes: at the end of a paragraph or of the list item under the cursor, as Obsidian writes it, or on a line
of its own after any other block, with a blank line before it and after it.
*/
function getInsertion(editor: Editor, cache: CachedMetadata, section: SectionCache, lineIndex: number, id: string): BlockIdInsertion {
  const endLine = section.position.end.line;
  if (section.type === 'paragraph') {
    return { line: endLine, text: ` ^${id}` };
  }
  if (section.type === 'list') {
    const listItems = cache.listItems ?? [];
    const items = listItems.filter((item) => item.position.start.line <= lineIndex).sort((left, right) => right.position.start.line - left.position.start.line);
    const item = items[0];
    if (item) {
      const nextStart = Math.min(...listItems.map((candidate) => candidate.position.start.line).filter((line) => line > item.position.start.line));
      const itemEnd = Math.min(item.position.end.line, nextStart - 1);
      return { line: Math.max(item.position.start.line, itemEnd), text: ` ^${id}` };
    }
  }
  const next = endLine + 1 < editor.lineCount() ? editor.getLine(endLine + 1) : '';
  return { line: endLine, text: `\n\n^${id}${next.trim() ? '\n' : ''}` };
}
