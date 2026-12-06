import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  HttpProbeRequest,
  HttpProbeResponse,
  UrlCheckerCheckAllOptions
} from './url-checker.ts';

import {
  classifyStatus,
  getSkipReason,
  isIgnoredByPattern,
  isLocalHost,
  UrlChecker,
  UrlTimeoutError,
  UrlUnreachableError
} from './url-checker.ts';

const OPTIONS: UrlCheckerCheckAllOptions = { cacheDurationInMilliseconds: 1000, ignorePatterns: [], timeoutInMilliseconds: 5000 };

type Answer = Error | HttpProbeResponse;

interface CheckerFixture {
  readonly checker: UrlChecker;
  readonly delay: ReturnType<typeof vi.fn>;
  readonly requests: HttpProbeRequest[];
}

interface TransportFixture {
  readonly requests: HttpProbeRequest[];
  readonly transport: (request: HttpProbeRequest) => Promise<HttpProbeResponse>;
}

function createChecker(answers: Record<string, Answer>, now = (): number => 0): CheckerFixture {
  const { requests, transport } = createTransport(answers);
  const delay = vi.fn(async (): Promise<void> => {
    await noopAsync();
  });
  return { checker: new UrlChecker({ delay, now, transport, userAgent: 'test-agent' }), delay, requests };
}

/**
Answers each request from a table keyed by method and address, recording every request.
*/
function createTransport(answers: Record<string, Answer>): TransportFixture {
  const requests: HttpProbeRequest[] = [];
  return {
    requests,
    transport: async (request): Promise<HttpProbeResponse> => {
      requests.push(request);
      await noopAsync();
      const answer = answers[`${request.method} ${request.url}`] ?? answers[request.url] ?? { location: null, status: 200 };
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    }
  };
}

describe('classifyStatus', () => {
  it('names every class of answer', () => {
    expect(classifyStatus(200, 'https://a.com/x', null).status).toBe('ok');
    expect(classifyStatus(404, 'https://a.com/x', null).status).toBe('gone');
    expect(classifyStatus(410, 'https://a.com/x', null).status).toBe('gone');
    expect(classifyStatus(401, 'https://a.com/x', null).status).toBe('needs-login');
    expect(classifyStatus(403, 'https://a.com/x', null).detail).toContain('sign-in');
    expect(classifyStatus(429, 'https://a.com/x', null).status).toBe('not-checked');
    expect(classifyStatus(500, 'https://a.com/x', null)).toEqual({ detail: 'HTTP 500', movedTo: null, status: 'site-error' });
  });

  it('reports a permanent move, keeps the fragment, and ignores a trailing slash', () => {
    expect(classifyStatus(200, 'https://a.com/x#part', 'https://b.com/y')).toEqual({ detail: 'Redirects permanently to https://b.com/y#part', movedTo: 'https://b.com/y#part', status: 'moved' });
    expect(classifyStatus(200, 'https://a.com/x', 'https://b.com/y#own').movedTo).toBe('https://b.com/y#own');
    expect(classifyStatus(200, 'https://a.com/docs', 'https://a.com/docs/').status).toBe('ok');
  });
});

describe('getSkipReason', () => {
  it('skips what is not a public web address, and what the ignore list names', () => {
    expect(getSkipReason('not a url', [])).toBe('Not a valid web address');
    expect(getSkipReason('ftp://example.com/a', [])).toContain('Only http and https');
    expect(getSkipReason('http://localhost:8080/a', [])).toContain('local or private');
    expect(getSkipReason('https://docs.example.com/a', ['example.com'])).toBe('On the ignore list');
    expect(getSkipReason('https://example.com/a', ['other.com'])).toBeNull();
  });
});

describe('isLocalHost', () => {
  it.each([
    'localhost',
    'app.localhost',
    'printer.local',
    'nas.lan',
    'intranet',
    '10.1.2.3',
    '127.0.0.1',
    '0.0.0.0',
    '169.254.1.1',
    '172.16.0.1',
    '172.31.9.9',
    '192.168.1.1',
    '100.64.0.1',
    '100.127.255.1',
    '[::1]',
    'fd12::1',
    'fe80::1'
  ])('treats %s as local', (host) => {
    expect(isLocalHost(host)).toBe(true);
  });

  it.each(['example.com', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:db8::1'])('treats %s as public', (host) => {
    expect(isLocalHost(host)).toBe(false);
  });
});

describe('isIgnoredByPattern', () => {
  it('matches a host and its subdomains, with * inside a name', () => {
    expect(isIgnoredByPattern('https://docs.example.com/a', 'example.com')).toBe(true);
    expect(isIgnoredByPattern('https://example.com/a', '*.example.com')).toBe(true);
    expect(isIgnoredByPattern('https://notexample.com/a', 'example.com')).toBe(false);
    expect(isIgnoredByPattern('https://git.corp.net/a', 'git.*.net')).toBe(true);
  });

  it('matches an address exactly, or everything under it with *', () => {
    expect(isIgnoredByPattern('https://example.com', 'https://example.com/')).toBe(true);
    expect(isIgnoredByPattern('https://example.com/a/b', 'https://example.com/a')).toBe(false);
    expect(isIgnoredByPattern('https://example.com/a/b', 'https://example.com/a/*')).toBe(true);
    expect(isIgnoredByPattern('https://example.com/a', 'not a url://x')).toBe(false);
  });

  it('never matches an empty line or an invalid address', () => {
    expect(isIgnoredByPattern('https://example.com/a', '  ')).toBe(false);
    expect(isIgnoredByPattern('not a url', 'example.com')).toBe(false);
  });
});

describe('UrlChecker', () => {
  it('asks HEAD first, then GET when HEAD does not answer well, sending the user agent and timeout', async () => {
    const { checker, requests } = createChecker({ 'GET https://a.com/x': { location: null, status: 200 }, 'HEAD https://a.com/x': { location: null, status: 405 } });
    const results = await checker.checkAll(['https://a.com/x'], OPTIONS);
    expect(results.get('https://a.com/x')?.status).toBe('ok');
    expect(requests.map((request) => request.method)).toEqual(['HEAD', 'GET']);
    expect(requests[0]).toMatchObject({ timeoutInMilliseconds: 5000, userAgent: 'test-agent' });
  });

  it('follows redirects: a chain of permanent ones is a move, a temporary one is not', async () => {
    const { checker } = createChecker({
      'https://a.com/login': { location: 'https://a.com/end', status: 301 },
      'https://a.com/new': { location: 'https://b.com/final', status: 308 },
      'https://a.com/old': { location: '/new', status: 301 },
      'https://a.com/temp': { location: 'https://a.com/login', status: 302 }
    });
    const results = await checker.checkAll(['https://a.com/old', 'https://a.com/temp'], OPTIONS);
    expect(results.get('https://a.com/old')).toMatchObject({ movedTo: 'https://b.com/final', status: 'moved' });
    expect(results.get('https://a.com/temp')?.status).toBe('ok');
  });

  it('reports an invalid redirect target, too many redirects and a redirect with no target', async () => {
    const { checker } = createChecker({
      'https://a.com/bad': { location: 'http://[bad', status: 301 },
      'https://a.com/empty': { location: null, status: 304 },
      'https://a.com/loop': { location: 'https://a.com/loop', status: 302 }
    });
    const results = await checker.checkAll(['https://a.com/bad', 'https://a.com/loop', 'https://a.com/empty'], OPTIONS);
    expect(results.get('https://a.com/bad')?.detail).toContain('invalid address');
    expect(results.get('https://a.com/loop')?.detail).toBe('More than 10 redirects');
    expect(results.get('https://a.com/empty')?.status).toBe('site-error');
  });

  it('reports no answer as unreachable, whatever the transport threw', async () => {
    const { checker } = createChecker({ 'https://a.com/x': new UrlUnreachableError('The host name does not exist') });
    const results = await checker.checkAll(['https://a.com/x'], OPTIONS);
    expect(results.get('https://a.com/x')).toEqual({ detail: 'The host name does not exist', movedTo: null, status: 'unreachable' });
    const thrower = new UrlChecker({
      transport: async (): Promise<HttpProbeResponse> => {
        await noopAsync();
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- A transport may throw anything.
        throw 'boom';
      },
      userAgent: 'test-agent'
    });
    const thrown = await thrower.checkAll(['https://a.com/x'], OPTIONS);
    expect(thrown.get('https://a.com/x')?.detail).toBe('boom');
  });

  it('asks GET when HEAD gets no answer, as Android does for an error status with no body', async () => {
    const { checker, requests } = createChecker({ 'GET https://a.com/x': { location: null, status: 404 }, 'HEAD https://a.com/x': new UrlUnreachableError('Request Failed. IOException Stream closed') });
    const results = await checker.checkAll(['https://a.com/x'], OPTIONS);
    expect(results.get('https://a.com/x')?.status).toBe('gone');
    expect(requests.map((request) => request.method)).toEqual(['HEAD', 'GET']);
  });

  it('does not ask GET after a HEAD timeout, which would only wait as long again', async () => {
    const { checker, requests } = createChecker({ 'HEAD https://a.com/x': new UrlTimeoutError('The site did not answer in time') });
    const results = await checker.checkAll(['https://a.com/x'], OPTIONS);
    expect(results.get('https://a.com/x')).toEqual({ detail: 'The site did not answer in time', movedTo: null, status: 'unreachable' });
    expect(requests.map((request) => request.method)).toEqual(['HEAD']);
  });

  it('asks each address once, pauses between requests to one host, and reuses answers until they expire', async () => {
    let now = 0;
    const { checker, delay, requests } = createChecker({}, () => now);
    const onChecked = vi.fn();
    await checker.checkAll(['https://a.com/1', 'https://a.com/2', 'https://a.com/1', 'https://b.com/1', 'http://localhost/x'], OPTIONS, { onChecked });
    expect(requests.map((request) => request.url).sort()).toEqual(['https://a.com/1', 'https://a.com/2', 'https://b.com/1']);
    expect(delay).toHaveBeenCalledTimes(1);
    expect(onChecked).toHaveBeenLastCalledWith(3, 3, expect.any(String));
    now = 999;
    await checker.checkAll(['https://a.com/1'], OPTIONS);
    expect(requests).toHaveLength(3);
    now = 1000;
    await checker.checkAll(['https://a.com/1'], OPTIONS);
    expect(requests).toHaveLength(4);
    expect(checker.getLastResult('https://a.com/1')?.status).toBe('ok');
    expect(checker.getLastResult('https://never.com/')).toBeNull();
    checker.clearCache();
    expect(checker.getLastResult('https://a.com/1')).toBeNull();
  });

  it('stops asking once cancelled', async () => {
    const { checker, requests } = createChecker({});
    const abortController = new AbortController();
    abortController.abort();
    const results = await checker.checkAll(['https://a.com/1'], OPTIONS, { abortSignal: abortController.signal });
    expect(results.size).toBe(0);
    expect(requests).toEqual([]);
  });

  it('waits between requests to one host with a real timer by default', async () => {
    vi.useFakeTimers();
    try {
      const { transport } = createTransport({});
      const checker = new UrlChecker({ hostGapInMilliseconds: 100, maxConcurrentHosts: 1, transport, userAgent: 'test-agent' });
      const run = checker.checkAll(['https://a.com/1', 'https://a.com/2'], OPTIONS);
      await vi.runAllTimersAsync();
      const results = await run;
      expect(results.size).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
