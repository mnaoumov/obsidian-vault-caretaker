import { Platform } from 'obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  createDesktopHttpTransport,
  describeNetworkError
} from './desktop-http-transport.ts';
import {
  UrlTimeoutError,
  UrlUnreachableError
} from './url-checker.ts';

interface FakeHeaders {
  readonly location: string | undefined;
}

interface FakeResponse {
  readonly destroy: () => void;
  readonly headers: FakeHeaders;
  readonly statusCode: number | undefined;
}

interface Sent {
  readonly options: unknown;
  readonly protocol: string;
  readonly responseDestroyed: () => boolean;
}

const mocks = vi.hoisted(() => {
  type Mode = 'error' | 'respond' | 'timeout';
  const state = { location: undefined as string | undefined, mode: 'respond' as Mode, sent: [] as Sent[], statusCode: 200 as number | undefined };

  function createRequest(protocol: string, options: unknown, onResponse: (response: FakeResponse) => void): unknown {
    const errorListeners: ((error: Error) => void)[] = [];
    const timeoutListeners: (() => void)[] = [];
    let isResponseDestroyed = false;
    state.sent.push({ options, protocol, responseDestroyed: () => isResponseDestroyed });
    const request = {
      destroy: (error: Error): void => {
        errorListeners[0]?.(error);
      },
      end: (): void => {
        if (state.mode === 'error') {
          errorListeners[0]?.(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }));
        } else if (state.mode === 'respond') {
          onResponse({
            destroy: (): void => {
              isResponseDestroyed = true;
            },
            headers: { location: state.location },
            statusCode: state.statusCode
          });
        } else {
          timeoutListeners[0]?.();
        }
      },
      on: (_event: string, listener: (error: Error) => void): unknown => {
        errorListeners.push(listener);
        return request;
      },
      setTimeout: (_milliseconds: number, callback: () => void): void => {
        timeoutListeners.push(callback);
      }
    };
    return request;
  }

  return { createRequest, state };
});

const { state } = mocks;

function createNodeModule(protocol: string): unknown {
  return { request: (_url: URL, options: unknown, onResponse: (response: unknown) => void): unknown => mocks.createRequest(protocol, options, onResponse) };
}

const NODE_MODULES: Readonly<Record<string, unknown>> = {
  'node:http': createNodeModule('http'),
  'node:https': createNodeModule('https')
};
const REQUEST = { method: 'HEAD', timeoutInMilliseconds: 1000, url: 'https://example.com/a', userAgent: 'agent' } as const;

beforeEach(() => {
  Object.defineProperty(window, 'require', { configurable: true, value: (id: string): unknown => NODE_MODULES[id] });
  state.mode = 'respond';
  state.location = undefined;
  state.sent.length = 0;
  state.statusCode = 200;
});

describe('createDesktopHttpTransport', () => {
  it('sends the method and user agent, reads the status and redirect target, and drops the body', async () => {
    state.statusCode = 301;
    state.location = 'https://example.com/b';
    const transport = createDesktopHttpTransport();
    expect(await transport(REQUEST)).toEqual({ location: 'https://example.com/b', status: 301 });
    expect(state.sent[0]?.protocol).toBe('https');
    expect(state.sent[0]?.options).toMatchObject({ headers: { 'User-Agent': 'agent' }, method: 'HEAD' });
    expect(state.sent[0]?.responseDestroyed()).toBe(true);
  });

  it('uses http for an http address, and reads a missing status and target as 0 and none', async () => {
    state.statusCode = undefined;
    // Built from parts, because a lint fix turns a written insecure address into https.
    const insecureUrl = new URL(REQUEST.url);
    insecureUrl.protocol = 'http';
    expect(await createDesktopHttpTransport()({ ...REQUEST, url: insecureUrl.href })).toEqual({ location: null, status: 0 });
    expect(state.sent[0]?.protocol).toBe('http');
  });

  it('reports a network error and a timeout as unreachable, in words', async () => {
    state.mode = 'error';
    await expect(createDesktopHttpTransport()(REQUEST)).rejects.toThrow(new UrlUnreachableError('The host name does not exist'));
    state.mode = 'timeout';
    await expect(createDesktopHttpTransport()(REQUEST)).rejects.toThrow('The site did not answer in time');
    await expect(createDesktopHttpTransport()(REQUEST)).rejects.toBeInstanceOf(UrlTimeoutError);
  });
});

describe('createDesktopHttpTransport off desktop', () => {
  it('refuses to load Node outside the desktop app', () => {
    const isDesktopApp = Platform.isDesktopApp;
    Object.assign(Platform, { isDesktopApp: false });
    try {
      expect(() => createDesktopHttpTransport()).toThrow('The Node HTTP transport runs only in the desktop app.');
    } finally {
      Object.assign(Platform, { isDesktopApp });
    }
  });
});

describe('describeNetworkError', () => {
  it('names a known code, a certificate problem, an unknown code and no code', () => {
    expect(describeNetworkError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBe('The site refused the connection');
    expect(describeNetworkError(Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' }))).toBe('The site\'s certificate could not be verified (CERT_HAS_EXPIRED)');
    expect(describeNetworkError(Object.assign(new Error('socket hang up'), { code: 'EPIPE' }))).toBe('socket hang up (EPIPE)');
    expect(describeNetworkError(new Error('plain'))).toBe('plain');
  });
});
