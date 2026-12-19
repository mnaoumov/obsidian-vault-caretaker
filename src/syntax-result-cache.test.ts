import type { TFile } from 'obsidian';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  SyntaxResultStore,
  SyntaxResultStoreCommitParams
} from './syntax-result-cache.ts';

import { findSyntaxIssues } from './syntax-checks.ts';
import { SyntaxResultCache } from './syntax-result-cache.ts';

interface MemoryStore extends SyntaxResultStore {
  readonly commits: SyntaxResultStoreCommitParams[];
  readonly records: Map<string, unknown>;
}

function createMemoryStore(records = new Map<string, unknown>()): MemoryStore {
  const commits: SyntaxResultStoreCommitParams[] = [];
  return {
    close: vi.fn(),
    commit: (params): Promise<void> => {
      commits.push(params);
      for (const [key, value] of params.entries) {
        records.set(key, value);
      }
      for (const key of params.removedKeys ?? []) {
        records.delete(key);
      }
      return noopAsync();
    },
    commits,
    entries: (): Promise<[string, unknown][]> => Promise.resolve([...records]),
    records
  };
}

function note(path: string, mtime: number, size: number): TFile {
  return castTo<TFile>({ path, stat: { ctime: 0, mtime, size } });
}

const ISSUES = findSyntaxIssues('a `b\n');

describe('SyntaxResultCache', () => {
  it('keeps a note\'s issues across loads while its mtime, size and the syntax-check version are unchanged', async () => {
    const store = createMemoryStore();
    const first = await SyntaxResultCache.load(store, '1.0.0');
    expect(first.get(note('A.md', 1, 10))).toBeNull();
    first.set(note('A.md', 1, 10), ISSUES);
    first.set(note('Clean.md', 1, 3), []);
    await first.flush();
    await first.flush();
    expect(store.commits).toHaveLength(1);

    const second = await SyntaxResultCache.load(store, '1.0.0');
    expect(second.get(note('A.md', 1, 10))).toEqual(ISSUES);
    expect(second.get(note('Clean.md', 1, 3))).toEqual([]);
    expect(second.get(note('A.md', 2, 10))).toBeNull();
    expect(second.get(note('A.md', 1, 11))).toBeNull();

    const upgraded = await SyntaxResultCache.load(store, '1.1.0');
    expect(upgraded.get(note('A.md', 1, 10))).toBeNull();
  });

  it('prunes the notes that no longer exist, and drops records of another shape', async () => {
    const store = createMemoryStore(new Map<string, unknown>([['Broken.md', { issues: 'not a list' }], ['Null.md', null]]));
    const cache = await SyntaxResultCache.load(store, '1.0.0');
    cache.set(note('Kept.md', 1, 1), []);
    cache.set(note('Gone.md', 1, 1), ISSUES);
    await cache.flush();
    cache.prune(new Set(['Kept.md']));
    await cache.flush();
    expect([...store.records.keys()]).toEqual(['Kept.md']);
    expect(store.commits.at(-1)?.removedKeys).toEqual(['Gone.md']);
    cache.close();
    expect(store.close).toHaveBeenCalledOnce();
  });

  it('forgets every record on clear, including one not yet written', async () => {
    const store = createMemoryStore();
    const cache = await SyntaxResultCache.load(store, '1.0.0');
    cache.set(note('Written.md', 1, 1), ISSUES);
    await cache.flush();
    cache.set(note('Pending.md', 1, 1), []);
    cache.clear();
    expect(cache.get(note('Written.md', 1, 1))).toBeNull();
    expect(cache.get(note('Pending.md', 1, 1))).toBeNull();
    await cache.flush();
    expect(store.records.size).toBe(0);
    expect(store.commits.at(-1)).toEqual({ entries: [], removedKeys: ['Written.md', 'Pending.md'] });
  });
});
