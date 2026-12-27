// Cspell:words lyst tablytsia tsin Лист Таблиця
import type { StateField } from '@codemirror/state';
import type {
  PluginNoticeComponent,
  PluginNoticeComponentShowNoticeOptions
} from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App as AppOriginal,
  CachedMetadata,
  Editor,
  EditorPosition,
  MarkdownFileInfo,
  TFile
} from 'obsidian';

import {
  EditorState,
  Transaction
} from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { PluginNoticeMode } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import { prompt } from '@mnaoumov/obsidian-lib/modals/prompt';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { editorInfoField } from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { RepairFileEdit } from './auto-repair-component.ts';

import {
  findBlockWordsLine,
  findInsertedRandomBlockId,
  ReadableBlockIdComponent
} from './readable-block-id-component.ts';

vi.mock('@mnaoumov/obsidian-lib/modals/prompt', () => ({ prompt: vi.fn() }));

interface FakeEditor {
  readonly editor: Editor;
  readonly lines: string[];
}

interface Fixture {
  readonly app: AppOriginal;
  readonly applyEdits: ReturnType<typeof vi.fn<(edits: readonly RepairFileEdit[]) => Promise<void>>>;
  readonly component: ReadableBlockIdComponent;
  readonly file: TFile;
  readonly isOfferEnabled: ReturnType<typeof vi.fn<() => boolean>>;
  readonly notify: ReturnType<typeof vi.fn>;
  readonly showNotice: ReturnType<typeof vi.fn>;
  readonly undoEdits: ReturnType<typeof vi.fn>;
  readonly writeClipboard: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
}

interface FixtureOptions {
  readonly hasClipboardWriter?: boolean;
}

function createEditor(content: string, cursorLine: number): FakeEditor {
  const lines = content.split('\n');
  const editor = castTo<Editor>({
    getCursor: (): EditorPosition => ({ ch: 0, line: cursorLine }),
    getLine: (line: number): string => lines[line] ?? '',
    getValue: (): string => lines.join('\n'),
    lineCount: (): number => lines.length,
    replaceRange: (text: string, position: EditorPosition): void => {
      const line = lines[position.line] ?? '';
      const replaced = `${line.slice(0, position.ch)}${text}${line.slice(position.ch)}`;
      lines.splice(position.line, 1, ...replaced.split('\n'));
    }
  });
  return { editor, lines };
}

async function createFixture(content: string, cache: CachedMetadata | null, options: FixtureOptions = {}): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  const file = await app.vault.create('Note.md', content);
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation(() => cache);
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(path.endsWith('.md') ? path : `${path}.md`));
  vi.spyOn(app.metadataCache, 'computeMetadataAsync').mockImplementation(() => Promise.resolve({}));
  app.metadataCache.resolvedLinks = {};
  app.fileManager.generateMarkdownLink = (target, _sourcePath, subpath = ''): string => `[[${target.basename}${subpath}]]`;
  const applyEdits = vi.fn<(edits: readonly RepairFileEdit[]) => Promise<void>>().mockResolvedValue();
  const notify = vi.fn();
  const showNotice = vi.fn().mockReturnValue({ hide: vi.fn() });
  const writeClipboard = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
  const isOfferEnabled = vi.fn<() => boolean>().mockReturnValue(true);
  const undoEdits = vi.fn();
  const component = new ReadableBlockIdComponent({
    app,
    applyEdits,
    isOfferEnabled,
    notify,
    pluginNoticeComponent: castTo<PluginNoticeComponent>({ showNotice }),
    undoEdits,
    ...(options.hasClipboardWriter !== false && { writeClipboard })
  });
  return { app, applyEdits, component, file, isOfferEnabled, notify, showNotice, undoEdits, writeClipboard };
}

function listItem(start: number, end: number): NonNullable<CachedMetadata['listItems']>[number] {
  return { parent: -1, position: { end: { col: 0, line: end, offset: 0 }, start: { col: 0, line: start, offset: 0 } } };
}

function section(type: string, startLine: number, endLine = startLine): NonNullable<CachedMetadata['sections']>[number] {
  return { position: { end: { col: 0, line: endLine, offset: 0 }, start: { col: 0, line: startLine, offset: 0 } }, type };
}

beforeEach(() => {
  vi.mocked(prompt).mockReset();
});

describe('Copy link to block with a readable id', () => {
  it('proposes words from the block, writes the id at the end of the paragraph and copies the link', async () => {
    const content = 'Intro\n\nCall the bank about\nthe loan\n\nAfter';
    const { component, file, writeClipboard } = await createFixture(content, { sections: [section('paragraph', 0), section('paragraph', 2, 3), section('paragraph', 5)] });
    const { editor, lines } = createEditor(content, 2);
    vi.mocked(prompt).mockImplementation((params) => Promise.resolve(params.defaultValue ?? null));
    await component.copyLinkToBlock(editor, file);
    expect(vi.mocked(prompt).mock.calls[0]?.[0].defaultValue).toBe('call-the-bank-about');
    expect(lines).toEqual(['Intro', '', 'Call the bank about', 'the loan ^call-the-bank-about', '', 'After']);
    expect(writeClipboard).toHaveBeenCalledWith('[[Note#^call-the-bank-about]]');
  });

  it('writes the id on a line of its own after a table, and transliterates edited words', async () => {
    const content = '| A |\n| - |\nNext';
    const { component, file } = await createFixture(content, { sections: [section('table', 0, 1), section('paragraph', 2)] });
    const { editor, lines } = createEditor(content, 0);
    vi.mocked(prompt).mockResolvedValue('Таблиця цін');
    await component.copyLinkToBlock(editor, file);
    expect(lines).toEqual(['| A |', '| - |', '', '^tablytsia-tsin', '', 'Next']);
  });

  it('writes the id at the end of the list item under the cursor', async () => {
    const content = '- First\n- Second\n  more\n- Third';
    const { component, file } = await createFixture(content, { listItems: [listItem(0, 0), listItem(1, 2), listItem(3, 3)], sections: [section('list', 0, 3)] });
    const { editor, lines } = createEditor(content, 1);
    vi.mocked(prompt).mockImplementation((params) => Promise.resolve(params.defaultValue ?? null));
    await component.copyLinkToBlock(editor, file);
    expect(lines).toEqual(['- First', '- Second', '  more ^second', '- Third']);
  });

  it('copies the link as it is when the block already has an id, and asks nothing', async () => {
    const content = 'A block ^court-reply';
    const { component, file, writeClipboard } = await createFixture(content, { sections: [section('paragraph', 0)] });
    await component.copyLinkToBlock(createEditor(content, 0).editor, file);
    expect(prompt).not.toHaveBeenCalled();
    expect(writeClipboard).toHaveBeenCalledWith('[[Note#^court-reply]]');
  });

  it('writes a random id when the words are left empty, and nothing when the prompt is cancelled', async () => {
    const content = '![](h7r2k9m4x1q6.pdf)';
    const { component, file } = await createFixture(content, { sections: [section('paragraph', 0)] });
    const first = createEditor(content, 0);
    vi.mocked(prompt).mockResolvedValueOnce('');
    await component.copyLinkToBlock(first.editor, file);
    expect(first.lines[0]).toMatch(/^!\[\]\(h7r2k9m4x1q6\.pdf\) \^[\da-z]{6}$/u);
    const second = createEditor(content, 0);
    vi.mocked(prompt).mockResolvedValueOnce(null);
    await component.copyLinkToBlock(second.editor, file);
    expect(second.lines[0]).toBe(content);
  });

  it('numbers the new id 2 and renames the unnumbered block to 1, in one step', async () => {
    const content = 'Photo of the house ^photo\n\nPhoto';
    const { applyEdits, component, file, notify } = await createFixture(content, { sections: [section('paragraph', 0), section('paragraph', 2)] });
    vi.mocked(prompt).mockImplementation((params) => Promise.resolve(params.defaultValue ?? null));
    await component.copyLinkToBlock(createEditor(content, 2).editor, file);
    expect(vi.mocked(prompt).mock.calls[0]?.[0].defaultValue).toBe('photo-2');
    expect(applyEdits).toHaveBeenCalledWith([{ after: 'Photo of the house ^photo-1\n\nPhoto ^photo-2', before: content, path: 'Note.md' }]);
    expect(notify.mock.calls[0]?.[0]).toBe('Wrote ^photo-2; Renamed ^photo → ^photo-1; updated 0 link(s).');
  });

  it('refuses a cursor on a blank line', async () => {
    const content = 'A\n\nB';
    const { component, file, showNotice } = await createFixture(content, { sections: [section('paragraph', 0), section('paragraph', 2)] });
    await component.copyLinkToBlock(createEditor(content, 1).editor, file);
    expect(showNotice).toHaveBeenCalledWith('Put the cursor on a block to link it.');
  });
});

describe('Rename block id', () => {
  it('proposes words from the block and refuses an id another block has', async () => {
    const content = '![Лист від 2026-10-02](a.pdf) ^k3x9q2\nOther ^lyst-vid-2026-10-02-x';
    const { applyEdits, component, file, notify } = await createFixture(content, {});
    vi.mocked(prompt).mockImplementation(async (params) => {
      expect(await params.valueValidator?.('lyst-vid-2026-10-02-x')).toBe('^lyst-vid-2026-10-02-x is already the id of another block in this note.');
      expect(await params.valueValidator?.('!!')).toBe('Write words in Latin or Cyrillic letters, or digits.');
      return params.defaultValue ?? null;
    });
    await component.renameBlockIdAtCursor(createEditor(content, 0).editor, file);
    expect(vi.mocked(prompt).mock.calls[0]?.[0].defaultValue).toBe('lyst-vid-2026-10-02');
    expect(applyEdits.mock.calls[0]?.[0]).toEqual([{ after: '![Лист від 2026-10-02](a.pdf) ^lyst-vid-2026-10-02\nOther ^lyst-vid-2026-10-02-x', before: content, path: 'Note.md' }]);
    expect(notify.mock.calls[0]?.[0]).toBe('Renamed ^k3x9q2 → ^lyst-vid-2026-10-02; updated 0 link(s).');
  });

  it('says so when the block under the cursor has no id', async () => {
    const { component, file, showNotice } = await createFixture('Plain', {});
    await component.renameBlockIdAtCursor(createEditor('Plain', 0).editor, file);
    expect(showNotice).toHaveBeenCalledWith('The block under the cursor has no id to rename.');
  });
});

describe('findInsertedRandomBlockId', () => {
  const state = EditorState.create({ doc: 'Paragraph\n\n| A |\n| - |' });

  it('sees the id Obsidian\'s Copy link to block writes', () => {
    expect(findInsertedRandomBlockId(state.update({ changes: { from: 'Paragraph'.length, insert: ' ^k3x9q2' } }))).toBe('k3x9q2');
    expect(findInsertedRandomBlockId(state.update({ changes: { from: state.doc.length, insert: '\n\n^ab12cd' } }))).toBe('ab12cd');
  });

  it('ignores the user\'s own typing and pasting, and other text', () => {
    expect(findInsertedRandomBlockId(state.update({ annotations: Transaction.userEvent.of('input.paste'), changes: { from: 0, insert: ' ^k3x9q2' } }))).toBeNull();
    expect(findInsertedRandomBlockId(state.update({ changes: { from: 0, insert: ' ^court-reply' } }))).toBeNull();
    expect(findInsertedRandomBlockId(state.update({ changes: { from: 0, insert: ' ^k3x9q2', to: 1 } }))).toBeNull();
  });
});

describe('findBlockWordsLine', () => {
  it('reads the line holding the id, or the first line of the block an id line follows', () => {
    expect(findBlockWordsLine('Text ^abc', 'ABC')).toBe('Text ^abc');
    expect(findBlockWordsLine('Intro\n\n> Quote one\n> two\n\n^abc', 'abc')).toBe('> Quote one');
    expect(findBlockWordsLine('Text', 'abc')).toBe('');
  });
});

describe('Copy link to block with a readable id, other blocks', () => {
  it('links a heading by its text, and gives a heading the cache does not list an id of its own line', async () => {
    const content = '# Plan\n\nText';
    const listed = await createFixture(content, { headings: [{ heading: 'Plan', level: 1, position: section('heading', 0).position }], sections: [section('heading', 0)] });
    await listed.component.copyLinkToBlock(createEditor(content, 0).editor, listed.file);
    expect(prompt).not.toHaveBeenCalled();
    expect(listed.writeClipboard).toHaveBeenCalledWith('[[Note#Plan]]');
    vi.mocked(prompt).mockResolvedValue('plan');
    const unlisted = await createFixture(content, { sections: [section('heading', 0)] });
    const { editor, lines } = createEditor(content, 0);
    await unlisted.component.copyLinkToBlock(editor, unlisted.file);
    expect(lines).toEqual(['# Plan', '', '^plan', '', 'Text']);
  });

  it('refuses a note the metadata cache has not read yet', async () => {
    const { component, file, showNotice } = await createFixture('Text', null);
    await component.copyLinkToBlock(createEditor('Text', 0).editor, file);
    expect(showNotice).toHaveBeenCalledWith('Put the cursor on a block to link it.');
  });

  it('copies the link of a block whose id the cache lists on a later line', async () => {
    const content = '| A |\n| - |\n\n^prices';
    const { component, file, writeClipboard } = await createFixture(content, {
      blocks: { prices: { id: 'prices', position: section('table', 0, 1).position } },
      sections: [section('table', 0, 1)]
    });
    await component.copyLinkToBlock(createEditor(content, 0).editor, file);
    expect(writeClipboard).toHaveBeenCalledWith('[[Note#^prices]]');
  });

  it('allows empty words for a random id, and refuses words with no letters or digits', async () => {
    const { component, file } = await createFixture('Text', { sections: [section('paragraph', 0)] });
    vi.mocked(prompt).mockImplementation(async (params) => {
      expect(await params.valueValidator?.('  ')).toBeNull();
      expect(await params.valueValidator?.('!!')).toBe('Write words in Latin or Cyrillic letters, or digits.');
      expect(await params.valueValidator?.('Fresh words')).toBeNull();
      return null;
    });
    await component.copyLinkToBlock(createEditor('Text', 0).editor, file);
    expect(prompt).toHaveBeenCalledOnce();
  });

  it('writes the id on a line of its own after a list the cache lists no items of, and after a quote followed by a blank line', async () => {
    const list = await createFixture('- A', { sections: [section('list', 0)] });
    vi.mocked(prompt).mockResolvedValue('items');
    const listEditor = createEditor('- A', 0);
    await list.component.copyLinkToBlock(listEditor.editor, list.file);
    expect(listEditor.lines).toEqual(['- A', '', '^items']);
    const quote = await createFixture('> Q\n\nNext', { sections: [section('blockquote', 0), section('paragraph', 2)] });
    const quoteEditor = createEditor('> Q\n\nNext', 0);
    await quote.component.copyLinkToBlock(quoteEditor.editor, quote.file);
    expect(quoteEditor.lines).toEqual(['> Q', '', '^items', '', 'Next']);
  });

  it('refuses to number the new id when the note changed on disk while the words were chosen', async () => {
    const editorContent = 'Photo of the house ^photo\n\nPhoto';
    vi.mocked(prompt).mockImplementation((params) => Promise.resolve(params.defaultValue ?? null));
    for (const diskContent of ['Photo of the house ^photo\n\nChanged ^other', 'Photo of the house ^photo']) {
      const { component, file } = await createFixture(diskContent, { sections: [section('paragraph', 0), section('paragraph', 2)] });
      await expect(component.copyLinkToBlock(createEditor(editorContent, 2).editor, file)).rejects.toThrow('Cannot write ^photo-2: Note.md changed while the id was chosen.');
    }
  });

  it('writes to the system clipboard when no writer is given', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
    Object.defineProperty(activeWindow.navigator, 'clipboard', { configurable: true, value: castTo<Clipboard>({ writeText }) });
    const { component, file } = await createFixture('Text ^id', { sections: [section('paragraph', 0)] }, { hasClipboardWriter: false });
    await component.copyLinkToBlock(createEditor('Text ^id', 0).editor, file);
    expect(writeText).toHaveBeenCalledWith('[[Note#^id]]');
  });
});

describe('Rename block id, other cases', () => {
  it('does nothing for a note that left the vault, a cancelled prompt or the same id', async () => {
    const { app, applyEdits, component, file } = await createFixture('^abc', {});
    const gone = await app.vault.create('Gone.md', 'Text ^abc');
    await app.vault.delete(gone);
    expect(await component.renameBlockIdInteractively(gone, 'abc')).toBeNull();
    vi.mocked(prompt).mockResolvedValueOnce(null);
    expect(await component.renameBlockIdInteractively(file, 'abc')).toBeNull();
    vi.mocked(prompt).mockImplementationOnce((params) => Promise.resolve(params.defaultValue ?? null));
    expect(await component.renameBlockIdInteractively(file, 'abc')).toBeNull();
    expect(vi.mocked(prompt).mock.calls[1]?.[0].defaultValue).toBe('abc');
    expect(applyEdits).not.toHaveBeenCalled();
  });

  it('numbers the new id 2 and renames the unnumbered block to 1', async () => {
    const content = 'A ^k3x9q2\nB ^photo';
    const { applyEdits, component, file } = await createFixture(content, {});
    vi.mocked(prompt).mockResolvedValue('photo-2');
    expect(await component.renameBlockIdInteractively(file, 'k3x9q2')).toBe('photo-2');
    expect(applyEdits.mock.calls[0]?.[0]).toEqual([{ after: 'A ^photo-2\nB ^photo-1', before: content, path: 'Note.md' }]);
  });

  it('renames a list, naming the first three renames in the notice', async () => {
    const content = 'A ^a\nB ^b\nC ^c\nD ^d';
    const { component, notify, undoEdits } = await createFixture(content, {});
    const result = await component.renameBlockIds(['a', 'b', 'c', 'd'].map((id) => ({ newId: `${id}-new`, oldId: id, path: 'Note.md' })));
    expect(result).toEqual({ linkCount: 0, noteCount: 1, renameCount: 4 });
    expect(notify.mock.calls[0]?.[0]).toBe('Renamed ^a → ^a-new, ^b → ^b-new, ^c → ^c-new, and 1 more; updated 0 link(s).');
    await castTo<() => Promise<void>>(notify.mock.calls[0]?.[1])();
    expect(undoEdits).toHaveBeenCalledOnce();
    await component.renameBlockIds([]);
    expect(notify.mock.calls[1]?.[0]).toBe('updated 0 link(s).');
  });
});

describe('The offer after Obsidian writes a random id', () => {
  function createView(fixture: Fixture, content: string, hasFile = true): EditorView {
    const fields = hasFile ? [castTo<StateField<MarkdownFileInfo>>(editorInfoField).init(() => castTo({ file: fixture.file }))] : [];
    return new EditorView({ parent: document.body, state: EditorState.create({ doc: content, extensions: [fixture.component.extension, ...fields] }) });
  }

  function clickRename(fixture: Fixture): void {
    const options = castTo<PluginNoticeComponentShowNoticeOptions>(fixture.showNotice.mock.calls.at(-1)?.[1]);
    const button = ensureNonNullable(options.buttons?.[0]);
    invokeAsyncSafely(async () => {
      await button.onClick();
    });
  }

  it('offers the rename, renames the id and copies the link', async () => {
    const fixture = await createFixture('House photo ^k3x9q2', {});
    const view = createView(fixture, 'House photo');
    view.dispatch({ selection: { anchor: 1 } });
    view.dispatch({ changes: { from: 0, insert: 'x' } });
    view.dispatch({ changes: { from: 0, to: 1 } });
    view.dispatch({ changes: { from: 'House photo'.length, insert: ' ^k3x9q2' } });
    expect(fixture.showNotice).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('^k3x9q2'),
      { buttons: [expect.objectContaining({ text: 'Rename to readable words' })], mode: PluginNoticeMode.Separate }
    );
    vi.mocked(prompt).mockImplementation((params) => Promise.resolve(params.defaultValue ?? null));
    clickRename(fixture);
    await vi.waitFor(() => {
      expect(fixture.writeClipboard).toHaveBeenCalledWith('[[Note#^house-photo]]');
    });
  });

  it('copies nothing when the rename is cancelled, and does nothing for a note gone from the vault', async () => {
    const fixture = await createFixture('Text ^k3x9q2', {});
    const view = createView(fixture, 'Text');
    view.dispatch({ changes: { from: 4, insert: ' ^k3x9q2' } });
    vi.mocked(prompt).mockResolvedValue(null);
    clickRename(fixture);
    await vi.waitFor(() => {
      expect(prompt).toHaveBeenCalledOnce();
    });
    view.dispatch({ changes: { from: 0, insert: ' ^ab12cd' } });
    await fixture.app.vault.delete(fixture.file);
    clickRename(fixture);
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
    expect(prompt).toHaveBeenCalledOnce();
    expect(fixture.writeClipboard).not.toHaveBeenCalled();
  });

  it('stays quiet for its own ids, when the setting is off, and in an editor with no note', async () => {
    const fixture = await createFixture('Text', { sections: [section('paragraph', 0)] });
    const { editor } = createEditor('Text', 0);
    vi.mocked(prompt).mockResolvedValue('');
    await fixture.component.copyLinkToBlock(editor, fixture.file);
    const id = ensureNonNullable(/\^(?<id>[\da-z]{6})/u.exec(ensureNonNullable(fixture.writeClipboard.mock.calls[0])[0])?.groups?.['id']);
    const view = createView(fixture, 'Text');
    view.dispatch({ changes: { from: 4, insert: ` ^${id}` } });
    fixture.isOfferEnabled.mockReturnValue(false);
    view.dispatch({ changes: { from: 0, insert: ' ^ab12cd' } });
    createView(fixture, 'Text', false).dispatch({ changes: { from: 4, insert: ' ^ab12cd' } });
    expect(fixture.showNotice.mock.calls.filter(([, options]) => options !== undefined)).toEqual([]);
  });
});

describe('findInsertedRandomBlockId, several changes', () => {
  it('ignores a transaction with more than one change', () => {
    const state = EditorState.create({ doc: 'One\nTwo' });
    expect(findInsertedRandomBlockId(state.update({ changes: [{ from: 3, insert: ' ^k3x9q2' }, { from: 7, insert: ' ^ab12cd' }] }))).toBeNull();
  });
});

describe('findBlockWordsLine, an id line with no block before it', () => {
  it('reads nothing', () => {
    expect(findBlockWordsLine('^abc', 'abc')).toBe('');
  });
});
