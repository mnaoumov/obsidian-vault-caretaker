import type {
  App as AppOriginal,
  CachedMetadata,
  ReferenceCache
} from 'obsidian';

import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  BlockIdRenameError,
  parseBlockIdRenameList,
  planBlockIdRenames
} from './block-id-renamer.ts';

interface Notes {
  readonly app: AppOriginal;
}

async function createNotes(notes: Readonly<Record<string, string>>): Promise<Notes> {
  const app = App.createConfigured__().asOriginalType__();
  app.vault.setConfig('newLinkFormat', 'absolute');
  for (const [path, content] of Object.entries(notes)) {
    await app.vault.create(path, content);
  }
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(path.endsWith('.md') ? path : `${path}.md`));
  vi.spyOn(app.metadataCache, 'computeMetadataAsync').mockImplementation((buffer) => Promise.resolve(parseLinks(new TextDecoder().decode(buffer))));
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation(() => null);
  const resolvedLinks: Record<string, Record<string, number>> = {};
  for (const [path, content] of Object.entries(notes)) {
    const targets: Record<string, number> = {};
    for (const link of parseLinks(content).links ?? []) {
      const [linkPath = ''] = link.link.split('#', 1);
      const target = linkPath ? app.vault.getFileByPath(linkPath.endsWith('.md') ? linkPath : `${linkPath}.md`)?.path : path;
      if (target) {
        targets[target] = (targets[target] ?? 0) + 1;
      }
    }
    resolvedLinks[path] = targets;
  }
  app.metadataCache.resolvedLinks = resolvedLinks;
  return { app };
}

/**
Reads wikilinks and Markdown links as Obsidian's cache lists them; enough for these notes.
*/
function parseLinks(content: string): CachedMetadata {
  const links: ReferenceCache[] = [];
  for (const match of content.matchAll(/\[\[(?<target>[^\]|]*)(?:\|[^\]]*)?\]\]|\[[^\]]*\]\((?<url>[^)]*)\)/gu)) {
    const start = match.index;
    const end = start + match[0].length;
    const link = match.groups?.['target'] ?? decodeURI(match.groups?.['url'] ?? '');
    links.push({
      link,
      original: match[0],
      position: { end: { col: end, line: 0, offset: end }, start: { col: start, line: 0, offset: start } }
    });
  }
  return { links };
}

describe('planBlockIdRenames', () => {
  it('renames the id where it is defined and every link to it, keeping each link\'s text', async () => {
    const { app } = await createNotes({
      'Other.md': 'Nothing here\n',
      'Source.md': 'See [[Target#^k3x9q2|the photo]], [[Target#^K3X9Q2]], [x](Target.md#^k3x9q2) and [[Target#^abc]].\n',
      'Target.md': 'Ivette photo ^k3x9q2\r\nOther block ^abc\r\nBack to [[#^k3x9q2]]\r\n'
    });
    const plan = await planBlockIdRenames(app, [{ newId: 'ivette-photo', oldId: 'k3x9q2', path: 'Target.md' }]);
    expect(plan.linkCount).toBe(4);
    expect(Object.fromEntries(plan.edits.map((edit) => [edit.path, edit.after]))).toEqual({
      'Source.md': 'See [[Target#^ivette-photo|the photo]], [[Target#^ivette-photo]], [x](Target.md#^ivette-photo) and [[Target#^abc]].\n',
      'Target.md': 'Ivette photo ^ivette-photo\r\nOther block ^abc\r\nBack to [[#^ivette-photo]]\r\n'
    });
    expect(plan.edits.find((edit) => edit.path === 'Target.md')?.before).toBe('Ivette photo ^k3x9q2\r\nOther block ^abc\r\nBack to [[#^k3x9q2]]\r\n');
  });

  it('renames several ids at once, including one taking an id another frees', async () => {
    const { app } = await createNotes({
      'Source.md': '[[Target#^photo]] [[Target#^new]]\n',
      'Target.md': 'A ^photo\nB ^new\n'
    });
    const plan = await planBlockIdRenames(app, [
      { newId: 'photo-1', oldId: 'photo', path: 'Target.md' },
      { newId: 'photo-2', oldId: 'new', path: 'Target.md' }
    ]);
    expect(plan.edits.map((edit) => edit.after)).toEqual(['A ^photo-1\nB ^photo-2\n', '[[Target#^photo-1]] [[Target#^photo-2]]\n']);
  });

  it('applies a transform to a note after its renames', async () => {
    const { app } = await createNotes({ 'Target.md': 'A ^photo\nB\n' });
    const plan = await planBlockIdRenames(app, [{ newId: 'photo-1', oldId: 'photo', path: 'Target.md' }], new Map([['Target.md', (text: string): string => text.replace('B\n', 'B ^photo-2\n')]]));
    expect(plan.edits).toEqual([{ after: 'A ^photo-1\nB ^photo-2\n', before: 'A ^photo\nB\n', path: 'Target.md' }]);
  });

  it('refuses the whole list, naming every entry at fault', async () => {
    const { app } = await createNotes({ 'Target.md': 'A ^photo\nB ^taken\nC ^twice\nD ^twice\n' });
    const error = await planBlockIdRenames(app, [
      { newId: 'fine', oldId: 'photo', path: 'Missing.md' },
      { newId: 'лист', oldId: 'photo', path: 'Target.md' },
      { newId: 'taken', oldId: 'photo', path: 'Target.md' },
      { newId: 'x', oldId: 'gone', path: 'Target.md' },
      { newId: 'y', oldId: 'twice', path: 'Target.md' },
      { newId: 'x', oldId: 'taken', path: 'Target.md' },
      { newId: 'z', oldId: 'photo', path: 'Target.md' }
    ]).catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(BlockIdRenameError);
    expect((error as BlockIdRenameError).problems).toEqual([
      'Target.md: ^photo → ^лист: a block id holds only Latin letters, digits and dashes.',
      'Target.md: ^taken → ^x: ^x is given to two blocks.',
      'Target.md: ^photo → ^z: ^photo is renamed twice.',
      'Missing.md: no such note.',
      'Target.md: ^taken is already the id of another block.',
      'Target.md: ^gone is defined nowhere in the note.',
      'Target.md: ^twice is defined 2 times in the note.'
    ]);
  });
});

describe('parseBlockIdRenameList', () => {
  it('reads note, old id and new id, with or without the caret', () => {
    expect(parseBlockIdRenameList('[{ "note": "A.md", "oldId": "^k3x9q2", "newId": "photo" }]')).toEqual([{ newId: 'photo', oldId: 'k3x9q2', path: 'A.md' }]);
  });

  it('names what is wrong with the list', () => {
    expect(() => parseBlockIdRenameList('{')).toThrow(/not valid JSON/u);
    expect(() => parseBlockIdRenameList('{}')).toThrow(/must be a JSON array/u);
    expect(() => parseBlockIdRenameList('[{ "note": "A.md" }, 3]')).toThrow(/Entry 1: .*\nEntry 2: /u);
  });
});
