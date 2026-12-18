import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it
} from 'vitest';

import { StartupScanScheduler } from './startup-scan-scheduler.ts';

interface Gate {
  readonly open: () => void;
  readonly promise: Promise<void>;
}

function createGate(): Gate {
  const resolvers: (() => void)[] = [];
  const promise = new Promise<void>((resolve) => {
    resolvers.push(resolve);
  });
  function open(): void {
    for (const resolve of resolvers) {
      resolve();
    }
  }
  return { open, promise };
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

describe('StartupScanScheduler', () => {
  it('waits for the metadata cache before reading the items or judging anything', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const indexing = createGate();
    const events: string[] = [];
    const scheduler = new StartupScanScheduler({ app, waitForMetadataCache: (): Promise<void> => indexing.promise, yieldToEventLoop: (): Promise<void> => noopAsync() });
    const scan = scheduler.schedule({
      isCancelled: () => false,
      items: () => {
        events.push('items');
        return ['A.md'];
      },
      processBatch: (batch) => {
        events.push(...batch);
      }
    });
    await settle();
    expect(events).toEqual([]);
    indexing.open();
    expect(await scan).toBe(true);
    expect(events).toEqual(['items', 'A.md']);
  });

  it('walks the items in bounded batches, yielding and waiting for the metadata cache again between them', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const events: string[] = [];
    const scheduler = new StartupScanScheduler({
      app,
      batchSize: 2,
      waitForMetadataCache: (): Promise<void> => {
        events.push('wait');
        return noopAsync();
      },
      yieldToEventLoop: (): Promise<void> => {
        events.push('yield');
        return noopAsync();
      }
    });
    expect(
      await scheduler.schedule({
        isCancelled: () => false,
        items: () => ['A', 'B', 'C', 'D', 'E'],
        processBatch: (batch) => {
          events.push(batch.join(''));
        }
      })
    ).toBe(true);
    expect(events).toEqual(['wait', 'AB', 'yield', 'wait', 'CD', 'yield', 'wait', 'E']);
  });

  it('lets an asynchronous batch yield once it has held the main thread for a time slice', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const events: string[] = [];
    let clock = 0;
    const scheduler = new StartupScanScheduler({
      app,
      batchSize: 10,
      now: (): number => clock,
      waitForMetadataCache: (): Promise<void> => noopAsync(),
      yieldToEventLoop: (): Promise<void> => {
        events.push('yield');
        return noopAsync();
      }
    });
    expect(
      await scheduler.schedule({
        isCancelled: () => false,
        items: () => ['A', 'B', 'C', 'D', 'E'],
        processBatch: async (batch, yieldIfDue) => {
          for (const item of batch) {
            await yieldIfDue();
            await noopAsync();
            // Each item costs 20 ms after the batch's first await, which the batch size does not see.
            clock += 20;
            events.push(item);
          }
        }
      })
    ).toBe(true);
    expect(events).toEqual(['A', 'B', 'C', 'yield', 'D', 'E']);
  });

  it('runs scans one after another, even when one fails', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const firstBatch = createGate();
    const events: string[] = [];
    const scheduler = new StartupScanScheduler({ app, waitForMetadataCache: (): Promise<void> => noopAsync(), yieldToEventLoop: (): Promise<void> => noopAsync() });
    const first = scheduler.schedule({
      isCancelled: () => false,
      items: () => ['first'],
      processBatch: async () => {
        events.push('first started');
        await firstBatch.promise;
        events.push('first ended');
        throw new Error('first failed');
      }
    });
    const second = scheduler.schedule({
      isCancelled: () => false,
      items: () => ['second'],
      processBatch: () => {
        events.push('second');
      }
    });
    const third = scheduler.enqueue(() => {
      events.push('third');
      return Promise.resolve(3);
    });
    await settle();
    expect(events).toEqual(['first started']);
    firstBatch.open();
    await expect(first).rejects.toThrow('first failed');
    expect(await second).toBe(true);
    expect(await third).toBe(3);
    expect(events).toEqual(['first started', 'first ended', 'second', 'third']);
  });

  it('ends a cancelled scan before its next batch', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const batches: string[] = [];
    let isCancelled = false;
    const scheduler = new StartupScanScheduler({ app, batchSize: 1, waitForMetadataCache: (): Promise<void> => noopAsync(), yieldToEventLoop: (): Promise<void> => noopAsync() });
    expect(
      await scheduler.schedule({
        isCancelled: () => isCancelled,
        items: () => ['A', 'B', 'C'],
        processBatch: (batch) => {
          batches.push(...batch);
          isCancelled = true;
        }
      })
    ).toBe(false);
    expect(batches).toEqual(['A']);
    isCancelled = true;
    expect(await scheduler.schedule({ isCancelled: () => isCancelled, items: () => ['D'], processBatch: () => undefined })).toBe(false);
  });

  it('counts the tasks that have not ended, failed ones included', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const gate = createGate();
    const scheduler = new StartupScanScheduler({ app, waitForMetadataCache: (): Promise<void> => noopAsync(), yieldToEventLoop: (): Promise<void> => noopAsync() });
    expect(scheduler.pendingTaskCount).toBe(0);
    const first = scheduler.enqueue(async () => {
      await gate.promise;
      throw new Error('failed');
    });
    const second = scheduler.schedule({ isCancelled: () => false, items: () => ['A'], processBatch: () => undefined });
    expect(scheduler.pendingTaskCount).toBe(2);
    gate.open();
    await expect(first).rejects.toThrow('failed');
    expect(await second).toBe(true);
    expect(scheduler.pendingTaskCount).toBe(0);
  });

  it('yields to the event loop by default', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const batches: string[] = [];
    const scheduler = new StartupScanScheduler({ app, batchSize: 1, waitForMetadataCache: (): Promise<void> => noopAsync() });
    expect(
      await scheduler.schedule({
        isCancelled: () => false,
        items: () => ['A', 'B'],
        processBatch: (batch) => {
          batches.push(...batch);
        }
      })
    ).toBe(true);
    expect(batches).toEqual(['A', 'B']);
  });

  it('makes the next batch smaller when one holds the main thread past the time slice', async () => {
    const app = App.createConfigured__().asOriginalType__();
    let time = 0;
    const batchSizes: number[] = [];
    const scheduler = new StartupScanScheduler({
      app,
      batchSize: 8,
      now: (): number => time,
      waitForMetadataCache: (): Promise<void> => noopAsync(),
      yieldToEventLoop: (): Promise<void> => noopAsync()
    });
    expect(
      await scheduler.schedule({
        isCancelled: () => false,
        items: () => Array.from({ length: 20 }, (_, index) => String(index)),
        processBatch: (batch) => {
          batchSizes.push(batch.length);
          // Each item holds the main thread for 25 ms, so a time slice of 50 ms fits two.
          time += batch.length * 25;
        }
      })
    ).toBe(true);
    expect(batchSizes).toEqual([8, 2, 2, 2, 2, 2, 2]);
  });
});
