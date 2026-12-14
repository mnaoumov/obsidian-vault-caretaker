/**
How long one batch of a whole-vault walk may hold the main thread, in milliseconds.

A quarter of the 200 ms bound past which a typed key visibly lags (`docs/speed-budget.md`), so a batch that runs long
on a slow machine or a link-heavy note still stays inside it.
*/
export const BATCH_TIME_SLICE_IN_MILLISECONDS = 50;

/**
How much a batch that took under half its time slice grows, and what share of the slice counts as fast.
*/
const GROWTH_FACTOR = 2;

/**
Dependencies of {@link AdaptiveBatchSize}.
*/
export interface AdaptiveBatchSizeConstructorParams {
  /**
  The largest batch, and the first one.
  */
  readonly maxSize: number;
  /**
  The clock; `performance.now` by default.
  */
  readonly now?: () => number;
  /**
  How long one batch should take; {@link BATCH_TIME_SLICE_IN_MILLISECONDS} by default.
  */
  readonly targetInMilliseconds?: number;
}

/**
The size of the next batch of a walk, sized from how long the last batch took, so one batch holds the main thread for
about {@link BATCH_TIME_SLICE_IN_MILLISECONDS} whatever one item costs.

The cost of a note varies by two orders of magnitude: resolving its links goes through Obsidian's
`getFirstLinkpathDest`, which on a 37,750-note vault took 2 ms a note, so a fixed batch of 200 notes held the main
thread for 450 ms.
*/
export class AdaptiveBatchSize {
  /**
  How many items the next batch takes.
  */
  public get size(): number {
    return this._size;
  }

  private _size: number;
  private readonly maxSize: number;
  private readonly now: () => number;
  private readonly targetInMilliseconds: number;

  public constructor(params: AdaptiveBatchSizeConstructorParams) {
    this.maxSize = Math.max(1, Math.floor(params.maxSize));
    this._size = this.maxSize;
    this.now = params.now ?? ((): number => performance.now());
    this.targetInMilliseconds = params.targetInMilliseconds ?? BATCH_TIME_SLICE_IN_MILLISECONDS;
  }

  /**
  Runs one batch and sizes the next one from how long it held the main thread: smaller when that ran over the target,
  up to twice as large (never past the largest) when it took under half of it.

  Only the synchronous part is timed, up to the batch's first `await`: that is the part that blocks input. A batch that
  waits for file reads would otherwise count the wait and shrink for nothing.

  @typeParam T - The batch's result.
  @param run - The batch.
  @returns The batch's result.
  */
  public async measure<T>(run: () => Promise<T> | T): Promise<T> {
    const startedAt = this.now();
    const result = run();
    this.record(this.now() - startedAt);
    return await result;
  }

  private record(elapsedInMilliseconds: number): void {
    if (elapsedInMilliseconds > this.targetInMilliseconds) {
      this._size = Math.max(1, Math.floor(this._size * this.targetInMilliseconds / elapsedInMilliseconds));
    } else if (elapsedInMilliseconds < this.targetInMilliseconds / GROWTH_FACTOR) {
      this._size = Math.min(this.maxSize, this._size * GROWTH_FACTOR);
    }
  }
}
