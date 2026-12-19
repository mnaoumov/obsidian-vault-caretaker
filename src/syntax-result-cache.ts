import type { TFile } from 'obsidian';

import type { SyntaxIssue } from './syntax-checks.ts';

/**
The id of the per-vault IndexedDB store that keeps the syntax results across restarts.
*/
export const SYNTAX_RESULT_STORE_ID = 'syntax-results';

/**
The part of `LocalDataStore` the cache uses, so tests can hand it a store in memory.
*/
export interface SyntaxResultStore {
  readonly close: () => void;
  readonly commit: (params: SyntaxResultStoreCommitParams) => Promise<void>;
  readonly entries: () => Promise<[string, unknown][]>;
}

/**
One write to a {@link SyntaxResultStore}.
*/
export interface SyntaxResultStoreCommitParams {
  readonly entries: readonly (readonly [string, unknown])[];
  readonly removedKeys?: readonly string[];
}

/**
What the cache keeps for one note: the issues, and what they were judged from.
*/
interface SyntaxResultRecord {
  readonly issues: readonly SyntaxIssue[];
  readonly mtime: number;
  readonly size: number;
  /**
  The syntax-check version that judged the note (`SYNTAX_RESULT_VERSION`), since a newer one may judge the same text
  differently. A plugin update that leaves the syntax checks alone keeps it.
  */
  readonly version: string;
}

/**
Keeps each note's syntax issues between starts, keyed by path, with the note's mtime and size and the syntax-check version.

The startup scan is the only pass that reads every note from disk. A start after a crash, with the notes unchanged,
then reads none of them again.
*/
export class SyntaxResultCache {
  private readonly pendingEntries = new Map<string, SyntaxResultRecord>();
  private readonly pendingRemovals = new Set<string>();
  private readonly records: Map<string, SyntaxResultRecord>;

  private constructor(private readonly store: SyntaxResultStore, private readonly version: string, records: Map<string, SyntaxResultRecord>, unreadableKeys: readonly string[]) {
    this.records = records;
    for (const key of unreadableKeys) {
      this.pendingRemovals.add(key);
    }
  }

  /**
  Reads every kept record once.
  */
  public static async load(store: SyntaxResultStore, version: string): Promise<SyntaxResultCache> {
    const records = new Map<string, SyntaxResultRecord>();
    // A record of another shape is dropped at the next flush.
    const unreadableKeys: string[] = [];
    for (const [path, value] of await store.entries()) {
      if (isSyntaxResultRecord(value)) {
        records.set(path, value);
      } else {
        unreadableKeys.push(path);
      }
    }
    return new SyntaxResultCache(store, version, records, unreadableKeys);
  }

  /**
  Forgets every kept record, so every note is judged from its text again.
  */
  public clear(): void {
    for (const path of this.records.keys()) {
      this.pendingRemovals.add(path);
    }
    this.records.clear();
    this.pendingEntries.clear();
  }

  public close(): void {
    this.store.close();
  }

  /**
  Writes what changed since the last flush.
  */
  public async flush(): Promise<void> {
    if (this.pendingEntries.size === 0 && this.pendingRemovals.size === 0) {
      return;
    }
    const entries = [...this.pendingEntries];
    const removedKeys = [...this.pendingRemovals];
    this.pendingEntries.clear();
    this.pendingRemovals.clear();
    await this.store.commit({ entries, removedKeys });
  }

  /**
  The kept issues of a note, or `null` when the note, or the syntax checks, changed since they were judged.
  */
  public get(file: TFile): null | readonly SyntaxIssue[] {
    const record = this.records.get(file.path);
    return record?.version === this.version && record.mtime === file.stat.mtime && record.size === file.stat.size ? record.issues : null;
  }

  /**
  Forgets every note not in the given set, such as notes deleted while the plugin was not running.
  */
  public prune(existingPaths: ReadonlySet<string>): void {
    for (const path of this.records.keys()) {
      if (existingPaths.has(path)) {
        continue;
      }

      this.records.delete(path);
      this.pendingEntries.delete(path);
      this.pendingRemovals.add(path);
    }
  }

  /**
  Keeps a note's issues, judged from its text at the given mtime and size.
  */
  public set(file: TFile, issues: readonly SyntaxIssue[]): void {
    const record: SyntaxResultRecord = { issues, mtime: file.stat.mtime, size: file.stat.size, version: this.version };
    this.records.set(file.path, record);
    this.pendingRemovals.delete(file.path);
    this.pendingEntries.set(file.path, record);
  }
}

function isSyntaxResultRecord(value: unknown): value is SyntaxResultRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Partial<Record<keyof SyntaxResultRecord, unknown>>;
  return Array.isArray(record.issues) && typeof record.mtime === 'number' && typeof record.size === 'number' && typeof record.version === 'string';
}
