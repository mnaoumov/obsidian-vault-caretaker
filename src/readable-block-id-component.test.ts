import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App as AppOriginal,
  CachedMetadata,
  Editor,
  EditorPosition,
  TFile
} from 'obsidian';

import {
  EditorState,
  Transaction
} from '@codemirror/state';
import { prompt } from '@mnaoumov/obsidian-lib/modals/prompt';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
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
  readonly notify: ReturnType<typeof vi.fn>;
  readonly showNotice: ReturnType<typeof vi.fn>;
  readonly writeClipboard: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;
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

async function createFixture(content: string, cache: CachedMetadata = {}): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  const file = await app.vault.create('Note.md', content);
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation(() => cache);
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(path.endsWith('.md') ? path : `${path}.md`));
  vi.spyOn(app.metadataCache, 'computeMetadataAsync').mockImplementation(() => Promise.resolve({}));
  app.metadataCache.resolvedLinks = {};
  app.fileManager.generateMarkdownLink = (target, _sourcePath, subpath = ''): string => `[[${target.basename}${subpath}]]`;
  const applyEdits = vi.fn<(edits: readonly RepairFileEdit[]) => Promise<void>>().mockResolvedValue();
  const notify = vi.fn();
  const showNotice = vi.fn();
  const writeClipboard = vi.fn<(text: string) => Promise<void>>().mockResolvedValue();
  const component = new ReadableBlockIdComponent({
    app,
    applyEdits,
    isOfferEnabled: (): boolean => true,
    notify,
    pluginNoticeComponent: castTo<PluginNoticeComponent>({ showNotice }),
    undoEdits: vi.fn(),
    writeClipboard
  });
  return { app, applyEdits, component, file, notify, showNotice, writeClipboard };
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
    const { applyEdits, component, file, notify } = await createFixture(content);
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
    const { component, file, showNotice } = await createFixture('Plain');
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
