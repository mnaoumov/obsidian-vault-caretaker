import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  STEP_WATCHDOG_MAX_TICK_IN_MILLISECONDS,
  StepWatchdog
} from './step-watchdog.ts';

const TIMEOUT_IN_MILLISECONDS = 5000;

function never(): Promise<void> {
  return new Promise<void>(() => {
    // A read that never settles.
  });
}

describe('StepWatchdog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createWatchdog(abortController = new AbortController(), timeoutInMilliseconds = TIMEOUT_IN_MILLISECONDS): StepWatchdog {
    const watchdog = new StepWatchdog({ abortSignal: abortController.signal, timeoutInMilliseconds });
    watchdog.start();
    return watchdog;
  }

  it('answers done for a step that settles', async () => {
    const watchdog = createWatchdog();
    expect(await watchdog.run(noopAsync)).toBe('done');
    watchdog.stop();
  });

  it('rejects with the error of a step that throws, and runs the next step', async () => {
    const watchdog = createWatchdog();
    await expect(watchdog.run(() => Promise.reject(new Error('read failed')))).rejects.toThrow('read failed');
    expect(await watchdog.run(noopAsync)).toBe('done');
    watchdog.stop();
  });

  it('gives up a step at most one tick after its limit, and runs the next one', async () => {
    const watchdog = createWatchdog();
    const outcome = watchdog.run(never);
    await vi.advanceTimersByTimeAsync(TIMEOUT_IN_MILLISECONDS - STEP_WATCHDOG_MAX_TICK_IN_MILLISECONDS);
    const onSettled = vi.fn();
    outcome.then(onSettled).catch(onSettled);
    await vi.advanceTimersByTimeAsync(0);
    expect(onSettled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(STEP_WATCHDOG_MAX_TICK_IN_MILLISECONDS);
    expect(await outcome).toBe('timed-out');
    expect(await watchdog.run(noopAsync)).toBe('done');
    watchdog.stop();
  });

  it('keeps the next step running when a step given up settles or fails later', async () => {
    const watchdog = createWatchdog();
    let releaseFirst = noop;
    let failSecond = noop;
    const first = watchdog.run(() =>
      new Promise<void>((resolve) => {
        releaseFirst = resolve;
      })
    );
    await vi.advanceTimersByTimeAsync(TIMEOUT_IN_MILLISECONDS);
    expect(await first).toBe('timed-out');
    const second = watchdog.run(() =>
      new Promise<void>((_resolve, reject) => {
        failSecond = (): void => {
          reject(new Error('late'));
        };
      })
    );
    releaseFirst();
    await vi.advanceTimersByTimeAsync(TIMEOUT_IN_MILLISECONDS);
    expect(await second).toBe('timed-out');
    const third = watchdog.run(never);
    failSecond();
    await vi.advanceTimersByTimeAsync(TIMEOUT_IN_MILLISECONDS);
    expect(await third).toBe('timed-out');
    watchdog.stop();
  });

  it('rejects with an error for a step that throws something else', async () => {
    const watchdog = createWatchdog();
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- A step from another plugin may reject with anything.
    await expect(watchdog.run(() => Promise.reject('read failed'))).rejects.toThrow('read failed');
    watchdog.stop();
  });

  it('gives up the running step when its signal aborts', async () => {
    const abortController = new AbortController();
    const watchdog = createWatchdog(abortController);
    const outcome = watchdog.run(never);
    abortController.abort();
    expect(await outcome).toBe('aborted');
    watchdog.stop();
  });

  it('starts no step once its signal is aborted', async () => {
    const abortController = new AbortController();
    abortController.abort();
    const watchdog = createWatchdog(abortController);
    const step = vi.fn(never);
    expect(await watchdog.run(step)).toBe('aborted');
    expect(step).not.toHaveBeenCalled();
    watchdog.stop();
  });

  it('looks at a short limit as often as the limit itself', async () => {
    const watchdog = createWatchdog(new AbortController(), 50);
    const outcome = watchdog.run(never);
    await vi.advanceTimersByTimeAsync(50);
    expect(await outcome).toBe('timed-out');
    watchdog.stop();
  });

  it('stops ticking once stopped, and can be stopped twice', async () => {
    const abortController = new AbortController();
    const watchdog = createWatchdog(abortController);
    watchdog.stop();
    watchdog.stop();
    expect(vi.getTimerCount()).toBe(0);
    const outcome = watchdog.run(never);
    const onSettled = vi.fn();
    outcome.then(onSettled).catch(onSettled);
    abortController.abort();
    await vi.advanceTimersByTimeAsync(TIMEOUT_IN_MILLISECONDS * 2);
    expect(onSettled).not.toHaveBeenCalled();
  });
});
