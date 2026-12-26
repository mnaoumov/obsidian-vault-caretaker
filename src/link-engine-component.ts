import type { App } from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { TFile } from 'obsidian';

import type { LinkChange } from './link-model.ts';

import { LinkEngine } from './link-engine.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';

/**
How many vault and metadata events within {@link BURST_WINDOW_IN_MILLISECONDS} make a burst of outside changes, such
as a script or a sync that renames hundreds of files and rewrites their links.
*/
export const BURST_EVENT_COUNT = 20;

/**
The window {@link BURST_EVENT_COUNT} events must fall within to make a burst, in milliseconds.
*/
export const BURST_WINDOW_IN_MILLISECONDS = 1000;

/**
How long the events must be quiet before queued changes are compared, in milliseconds: the end of a burst, or a rename
or delete that no `resolved` event followed.
*/
export const CHANGE_QUIET_IN_MILLISECONDS = 2000;

/**
Lifecycle dependencies for metadata observation.
*/
export interface LinkEngineComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  Runs the startup snapshot after Obsidian's indexing, in batches; one of its own when absent.
  */
  readonly scheduler?: StartupScanScheduler;
}

/**
Owns subscriptions; file operations wait for the resolver to settle.

During a burst of outside changes every event waits in the queue, the `resolved` cycles in between are ignored, and the
queue is compared once, in time-sized slices, after the events have been quiet for {@link CHANGE_QUIET_IN_MILLISECONDS}:
comparing in the middle of a batch claims links as broken that the rest of the batch repairs.
*/
export class LinkEngineComponent extends ComponentEx {
  /**
  How many changes wait to be compared, plus one while a burst lasts and one per sliced comparison running, the engine's own included; zero once
  the engine has caught up with the vault's events.
  */
  public get pendingChangeCount(): number {
    return this.deferred.length + this.pending.length + (this.isInBurst ? 1 : 0) + this.slicedComparisonCount + this.engine.slicedComparisonCount;
  }

  private active = false;
  private readonly app: App;
  /**
  The `changed` and `resolved` changes of the current task, compared together once it ends. Obsidian fires a run of
  `resolve` events in one task, and each comparison asks core for the note's backlinks, which walks every note: compared
  one by one, 100 renames made outside Obsidian held the main thread for 37.8 s in one task of a 37,750-note vault, and
  500 for over 10 minutes. Those slow handlers also spread the events beyond {@link BURST_WINDOW_IN_MILLISECONDS}, so
  the burst that would have queued them was never detected.
  */
  private readonly deferred: LinkChange[] = [];
  private readonly deferredKeys = new Set<string>();
  private deferredTimeoutId: null | number = null;
  private readonly engine: LinkEngine;
  private eventTimes: number[] = [];
  private isInBurst = false;
  private readonly pending: LinkChange[] = [];
  /**
  The `changed` and `resolved` changes already queued, by kind and path. Obsidian re-resolves every note about 33 times
  after 500 renames made outside it in a 37,750-note vault (1.15 million `resolve` events over about an hour), and each
  would otherwise wait in the queue until the burst ends.
  */
  private readonly pendingKeys = new Set<string>();
  /**
  When the queued changes count as quiet, on the `performance.now` clock; each event of a burst moves it.
  */
  private quietAt = 0;
  private quietTimeoutId: null | number = null;
  private readonly scheduler: StartupScanScheduler;
  private slicedComparisonCount = 0;

  public constructor(params: LinkEngineComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.scheduler = params.scheduler ?? new StartupScanScheduler({ app: params.app });
  }

  public override onload(): void {
    this.active = true;
    this.register(() => {
      this.active = false;
      this.takeDeferred();
      this.takePending();
      this.eventTimes.length = 0;
      this.isInBurst = false;
      this.clearQuietTimer();
    });
    // First, so the engine never resolves a link against Obsidian's file lists as they were before the change.
    const invalidateLinkResolution = (): void => {
      this.engine.invalidateLinkResolution();
    };
    this.registerEvent(this.app.vault.on('create', invalidateLinkResolution));
    this.registerEvent(this.app.vault.on('delete', invalidateLinkResolution));
    this.registerEvent(this.app.vault.on('rename', invalidateLinkResolution));
    this.app.workspace.onLayoutReady(() => {
      if (this.active) {
        invokeAsyncSafely(() => this.engine.initializeInBatches(this.scheduler));
      }
    });
    this.registerEvent(this.app.metadataCache.on('changed', (file) => {
      this.changed({ kind: 'changed', path: file.path });
    }));
    this.registerEvent(this.app.metadataCache.on('resolve', (file) => {
      this.changed({ kind: 'resolved', path: file.path });
    }));
    this.registerEvent(this.app.metadataCache.on('resolved', () => {
      // In a burst, a resolved cycle settles only part of the batch.
      if (this.isInBurst) {
        return;
      }
      this.clearQuietTimer();
      this.engine.updateMany(this.takePending());
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      if (file instanceof TFile) {
        this.queue({ kind: 'rename', oldPath, path: file.path });
      }
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      if (file instanceof TFile) {
        this.queue({ kind: 'delete', path: file.path });
      }
    }));
  }

  /**
  Starts the quiet time over. The timer is armed once and compares times when it fires, because a burst can hold tens of
  thousands of events, and a timer cleared and set for each took 19.5 s of one start.
  */
  private armQuietTimer(): void {
    this.quietAt = performance.now() + CHANGE_QUIET_IN_MILLISECONDS;
    if (this.quietTimeoutId === null) {
      this.startQuietTimer(CHANGE_QUIET_IN_MILLISECONDS);
    }
  }

  private changed(change: LinkChange): void {
    // The engine's snapshot is still to come and reads the note as it is then.
    if (!this.engine.isInitialized) {
      return;
    }
    this.recordEvent();
    if (this.isInBurst || this.pending.length > 0) {
      // A `changed` or `resolved` change only names a path to judge again, so a second one of a queued path adds nothing.
      const key = `${change.kind}\n${change.path}`;
      if (!this.pendingKeys.has(key)) {
        this.pendingKeys.add(key);
        this.pending.push(change);
      }
      if (this.isInBurst) {
        this.armQuietTimer();
      }
      return;
    }
    const key = `${change.kind}\n${change.path}`;
    if (this.deferredKeys.has(key)) {
      return;
    }
    this.deferredKeys.add(key);
    this.deferred.push(change);
    this.deferredTimeoutId ??= window.setTimeout(() => {
      this.deferredTimeoutId = null;
      this.flushDeferred();
    }, 0);
  }

  private clearQuietTimer(): void {
    if (this.quietTimeoutId === null) {
      return;
    }

    window.clearTimeout(this.quietTimeoutId);
    this.quietTimeoutId = null;
  }

  private flushDeferred(): void {
    // The timer is armed only with a change deferred, and taking the deferred changes clears it.
    const changes = this.takeDeferred();
    // A burst that began in the same task, or a file operation waiting for its resolved event, takes them in its queue.
    if (this.isInBurst || this.pending.length > 0) {
      this.queueDeferred(changes);
      return;
    }
    this.engine.updateMany(changes);
  }

  private flushQuiet(): void {
    const wasInBurst = this.isInBurst;
    this.isInBurst = false;
    this.eventTimes.length = 0;
    // The timer is armed only with a change queued, and a resolved event that takes the queue clears it.
    const changes = this.takePending();
    if (wasInBurst) {
      this.slicedComparisonCount++;
      invokeAsyncSafely(async () => {
        try {
          await this.engine.updateManyInSlices(changes);
          // A delete event missed or still queued by Obsidian leaves rows of a note that is gone.
          this.engine.dropVanishedSources();
        } finally {
          this.slicedComparisonCount--;
        }
      });
      return;
    }
    this.engine.updateMany(changes);
  }

  private queue(change: LinkChange): void {
    if (!this.engine.isInitialized) {
      return;
    }
    this.recordEvent();
    // The changes of this task came before the file operation, so they are compared before it.
    this.queueDeferred(this.takeDeferred());
    this.pending.push(change);
    // A rename or delete that no resolved event follows is compared once the events are quiet, not at the next edit.
    this.armQuietTimer();
  }

  private queueDeferred(changes: readonly LinkChange[]): void {
    for (const change of changes) {
      const key = `${change.kind}\n${change.path}`;
      if (this.pendingKeys.has(key)) {
        continue;
      }
      this.pendingKeys.add(key);
      this.pending.push(change);
    }
  }

  private recordEvent(): void {
    if (this.isInBurst) {
      return;
    }
    const now = Date.now();
    const cutoff = now - BURST_WINDOW_IN_MILLISECONDS;
    this.eventTimes = this.eventTimes.filter((time) => time >= cutoff);
    this.eventTimes.push(now);
    if (this.eventTimes.length < BURST_EVENT_COUNT) {
      return;
    }

    this.isInBurst = true;
    this.armQuietTimer();
  }

  private startQuietTimer(delayInMilliseconds: number): void {
    this.quietTimeoutId = window.setTimeout(() => {
      this.quietTimeoutId = null;
      const remaining = this.quietAt - performance.now();
      if (remaining > 0) {
        this.startQuietTimer(Math.ceil(remaining));
        return;
      }
      this.flushQuiet();
    }, delayInMilliseconds);
  }

  private takeDeferred(): LinkChange[] {
    if (this.deferredTimeoutId !== null) {
      window.clearTimeout(this.deferredTimeoutId);
      this.deferredTimeoutId = null;
    }
    this.deferredKeys.clear();
    return this.deferred.splice(0);
  }

  private takePending(): LinkChange[] {
    this.pendingKeys.clear();
    return this.pending.splice(0);
  }
}
