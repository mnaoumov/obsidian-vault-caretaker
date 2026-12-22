import type {
  App,
  TFile
} from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { LinkpathResolver } from './linkpath-resolver.ts';

interface FakeVault {
  readonly app: App;
  /**
  Obsidian's own resolution, spied on so a test can tell whether the resolver asked it.
  */
  readonly askObsidian: ReturnType<typeof vi.fn<(linkpath: string, sourcePath: string) => null | TFile>>;
  readonly files: TFile[];
  readonly lookup: Map<string, TFile[]>;
}

interface RelativeReference {
  readonly folderPrefix: string;
  readonly lowercasedPath: string;
}

function createFile(path: string): TFile {
  return castTo<TFile>({ path });
}

function createVault(paths: readonly string[]): FakeVault {
  const files = paths.map((path) => createFile(path));
  const lookup = new Map<string, TFile[]>();
  for (const file of files) {
    const key = getName(file.path).toLowerCase();
    lookup.set(key, [...(lookup.get(key) ?? []), file]);
  }
  const askObsidian = vi.fn((linkpath: string, sourcePath: string): null | TFile => obsidianGetLinkpathDestination(lookup, linkpath, sourcePath)[0] ?? null);
  const app = castTo<App>({ metadataCache: { uniqueFileLookup: lookup } });
  // eslint-disable-next-line unicorn/name-replacements -- `getFirstLinkpathDest` is Obsidian's own method name.
  app.metadataCache.getFirstLinkpathDest = askObsidian;
  return { app, askObsidian, files, lookup };
}

function findByLowercasedPath(files: readonly TFile[], lowercasedPath: string): null | TFile {
  return files.find((file) => file.path.toLowerCase() === lowercasedPath) ?? null;
}

function getName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function getParent(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

/**
A transcription of `metadataCache.getLinkpathDest` of Obsidian 1.16.2 (unchanged since 1.15.1 but for its minified
names): the folder ranking sorts by path length, and `Array.prototype.sort` is stable.
*/
function obsidianGetLinkpathDestination(lookup: ReadonlyMap<string, readonly TFile[]>, linkpath: string, sourcePath: string): readonly TFile[] {
  let r = linkpath.toLowerCase();
  let n = getName(r);
  let a = n.includes('.') ? lookup.get(n) : undefined;
  if (!a) {
    r = `${linkpath}.md`.toLowerCase();
    n = getName(r);
    a = lookup.get(n);
  }
  if (!a) {
    return [];
  }
  if (n === r && a.length === 1) {
    return [...a];
  }
  let s = getParent(sourcePath).toLowerCase();
  if (r.startsWith('./') || r.startsWith('../')) {
    ({ folderPrefix: s, lowercasedPath: r } = obsidianJoinRelative(r, s));
    const relativeMatch = findByLowercasedPath(a, r);
    if (relativeMatch) {
      return [relativeMatch];
    }
  }
  if (r.startsWith('/')) {
    r = r.slice(1);
  }
  const match = findByLowercasedPath(a, r);
  if (match) {
    return [match];
  }
  return linkpath.startsWith('/') ? [] : obsidianRankByFolder(a, r, s);
}

function obsidianJoinRelative(path: string, folder: string): RelativeReference {
  let r = path;
  let s = folder;
  if (r.startsWith('./../')) {
    r = r.slice('./'.length);
  }
  if (r.startsWith('./')) {
    r = r.slice('./'.length);
  } else {
    while (r.startsWith('../')) {
      r = r.slice('../'.length);
      s = getParent(s);
    }
  }
  if (s !== '') {
    s += '/';
  }
  return { folderPrefix: s, lowercasedPath: s + r };
}

function obsidianRankByFolder(files: readonly TFile[], lowercasedPath: string, folderPrefix: string): readonly TFile[] {
  const near: TFile[] = [];
  const far: TFile[] = [];
  for (const file of files) {
    const path = file.path.toLowerCase();
    if (path.endsWith(lowercasedPath)) {
      (path.startsWith(folderPrefix) ? near : far).push(file);
    }
  }
  function byLength(left: TFile, right: TFile): number {
    return left.path.length - right.path.length;
  }
  return [...near.sort(byLength), ...far.sort(byLength)];
}

const VAULT_PATHS = [
  'Root.md',
  'note.md',
  'a/note.md',
  'a/b/note.md',
  'a/b/Other.md',
  'a/!!files/image.png',
  'c/note.md',
  'c/!!files/image.png',
  'c/d/deep.md',
  'Mixed/Case Note.md',
  'a/b/!!files/image.png',
  'ab/!!files/image.png',
  'zz/a/b/note.md',
  'mixed/case note.md',
  'x.y.md',
  'x.y',
  'only.md',
  'file.pdf'
];

const LINK_PATHS = [
  'note',
  'note.md',
  'Note',
  'NOTE.MD',
  'a/note',
  'a/b/note.md',
  '/a/note',
  '/note',
  '/c/note',
  '/b/note',
  './note',
  './../note',
  '../note',
  '../../note',
  '../c/note.md',
  '../../c/d/deep',
  'b/note',
  'b/Other',
  '!!files/image.png',
  './!!files/image.png',
  '../!!files/image.png',
  'image.png',
  'deep',
  'd/deep.md',
  'Case Note',
  'mixed/Case Note',
  'Mixed/case note.md',
  'x.y',
  'x',
  'only',
  'Only.md',
  'missing',
  'a/missing.md',
  '/missing',
  'file.pdf',
  './file.pdf'
];

const SOURCE_PATHS = ['Root.md', 'a/note.md', 'a/b/note.md', 'c/d/deep.md', 'Mixed/Case Note.md'];

describe('LinkpathResolver', () => {
  it('answers every link as Obsidian does', () => {
    const vault = createVault(VAULT_PATHS);
    const resolver = new LinkpathResolver(vault.app);
    for (const sourcePath of SOURCE_PATHS) {
      for (const linkpath of LINK_PATHS) {
        const expected = obsidianGetLinkpathDestination(vault.lookup, linkpath, sourcePath)[0] ?? null;
        expect(resolver.resolveLinkpath(linkpath, sourcePath), `${linkpath} from ${sourcePath}`).toBe(expected);
      }
    }
  });

  it('answers random links in a random vault as Obsidian does, the folder ranking included', () => {
    // A fixed pseudo-random sequence, so a failure reproduces.
    let seed = 7;
    function next(bound: number): number {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % bound;
    }
    const segments = ['a', 'A', 'ab', 'b', 'a!!files', '!!files', 'dir-1', 'dir-12', 'Dir-1', 'x'];
    const names = ['note.md', 'Note.md', 'image.png', 'a.md'];
    function pick<T>(items: readonly T[]): T {
      return items[next(items.length)] as T;
    }
    function randomPath(): string {
      return [...Array.from({ length: next(4) }, () => pick(segments)), pick(names)].join('/');
    }
    function randomLinkpath(): string {
      const path = randomPath();
      // Half the links leave out a note's extension, as most links do.
      return path.endsWith('.md') && next(2) === 0 ? path.slice(0, -'.md'.length) : path;
    }
    const vault = createVault([...new Set(Array.from({ length: 200 }, () => randomPath()))]);
    const resolver = new LinkpathResolver(vault.app);
    const prefixes = ['', './', '../', './../', '../../', '/'];
    for (let index = 0; index < 3000; index++) {
      const sourcePath = randomPath();
      const linkpath = pick(prefixes) + randomLinkpath();
      const expected = obsidianGetLinkpathDestination(vault.lookup, linkpath, sourcePath)[0] ?? null;
      expect(resolver.resolveLinkpath(linkpath, sourcePath), `${linkpath} from ${sourcePath}`).toBe(expected);
    }
    expect(vault.askObsidian).not.toHaveBeenCalled();
  });

  it('finds a link that spells out a path without asking Obsidian, however many files share the name', () => {
    const paths = Array.from({ length: 1000 }, (_, index) => `big/dir-${String(index)}/file-0.md`);
    const vault = createVault(paths);
    const resolver = new LinkpathResolver(vault.app);
    expect(resolver.resolveLinkpath('../dir-7/file-0.md', 'big/dir-3/file-1.md')?.path).toBe('big/dir-7/file-0.md');
    expect(resolver.resolveLinkpath('big/dir-9/file-0', 'big/dir-3/file-1.md')?.path).toBe('big/dir-9/file-0.md');
    expect(vault.askObsidian).not.toHaveBeenCalled();
  });

  it('ranks a link that names no file exactly by folder, then by path length, then by the list order, without asking Obsidian', () => {
    const vault = createVault(['a/note.md', 'b/note.md', 'bb/note.md', 'x/b/note.md', 'y/b/note.md']);
    const resolver = new LinkpathResolver(vault.app);
    expect(resolver.resolveLinkpath('note', 'b/other.md')?.path).toBe('b/note.md');
    expect(resolver.resolveLinkpath('b/note', 'c/other.md')?.path).toBe('b/note.md');
    expect(resolver.resolveLinkpath('note', 'c/other.md')?.path).toBe('a/note.md');
    expect(resolver.resolveLinkpath('note', 'y/other.md')?.path).toBe('y/b/note.md');
    expect(vault.askObsidian).not.toHaveBeenCalled();
  });

  it('follows a file renamed within its name list once told, and a list that grew in place at once', () => {
    const vault = createVault(['a/note.md', 'b/note.md']);
    const resolver = new LinkpathResolver(vault.app);
    expect(resolver.resolveLinkpath('a/note.md', 'x.md')?.path).toBe('a/note.md');
    const [first] = vault.files;
    Object.assign(first ?? {}, { path: 'c/note.md' });
    resolver.invalidate();
    expect(resolver.resolveLinkpath('a/note.md', 'x.md')).toBeNull();
    expect(resolver.resolveLinkpath('c/note.md', 'x.md')).toBe(first);
    vault.lookup.get('note.md')?.push(createFile('a/note.md'));
    expect(resolver.resolveLinkpath('a/note.md', 'x.md')?.path).toBe('a/note.md');
  });

  it('gives the first of files whose paths differ only in letter case, as Obsidian does', () => {
    const vault = createVault(['Dir/Note.md', 'dir/note.md']);
    const resolver = new LinkpathResolver(vault.app);
    expect(resolver.resolveLinkpath('dir/note', 'x.md')).toBe(vault.files[0]);
  });

  it('asks Obsidian for an empty path, a path outside the vault, and every link when its name index is missing', () => {
    const vault = createVault(['note.md']);
    const resolver = new LinkpathResolver(vault.app);
    resolver.resolveLinkpath('', 'note.md');
    resolver.resolveLinkpath('file:///C:/note.md', 'note.md');
    expect(vault.askObsidian).toHaveBeenCalledTimes(2);

    const bareApp = castTo<App>({ metadataCache: {} });
    const askObsidian = vi.fn(() => null);
    // eslint-disable-next-line unicorn/name-replacements -- `getFirstLinkpathDest` is Obsidian's own method name.
    bareApp.metadataCache.getFirstLinkpathDest = askObsidian;
    new LinkpathResolver(bareApp).resolveLinkpath('note', 'other.md');
    expect(askObsidian).toHaveBeenCalledWith('note', 'other.md');
  });
});
