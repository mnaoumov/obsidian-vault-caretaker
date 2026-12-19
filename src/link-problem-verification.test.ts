import type {
  CachedMetadata,
  Pos
} from 'obsidian';

import { resolveSubpath } from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  LinkProblem,
  LinkRow
} from './link-model.ts';

import { verifyLinkProblem } from './link-problem-verification.ts';

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  resolveSubpath: vi.fn((cache: CachedMetadata, subpath: string) => cache.headings?.some((heading) => `#${heading.heading}` === subpath) ? { type: 'heading' } : null)
}));

function at(start: number, end: number): Pos {
  return { end: { col: end, line: 0, offset: end }, start: { col: start, line: 0, offset: start } };
}

function problemOf(row: Partial<LinkRow> & Pick<LinkRow, 'link' | 'sourcePath'>): LinkProblem {
  const fullRow: LinkRow = {
    id: 'row',
    key: null,
    kind: 'link',
    position: { end: { col: 0, line: 0, offset: 0 }, start: { col: 0, line: 0, offset: 0 } },
    target: null,
    targetPath: null,
    ...row
  };
  return { cause: null, message: 'Missing', row: fullRow, status: 'new' };
}

describe('verifyLinkProblem', () => {
  it('calls a problem current while the note still holds the link and its target is missing', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Source.md', 'See [[Missing]].');
    const verdict = await verifyLinkProblem(app, problemOf({ link: 'Missing', position: { end: { col: 15, line: 0, offset: 15 }, start: { col: 4, line: 0, offset: 4 } }, sourcePath: 'Source.md' }));
    expect(verdict).toBe('current');
  });

  it('calls a problem out of date when its note is gone, from the index or from the disk', async () => {
    const app = App.createConfigured__().asOriginalType__();
    expect(await verifyLinkProblem(app, problemOf({ link: 'Missing', sourcePath: 'Gone.md' }))).toBe('source-gone');
    await app.vault.create('Source.md', 'See [[Missing]].');
    vi.spyOn(app.vault.adapter, 'exists').mockResolvedValue(false);
    expect(await verifyLinkProblem(app, problemOf({ link: 'Missing', sourcePath: 'Source.md' }))).toBe('source-gone');
    vi.spyOn(app.vault.adapter, 'exists').mockRejectedValue(new Error('EBUSY'));
    expect(await verifyLinkProblem(app, problemOf({ link: 'Missing', sourcePath: 'Source.md' }))).toBe('source-gone');
  });

  it('calls a problem out of date when the link at that place changed', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Source.md', 'See [[Other]].');
    const verdict = await verifyLinkProblem(app, problemOf({ link: 'Missing', position: { end: { col: 15, line: 0, offset: 15 }, start: { col: 4, line: 0, offset: 4 } }, sourcePath: 'Source.md' }));
    expect(verdict).toBe('link-changed');
  });

  it('calls a problem out of date when its target exists in the index or on disk only', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Source.md', 'See [[Folder/Target]].');
    const position = { end: { col: 22, line: 0, offset: 22 }, start: { col: 4, line: 0, offset: 4 } };
    const problem = problemOf({ link: 'Folder/Target', position, sourcePath: 'Source.md' });
    expect(await verifyLinkProblem(app, problem)).toBe('current');
    // Obsidian has not indexed it yet: only the disk has it.
    await app.vault.adapter.mkdir('Folder');
    await app.vault.adapter.write('Folder/Target.md', '');
    expect(await verifyLinkProblem(app, problem)).toBe('target-exists');
    const target = await app.vault.create('Indexed.md', '');
    vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockReturnValue(target);
    expect(await verifyLinkProblem(app, problem)).toBe('target-exists');
  });

  it('leaves a problem that is not about a link to its own check', async () => {
    const app = App.createConfigured__().asOriginalType__();
    expect(await verifyLinkProblem(app, problemOf({ kind: 'syntax', link: '', sourcePath: 'Gone.md' }))).toBe('current');
  });

  it('finds embeds, reference definitions and frontmatter links in the note again', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Embed.md', '![[Missing]]');
    expect(await verifyLinkProblem(app, problemOf({ kind: 'embed', link: 'Missing', position: at(0, 12), sourcePath: 'Embed.md' }))).toBe('current');
    expect(await verifyLinkProblem(app, problemOf({ kind: 'embed', link: 'Missing', position: at(1, 12), sourcePath: 'Embed.md' }))).toBe('link-changed');
    await app.vault.create('Reference.md', 'See [label].\n\n[label]: Missing.md\n');
    const referenceVerdict = await verifyLinkProblem(app, problemOf({ kind: 'reference', link: 'Missing.md', position: at(0, 0), sourcePath: 'Reference.md' }));
    expect(referenceVerdict).toBe('link-changed');
    await app.vault.create('Frontmatter.md', '---\nrelated: "[[Missing]]"\n---\n');
    expect(await verifyLinkProblem(app, problemOf({ key: 'related', kind: 'frontmatter', link: 'Missing', position: null, sourcePath: 'Frontmatter.md' }))).toBe('current');
    expect(await verifyLinkProblem(app, problemOf({ key: 'other', kind: 'frontmatter', link: 'Missing', position: null, sourcePath: 'Frontmatter.md' }))).toBe('link-changed');
    expect(await verifyLinkProblem(app, problemOf({ key: 'related', kind: 'frontmatter', link: 'Missing', position: null, sourcePath: 'Embed.md' }))).toBe('link-changed');
    expect(await verifyLinkProblem(app, problemOf({ kind: 'embed', link: 'Missing', position: null, sourcePath: 'Embed.md' }))).toBe('link-changed');
    expect(await verifyLinkProblem(app, problemOf({ kind: 'embed', link: 'Missing', position: at(0, 12), sourcePath: 'Frontmatter.md' }))).toBe('link-changed');
  });

  it('resolves a heading of a note Obsidian holds, and takes a non-note file whatever its subpath', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Source.md', '[[Target#Heading]] [[Scan.pdf#page=2]] [[#Local]]');
    const target = await app.vault.create('Target.md', '# Heading');
    const scan = await app.vault.create('Scan.pdf', '');
    vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(path) ?? app.vault.getFileByPath(`${path}.md`));
    const caches = new Map<string, CachedMetadata>([[target.path, {}]]);
    vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => caches.get(file.path) ?? null);
    const headingProblem = problemOf({ link: 'Target#Heading', position: at(0, 18), sourcePath: 'Source.md' });
    expect(await verifyLinkProblem(app, headingProblem)).toBe('current');
    caches.set(target.path, { headings: [{ heading: 'Heading', level: 1, position: at(0, 9) }] });
    expect(await verifyLinkProblem(app, headingProblem)).toBe('target-exists');
    expect(vi.mocked(resolveSubpath)).toHaveBeenCalled();
    expect(await verifyLinkProblem(app, problemOf({ link: 'Scan.pdf#page=2', position: at(19, 38), sourcePath: 'Source.md' }))).toBe('target-exists');
    expect(scan.extension).toBe('pdf');
    // The note itself has no cache here, so its own heading is not found.
    expect(await verifyLinkProblem(app, problemOf({ link: '#Local', position: at(39, 49), sourcePath: 'Source.md' }))).toBe('current');
  });

  it('looks for the target on disk from the vault root and from the note folder, as Obsidian resolves a path', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.createFolder('Sub');
    const text = '[[Here]] [[/Rooted]] [[../Up]] [[../../Outside]] [[./Doc.pdf]] [[Locked]]';
    await app.vault.create('Sub/Source.md', text);
    function linkProblem(link: string): LinkProblem {
      const start = text.indexOf(`[[${link}]]`);
      return problemOf({ link, position: at(start, start + link.length + 4), sourcePath: 'Sub/Source.md' });
    }
    expect(await verifyLinkProblem(app, linkProblem('Here'))).toBe('current');
    await app.vault.adapter.write('Sub/Here.md', '');
    expect(await verifyLinkProblem(app, linkProblem('Here'))).toBe('target-exists');
    await app.vault.adapter.write('Rooted.md', '');
    expect(await verifyLinkProblem(app, linkProblem('/Rooted'))).toBe('target-exists');
    await app.vault.adapter.write('Up.md', '');
    expect(await verifyLinkProblem(app, linkProblem('../Up'))).toBe('target-exists');
    expect(await verifyLinkProblem(app, linkProblem('../../Outside'))).toBe('current');
    await app.vault.adapter.write('Sub/Doc.pdf', '');
    expect(await verifyLinkProblem(app, linkProblem('./Doc.pdf'))).toBe('target-exists');
    const checkExists = app.vault.adapter.exists.bind(app.vault.adapter);
    vi.spyOn(app.vault.adapter, 'exists').mockImplementation((path) => path.includes('Locked') ? Promise.reject(new Error('EPERM')) : checkExists(path));
    expect(await verifyLinkProblem(app, linkProblem('Locked'))).toBe('current');
  });
});
