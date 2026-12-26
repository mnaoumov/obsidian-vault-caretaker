import type {
  App,
  TFile
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import {
  isFileSystemTimeoutError,
  retryOnFileSystemTimeout
} from '@mnaoumov/obsidian-lib/file-system-timeout';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';

import type { LinkEngine } from './link-engine.ts';
import type { SyntaxResultCache } from './syntax-result-cache.ts';

import { StartupScanScheduler } from './startup-scan-scheduler.ts';
import { findSyntaxIssues } from './syntax-checks.ts';

/**
How long after a scan could not read a note, because the vault was too busy, that note is scanned again.
*/
export const TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS = 60_000;

/**
Lifecycle dependencies for syntax checks.
*/
export interface SyntaxCheckComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  Opens the results kept from the previous start; nothing is kept when absent or when it resolves to `null`.
  */
  readonly openResultCache?: () => Promise<null | SyntaxResultCache>;
  /**
  Runs the startup scan after Obsidian's indexing, in batches; one of its own when absent.
  */
  readonly scheduler?: StartupScanScheduler;
}

/**
Feeds the engine syntax problems: in continuous mode one read of every note at layout ready, then the text of each
metadata change of a followed note.
*/
export class SyntaxCheckComponent extends ComponentEx {
  private active = false;
  private readonly app: App;
  private readonly changedDuringScan = new Set<string>();
  private readonly engine: LinkEngine;
  private isScanning = false;
  private readonly openResultCache: () => Promise<null | SyntaxResultCache>;
  private resultCachePromise: null | Promise<null | SyntaxResultCache> = null;
  private scanGeneration = 0;
  private readonly scheduler: StartupScanScheduler;
  /**
  The notes a scan could not read, because the vault was too busy, until they are scanned again.
  */
  private readonly timedOutPaths = new Set<string>();
  private timedOutTimer: null | number = null;

  public constructor(params: SyntaxCheckComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.openResultCache = params.openResultCache ?? ((): Promise<null> => Promise.resolve(null));
    this.scheduler = params.scheduler ?? new StartupScanScheduler({ app: params.app });
  }

  /**
  Checks one note now, whatever the check mode; a note unchanged since its kept result is not read, as in the startup
  scan. The results it keeps are written by {@link flushResults}.
  */
  public async check(file: TFile): Promise<void> {
    // An unloaded component opens no store, since nothing would close it.
    if (!this.active) {
      return;
    }
    const resultCache = await this.getResultCache();
    // The component may unload while each await is pending.
    if (this.isInactive()) {
      return;
    }
    const keptIssues = resultCache?.get(file) ?? null;
    if (keptIssues) {
      this.engine.setSyntaxIssues(file.path, keptIssues);
      return;
    }
    const content = await this.app.vault.cachedRead(file);
    if (this.isInactive()) {
      return;
    }
    const issues = findSyntaxIssues(content);
    resultCache?.set(file, issues);
    this.engine.setSyntaxIssues(file.path, issues);
  }

  /**
  Writes the results {@link check} kept since the last write; a check calls it per batch, not per note.
  */
  public async flushResults(): Promise<void> {
    const resultCache = await this.resultCachePromise;
    await resultCache?.flush();
  }

  /**
  Drops every kept result, so the next scan or check reads every note again.
  */
  public async forgetResults(): Promise<void> {
    const resultCache = await this.getResultCache();
    if (!resultCache) {
      return;
    }
    resultCache.clear();
    await resultCache.flush();
  }

  public override onload(): void {
    this.active = true;
    this.register(() => {
      this.active = false;
      this.forgetTimedOutNotes();
      const resultCachePromise = this.resultCachePromise;
      this.resultCachePromise = null;
      invokeAsyncSafely(async () => {
        const resultCache = await resultCachePromise;
        if (!resultCache) {
          return;
        }

        await resultCache.flush();
        resultCache.close();
      });
    });
    // The changed event carries the text it was parsed from, so no read is needed after the initial scan.
    this.registerEvent(this.app.metadataCache.on('changed', (file, data) => {
      // The startup scan is still to come. It reads the note then, unless its kept result matches its mtime and size.
      if (this.scheduler.isAwaitingFirstScan && this.engine.isContinuous('syntax')) {
        return;
      }
      if (this.isScanning) {
        this.changedDuringScan.add(file.path);
      }
      if (!this.engine.isWatched(file.path, 'syntax')) {
        return;
      }
      this.engine.setSyntaxIssues(file.path, findSyntaxIssues(data));
    }));
    this.app.workspace.onLayoutReady(() => {
      this.refresh();
    });
  }

  /**
  Scans the whole vault in continuous mode, after startup or a mode change; a scan already under way ends.
  */
  public refresh(): void {
    this.scanGeneration++;
    this.forgetTimedOutNotes();
    if (!this.engine.isContinuous('syntax')) {
      return;
    }
    const generation = this.scanGeneration;
    invokeAsyncSafely(() => this.scan(generation));
  }

  private forgetTimedOutNotes(): void {
    this.timedOutPaths.clear();
    if (this.timedOutTimer === null) {
      return;
    }
    window.clearTimeout(this.timedOutTimer);
    this.timedOutTimer = null;
  }

  private getResultCache(): Promise<null | SyntaxResultCache> {
    this.resultCachePromise ??= this.openResultCache().catch((error: unknown) => {
      console.warn('Vault Caretaker: the kept syntax results could not be opened, so every note is read.', error);
      return null;
    });
    return this.resultCachePromise;
  }

  private isInactive(): boolean {
    return !this.active;
  }

  /**
  Reads notes one at a time, in the scheduler's batches, so a large vault never holds more than one note's text; a note
  unchanged since the previous start keeps its kept result and is not read.
  */
  private async scan(generation: number): Promise<void> {
    const resultCache = await this.getResultCache();
    const isCancelled = (): boolean => !this.active || this.scanGeneration !== generation || !this.engine.isContinuous('syntax');
    const scannedPaths = new Set<string>();
    this.isScanning = true;
    try {
      const isFinished = await this.scheduler.schedule({
        isCancelled,
        items: () => this.app.vault.getMarkdownFiles(),
        processBatch: async (files, yieldIfDue) => {
          for (const file of files) {
            await yieldIfDue();
            if (isCancelled()) {
              return;
            }
            scannedPaths.add(file.path);
            await this.scanFile(file, resultCache, isCancelled);
          }
          await resultCache?.flush();
        }
      });
      if (isFinished && resultCache) {
        resultCache.prune(scannedPaths);
        await resultCache.flush();
      }
    } finally {
      if (this.scanGeneration === generation) {
        this.isScanning = false;
        this.changedDuringScan.clear();
      }
    }
  }

  private async scanFile(file: TFile, resultCache: null | SyntaxResultCache, isCancelled: () => boolean): Promise<void> {
    if (this.changedDuringScan.has(file.path) || !this.app.vault.getFileByPath(file.path)) {
      return;
    }
    const keptIssues = resultCache?.get(file) ?? null;
    if (keptIssues) {
      this.engine.setSyntaxIssues(file.path, keptIssues);
      return;
    }
    let content: string;
    try {
      content = await retryOnFileSystemTimeout({
        operationFunction: () => this.app.vault.cachedRead(file),
        operationName: `Read ${file.path} to check its syntax`
      });
    } catch (error) {
      if (!isFileSystemTimeoutError(error)) {
        throw error;
      }
      // One note that cannot be read now must not end the scan of the others.
      if (!isCancelled()) {
        this.scanLater(file.path);
      }
      return;
    }
    // The state is read after the read, so an unload while waiting ends the scan before it publishes, and a change while
    // the read was in flight has already published fresher issues.
    if (isCancelled() || this.changedDuringScan.has(file.path)) {
      return;
    }
    const issues = findSyntaxIssues(content);
    resultCache?.set(file, issues);
    this.engine.setSyntaxIssues(file.path, issues);
  }

  private scanLater(path: string): void {
    this.timedOutPaths.add(path);
    this.timedOutTimer ??= window.setTimeout(() => {
      this.timedOutTimer = null;
      const paths = [...this.timedOutPaths];
      this.timedOutPaths.clear();
      invokeAsyncSafely(() => this.scanTimedOutNotes(paths));
    }, TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS);
  }

  private async scanTimedOutNotes(paths: readonly string[]): Promise<void> {
    const generation = this.scanGeneration;
    const isCancelled = (): boolean => !this.active || this.scanGeneration !== generation || !this.engine.isContinuous('syntax');
    const resultCache = await this.getResultCache();
    for (const path of paths) {
      const file = this.app.vault.getFileByPath(path);
      if (file && !isCancelled()) {
        await this.scanFile(file, resultCache, isCancelled);
      }
    }
    await resultCache?.flush();
  }
}
