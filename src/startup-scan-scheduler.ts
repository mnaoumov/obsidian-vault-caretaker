import type { App } from 'obsidian';

import { ensureMetadataCacheReady } from '@mnaoumov/obsidian-lib/metadata-cache';
import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';

import {
  AdaptiveBatchSize,
  BATCH_TIME_SLICE_IN_MILLISECONDS
} from './adaptive-batch-size.ts';

/**
The most notes one batch of a whole-vault scan judges before it gives the main thread back; a batch that holds the
main thread longer than its time slice (`BATCH_TIME_SLICE_IN_MILLISECONDS`) makes the next one smaller.
*/
export const STARTUP_SCAN_BATCH_SIZE = 200;

/**
Dependencies of the scheduler; the defaults wait on the real metadata cache and the real event loop.
*/
export interface StartupScanSchedulerConstructorParams {
  readonly app: App;
  readonly batchSize?: number;
  /**
  The clock that sizes the batches; `performance.now` by default.
  */
  readonly now?: () => number;
  /**
  Resolves once Obsidian is not indexing; read before every batch, so a scan pauses while Obsidian indexes again.
  */
  readonly waitForMetadataCache?: () => Promise<void>;
  /**
  Gives the main thread back between batches, so rendering and input run; a `MessageChannel` message by default, never a
  zero-delay timer, which Chromium holds back at least 4 ms once timers nest.
  */
  readonly yieldToEventLoop?: () => Promise<void>;
}

/**
One whole-vault scan, walked in batches.
*/
export interface StartupScanSchedulerScheduleParams<T> {
  /**
  Read before each batch; a cancelled scan ends without judging its next batch.
  */
  readonly isCancelled: () => boolean;
  /**
  The items to walk, read once the metadata cache is ready, so a file indexed late is included.
  */
  readonly items: () => readonly T[];
  /**
  Walks one batch. A batch that awaits per item calls `yieldIfDue` between its items: the batch size is measured only
  up to the batch's first `await`, so the rest of an asynchronous batch is not counted, and 200 notes judged through
  Obsidian's attachment-path functions held the main thread for 0.2-0.5 s on the owner's vault.
  */
  readonly processBatch: (batch: readonly T[], yieldIfDue: () => Promise<void>) => Promise<void> | void;
}

/**
Runs the plugin's whole-vault scans one after another, after Obsidian's indexing, in bounded batches.

At start, Obsidian indexes the vault and other plugins build their own indexes. A scan that ran beside them, in one
synchronous pass over every note, held the main thread and the memory of the whole vault at once.
*/
export class StartupScanScheduler {
  /**
  Whether no scan has started yet, so the first one still waits for Obsidian's indexing. A scan lists its items after
  that wait and reads each note as it is, so until then a check whose scan is still to come needs to do nothing for a
  changed note: judging every note Obsidian indexes took 133 s of the time the scans were waiting for.
  */
  public get isAwaitingFirstScan(): boolean {
    return this._isAwaitingFirstScan;
  }

  /**
  How many queued tasks have not ended yet, the running one included; `0` once every queued scan has ended.
  */
  public get pendingTaskCount(): number {
    return this._pendingTaskCount;
  }

  private _isAwaitingFirstScan = true;
  private _pendingTaskCount = 0;
  private readonly batchSize: number;
  private readonly now: (() => number) | undefined;
  private tail: Promise<void> = noopAsync();
  private readonly waitForMetadataCache: () => Promise<void>;
  private readonly yieldToEventLoop: () => Promise<void>;

  public constructor(params: StartupScanSchedulerConstructorParams) {
    const { app } = params;
    this.batchSize = Math.max(1, params.batchSize ?? STARTUP_SCAN_BATCH_SIZE);
    this.now = params.now;
    this.waitForMetadataCache = params.waitForMetadataCache ?? ((): Promise<void> => ensureMetadataCacheReady(app));
    this.yieldToEventLoop = params.yieldToEventLoop ?? yieldToEventLoop;
  }

  /**
  Runs a task once every task queued before it has ended, failures included.

  @typeParam T - The task's result.
  @returns The task's own result.
  */
  public enqueue<T>(task: () => Promise<T>): Promise<T> {
    this._pendingTaskCount++;
    const run = this.tail.then(task).finally(() => {
      this._pendingTaskCount--;
    });
    this.tail = run.then(noop).catch(noop);
    return run;
  }

  /**
  Queues a whole-vault scan behind the ones already queued.

  @typeParam T - The items the scan walks.
  @returns Whether the scan reached its end; `false` when it was cancelled.
  */
  public schedule<T>(params: StartupScanSchedulerScheduleParams<T>): Promise<boolean> {
    return this.enqueue(async (): Promise<boolean> => {
      await this.waitForMetadataCache();
      this._isAwaitingFirstScan = false;
      if (params.isCancelled()) {
        return false;
      }
      const items = params.items();
      const batchSize = new AdaptiveBatchSize({ maxSize: this.batchSize, ...(this.now && { now: this.now }) });
      const now = this.now ?? ((): number => performance.now());
      let sliceStartedAt = now();
      function restartSlice(): void {
        sliceStartedAt = now();
      }
      // Gives the main thread back once it has been held for a time slice since the last yield.
      const yieldIfDue = async (): Promise<void> => {
        if (now() - sliceStartedAt < BATCH_TIME_SLICE_IN_MILLISECONDS) {
          return;
        }
        await this.yieldToEventLoop();
        restartSlice();
      };
      for (let start = 0; start < items.length;) {
        if (start > 0) {
          await this.yieldToEventLoop();
          await this.waitForMetadataCache();
          restartSlice();
        }
        if (params.isCancelled()) {
          return false;
        }
        const batch = items.slice(start, start + batchSize.size);
        start += batch.length;
        await batchSize.measure(() => params.processBatch(batch, yieldIfDue));
      }
      return !params.isCancelled();
    });
  }
}
