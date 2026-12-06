import type { RequestUrlParam } from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { createRequestUrlTransport } from './request-url-transport.ts';
import { UrlTimeoutError } from './url-checker.ts';

const state = vi.hoisted(() => ({ handler: (_parameter: RequestUrlParam): Promise<unknown> => Promise.resolve({}), params: [] as RequestUrlParam[] }));

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl: (parameter: RequestUrlParam): Promise<unknown> => {
    state.params.push(parameter);
    return state.handler(parameter);
  }
}));

const REQUEST = { method: 'GET', timeoutInMilliseconds: 1000, url: 'https://example.com/a', userAgent: 'agent' } as const;

beforeEach(() => {
  state.params.length = 0;
});

describe('createRequestUrlTransport', () => {
  it('asks without throwing on an error status, and reads the redirect target whatever its case', async () => {
    state.handler = (): Promise<unknown> => Promise.resolve({ headers: { 'Content-Type': 'text/html', 'Location': 'https://example.com/b' }, status: 301 });
    expect(await createRequestUrlTransport()(REQUEST)).toEqual({ location: 'https://example.com/b', status: 301 });
    expect(state.params[0]).toEqual({ headers: { 'User-Agent': 'agent' }, method: 'GET', throw: false, url: 'https://example.com/a' });
    state.handler = (): Promise<unknown> => Promise.resolve({ headers: {}, status: 404 });
    expect(await createRequestUrlTransport()(REQUEST)).toEqual({ location: null, status: 404 });
  });

  it('reports a failed request as unreachable', async () => {
    state.handler = (): Promise<unknown> => Promise.reject(new Error('net::ERR_NAME_NOT_RESOLVED'));
    await expect(createRequestUrlTransport()(REQUEST)).rejects.toThrow('net::ERR_NAME_NOT_RESOLVED');

    // The platform may reject with a value that is not an Error.
    state.handler = (): Promise<unknown> => Promise.reject(castTo<Error>('offline'));
    await expect(createRequestUrlTransport()(REQUEST)).rejects.toThrow('offline');
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    try {
      state.handler = (): Promise<unknown> =>
        new Promise(() => {
          // Never answers.
        });
      const result = expect(createRequestUrlTransport()(REQUEST)).rejects.toBeInstanceOf(UrlTimeoutError);
      await vi.advanceTimersByTimeAsync(1000);
      await result;
    } finally {
      vi.useRealTimers();
    }
  });
});
