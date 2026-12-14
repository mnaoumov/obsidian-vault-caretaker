import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  describe,
  expect,
  it
} from 'vitest';

import { AdaptiveBatchSize } from './adaptive-batch-size.ts';

interface FakeClock {
  readonly advance: (milliseconds: number) => void;
  readonly now: () => number;
}

function createClock(): FakeClock {
  let time = 0;
  return {
    advance(milliseconds: number): void {
      time += milliseconds;
    },
    now(): number {
      return time;
    }
  };
}

describe('AdaptiveBatchSize', () => {
  it('starts at the largest size', () => {
    expect(new AdaptiveBatchSize({ maxSize: 200 }).size).toBe(200);
  });

  it('shrinks the next batch in proportion when one holds the main thread past the target', async () => {
    const clock = createClock();
    const batchSize = new AdaptiveBatchSize({ maxSize: 200, now: (): number => clock.now(), targetInMilliseconds: 50 });
    await batchSize.measure(() => {
      clock.advance(400);
    });
    expect(batchSize.size).toBe(25);
  });

  it('never shrinks below one item', async () => {
    const clock = createClock();
    const batchSize = new AdaptiveBatchSize({ maxSize: 10, now: (): number => clock.now(), targetInMilliseconds: 50 });
    await batchSize.measure(() => {
      clock.advance(10_000);
    });
    expect(batchSize.size).toBe(1);
  });

  it('doubles a fast batch, up to the largest size, and keeps one between half the target and the target', async () => {
    const clock = createClock();
    const batchSize = new AdaptiveBatchSize({ maxSize: 200, now: (): number => clock.now(), targetInMilliseconds: 50 });
    await batchSize.measure(() => {
      clock.advance(800);
    });
    expect(batchSize.size).toBe(12);
    await batchSize.measure(() => {
      clock.advance(40);
    });
    expect(batchSize.size).toBe(12);
    await batchSize.measure(() => {
      clock.advance(10);
    });
    expect(batchSize.size).toBe(24);
    for (let index = 0; index < 5; index++) {
      await batchSize.measure(() => {
        clock.advance(1);
      });
    }
    expect(batchSize.size).toBe(200);
  });

  it('times only the synchronous part of a batch, not the wait after its first await', async () => {
    const clock = createClock();
    const batchSize = new AdaptiveBatchSize({ maxSize: 200, now: (): number => clock.now(), targetInMilliseconds: 50 });
    const result = await batchSize.measure(async () => {
      clock.advance(10);
      await noopAsync();
      clock.advance(1000);
      return 'done';
    });
    expect(result).toBe('done');
    expect(batchSize.size).toBe(200);
  });
});
