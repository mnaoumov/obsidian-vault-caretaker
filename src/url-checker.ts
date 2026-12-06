/**
What checking a web address found. Only an answer from the site itself says an address is gone; every other class
labels why the check could not tell, so a link that needs a VPN or a sign-in is never reported as broken.
*/
export type UrlStatus = 'gone' | 'moved' | 'needs-login' | 'not-checked' | 'ok' | 'site-error' | 'unreachable';

/**
The statuses a check can report, in the order the settings list them.
*/
export const REPORTABLE_URL_STATUSES = ['gone', 'moved', 'needs-login', 'site-error', 'unreachable', 'not-checked'] as const satisfies readonly UrlStatus[];

/**
A status a problem can have; an address that opens is never one.
*/
export type ReportableUrlStatus = typeof REPORTABLE_URL_STATUSES[number];

/**
How each status is named in the Problems view and the settings.
*/
export const URL_STATUS_LABELS: Readonly<Record<UrlStatus, string>> = {
  'gone': 'Gone',
  'moved': 'Moved',
  'needs-login': 'Needs sign-in',
  'not-checked': 'Not checked',
  'ok': 'Opens',
  'site-error': 'Site error',
  'unreachable': 'Unreachable'
};

/**
One request the checker sends. Only the status and the redirect target are read; no page is downloaded.
*/
export interface HttpProbeRequest {
  readonly method: 'GET' | 'HEAD';
  readonly timeoutInMilliseconds: number;
  readonly url: string;
  readonly userAgent: string;
}

/**
What the checker reads from an answer.
*/
export interface HttpProbeResponse {
  /**
  The `Location` header of a redirect, or `null`. A transport that follows redirects itself returns the final answer.
  */
  readonly location: null | string;
  readonly status: number;
}

/**
Sends one request. Throws {@link UrlUnreachableError} when no answer came: a host name that does not resolve, a refused
or reset connection, a certificate that does not verify, or the timeout.
*/
export type HttpTransport = (request: HttpProbeRequest) => Promise<HttpProbeResponse>;

/**
How a check runs, read from the settings when it starts.
*/
export interface UrlCheckerCheckAllOptions {
  /**
  How long an answer is reused before the address is asked again; `0` asks every time.
  */
  readonly cacheDurationInMilliseconds: number;
  /**
  Host names and addresses not to check. See {@link isIgnoredByPattern}.
  */
  readonly ignorePatterns: readonly string[];
  readonly timeoutInMilliseconds: number;
}

/**
The checker's collaborators. The timing ones exist for tests.
*/
export interface UrlCheckerConstructorParams {
  readonly delay?: (milliseconds: number) => Promise<void>;
  /**
  The pause between two requests to the same host.

  @default `500`
  */
  readonly hostGapInMilliseconds?: number;
  /**
  How many hosts are asked at once; each host is asked one request at a time.

  @default `4`
  */
  readonly maxConcurrentHosts?: number;
  readonly now?: () => number;
  readonly transport: HttpTransport;
  readonly userAgent: string;
}

/**
Progress and cancellation of one {@link UrlChecker.checkAll} run.
*/
export interface UrlCheckProgress {
  readonly abortSignal?: AbortSignal;
  /**
  Told after each address that needed a request.
  */
  readonly onChecked?: (checkedCount: number, totalCount: number, url: string) => void;
}

/**
What one address was found to be.
*/
export interface UrlCheckResult {
  /**
  Why, in a sentence: the HTTP status, the network error, or why it was not checked.
  */
  readonly detail: string;
  /**
  Where a permanent redirect leads, keeping the original fragment; `null` unless the status is `moved`.
  */
  readonly movedTo: null | string;
  readonly status: UrlStatus;
}

interface CacheEntry {
  readonly checkedAt: number;
  readonly result: UrlCheckResult;
}

/**
No answer came from the site; the message says why.
*/
export class UrlUnreachableError extends Error {
  public override name = 'UrlUnreachableError';
}

/**
The site did not answer within the timeout. A second request would only wait as long again.
*/
export class UrlTimeoutError extends UrlUnreachableError {
  public override name = 'UrlTimeoutError';
}

const DEFAULT_HOST_GAP_IN_MILLISECONDS = 500;
const DEFAULT_MAX_CONCURRENT_HOSTS = 4;
const MAX_REDIRECTS = 10;
const HTTP_FIRST_SUCCESS = 200;
const HTTP_FIRST_REDIRECT = 300;
const HTTP_FIRST_CLIENT_ERROR = 400;
const HTTP_MOVED_PERMANENTLY = 301;
const HTTP_PERMANENT_REDIRECT = 308;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_PROXY_AUTHENTICATION_REQUIRED = 407;
const HTTP_GONE = 410;
const GONE_STATUSES = new Set([HTTP_GONE, HTTP_NOT_FOUND]);
const SIGN_IN_STATUSES = new Set([HTTP_FORBIDDEN, HTTP_PROXY_AUTHENTICATION_REQUIRED, HTTP_UNAUTHORIZED]);
const LOCAL_HOST_SUFFIXES = ['.home.arpa', '.internal', '.lan', '.local', '.localhost'];
/**
The IPv4 ranges of this device and of private networks: 0/8, 10/8, 127/8, 169.254/16 (link-local), 172.16/12, 192.168/16
and 100.64/10 (carrier-grade NAT, which Tailscale uses).
*/
const PRIVATE_IPV4_PATTERN = /^(?:(?:0|10|127)\.\d{1,3}|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}$/u;
const IPV4_PATTERN = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/u;
const PRIVATE_IPV6_PATTERN = /^(?:::1?|f[cd][\da-f]*:.*|fe[89ab][\da-f]*:.*)$/u;

/**
Checks web addresses politely: each host one request at a time with a pause between them, a few hosts at once, `HEAD`
first and `GET` only when `HEAD` does not answer well. Answers are kept in memory and reused until they expire.
*/
export class UrlChecker {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly delay: (milliseconds: number) => Promise<void>;
  private readonly hostGapInMilliseconds: number;
  private readonly maxConcurrentHosts: number;
  private readonly now: () => number;
  private readonly transport: HttpTransport;
  private readonly userAgent: string;

  public constructor(params: UrlCheckerConstructorParams) {
    this.delay = params.delay ?? ((milliseconds): Promise<void> =>
      new Promise((resolve) => {
        window.setTimeout(resolve, milliseconds);
      }));
    this.hostGapInMilliseconds = params.hostGapInMilliseconds ?? DEFAULT_HOST_GAP_IN_MILLISECONDS;
    this.maxConcurrentHosts = params.maxConcurrentHosts ?? DEFAULT_MAX_CONCURRENT_HOSTS;
    this.now = params.now ?? Date.now;
    this.transport = params.transport;
    this.userAgent = params.userAgent;
  }

  /**
  Checks each distinct address once, reusing answers that have not expired.

  @returns The result of every address given, except those left unchecked because the run was cancelled.
  */
  public async checkAll(urls: readonly string[], options: UrlCheckerCheckAllOptions, progress: UrlCheckProgress = {}): Promise<Map<string, UrlCheckResult>> {
    const results = new Map<string, UrlCheckResult>();
    const byHost = new Map<string, string[]>();
    for (const url of new Set(urls)) {
      const skipReason = getSkipReason(url, options.ignorePatterns);
      if (skipReason !== null) {
        results.set(url, { detail: skipReason, movedTo: null, status: 'not-checked' });
        continue;
      }
      const cached = this.cache.get(url);
      if (cached && this.now() - cached.checkedAt < options.cacheDurationInMilliseconds) {
        results.set(url, cached.result);
        continue;
      }
      const host = new URL(url).host;
      byHost.set(host, [...(byHost.get(host) ?? []), url]);
    }
    const hostQueues = [...byHost.values()];
    const totalCount = hostQueues.reduce((count, queue) => count + queue.length, 0);
    let checkedCount = 0;
    let nextHostIndex = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const queue = hostQueues[nextHostIndex++];
        if (queue === undefined) {
          return;
        }
        for (const [index, url] of queue.entries()) {
          if (progress.abortSignal?.aborted) {
            return;
          }
          if (index > 0) {
            await this.delay(this.hostGapInMilliseconds);
          }
          const result = await this.probe(url, options.timeoutInMilliseconds);
          this.cache.set(url, { checkedAt: this.now(), result });
          results.set(url, result);
          checkedCount++;
          progress.onChecked?.(checkedCount, totalCount, url);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.maxConcurrentHosts, hostQueues.length) }, worker));
    return results;
  }

  /**
  Forgets every answer, so the next check asks every site again.
  */
  public clearCache(): void {
    this.cache.clear();
  }

  /**
  The last answer for an address, however old, or `null` when it was never asked.
  */
  public getLastResult(url: string): null | UrlCheckResult {
    return this.cache.get(url)?.result ?? null;
  }

  /**
  Many sites refuse or mishandle HEAD, so only a GET answer counts against an address. A HEAD that gets no answer at all
  is asked again as GET too: Android's `requestUrl` fails a HEAD whose answer is an error status with an empty body
  (`IOException Stream closed`), where GET gets the status. Only a timeout is not asked again.
  */
  private async askHeadThenGet(url: string, timeoutInMilliseconds: number): Promise<HttpProbeResponse> {
    try {
      const response = await this.transport({ method: 'HEAD', timeoutInMilliseconds, url, userAgent: this.userAgent });
      if (response.status >= HTTP_FIRST_SUCCESS && response.status < HTTP_FIRST_CLIENT_ERROR) {
        return response;
      }
    } catch (error) {
      if (error instanceof UrlTimeoutError) {
        throw error;
      }
    }
    return await this.transport({ method: 'GET', timeoutInMilliseconds, url, userAgent: this.userAgent });
  }

  private async probe(url: string, timeoutInMilliseconds: number): Promise<UrlCheckResult> {
    let current = url;
    let movedTo: null | string = null;
    let isPermanentSoFar = true;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let response: HttpProbeResponse;
      try {
        response = await this.askHeadThenGet(current, timeoutInMilliseconds);
      } catch (error) {
        return { detail: error instanceof Error ? error.message : String(error), movedTo: null, status: 'unreachable' };
      }
      if (response.status >= HTTP_FIRST_REDIRECT && response.status < HTTP_FIRST_CLIENT_ERROR && response.location !== null) {
        let next: string;
        try {
          next = new URL(response.location, current).href;
        } catch {
          return { detail: `HTTP ${String(response.status)} redirects to an invalid address`, movedTo: null, status: 'site-error' };
        }
        isPermanentSoFar &&= response.status === HTTP_MOVED_PERMANENTLY || response.status === HTTP_PERMANENT_REDIRECT;
        if (isPermanentSoFar) {
          movedTo = next;
        }
        current = next;
        continue;
      }
      return classifyStatus(response.status, url, movedTo);
    }
    return { detail: `More than ${String(MAX_REDIRECTS)} redirects`, movedTo: null, status: 'site-error' };
  }
}

/**
Classifies the final answer of a site.

@param status - The HTTP status of the last answer.
@param url - The address as written in the note.
@param movedTo - Where the permanent redirects at the start of the chain lead, or `null`.
*/
export function classifyStatus(status: number, url: string, movedTo: null | string): UrlCheckResult {
  const http = `HTTP ${String(status)}`;
  if (status >= HTTP_FIRST_SUCCESS && status < HTTP_FIRST_REDIRECT) {
    if (movedTo !== null && !isSameAddress(url, movedTo)) {
      const target = keepFragment(url, movedTo);
      return { detail: `Redirects permanently to ${target}`, movedTo: target, status: 'moved' };
    }
    return { detail: http, movedTo: null, status: 'ok' };
  }
  if (GONE_STATUSES.has(status)) {
    return { detail: `${http}: the site says the page does not exist`, movedTo: null, status: 'gone' };
  }
  if (SIGN_IN_STATUSES.has(status)) {
    return { detail: `${http}: the site asks for a sign-in, or refuses automated checks`, movedTo: null, status: 'needs-login' };
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return { detail: `${http}: the site limited the requests, so check it again later`, movedTo: null, status: 'not-checked' };
  }
  return { detail: http, movedTo: null, status: 'site-error' };
}

/**
Why an address is not checked, or `null` when it is: an address that is not `http` or `https`, one only a local or
private network can open, or one on the ignore list.
*/
export function getSkipReason(url: string, ignorePatterns: readonly string[]): null | string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'Not a valid web address';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Only http and https addresses are checked';
  }
  if (isLocalHost(parsed.hostname)) {
    return 'A local or private address, which only its own network can open';
  }
  if (ignorePatterns.some((pattern) => isIgnoredByPattern(url, pattern))) {
    return 'On the ignore list';
  }
  return null;
}

/**
Whether an address matches one line of the ignore list.

A line holding `://` is an address: it matches that address exactly, and `*` stands for any text, so
`https://example.com/private/*` matches everything under that folder. Any other line is a host name: it matches that host
and every subdomain, and `*` stands for part of a name, so `example.com` also matches `docs.example.com`.
*/
export function isIgnoredByPattern(url: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (trimmed.includes('://')) {
    return trimmed.includes('*') ? new RegExp(`^${trimmed.split('*').map((part) => escapeRegExp(part)).join('.*')}$`, 'iu').test(parsed.href) : normalizeUrl(trimmed) === parsed.href;
  }
  const hostPattern = trimmed.toLowerCase().replace(/^\*\./u, '');
  return new RegExp(String.raw`^(?:.+\.)?${hostPattern.split('*').map((part) => escapeRegExp(part)).join('[^.]*')}$`, 'u').test(parsed.hostname.toLowerCase());
}

/**
Whether a host name or IP address belongs to this device or a private network.
*/
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replaceAll(/^\[|\]$/gu, '');
  if (host === 'localhost' || LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }
  if (host.includes(':')) {
    return PRIVATE_IPV6_PATTERN.test(host);
  }
  if (IPV4_PATTERN.test(host)) {
    return PRIVATE_IPV4_PATTERN.test(host);
  }
  // A one-word name such as `intranet` only resolves inside its own network.
  return !host.includes('.');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
Whether two addresses differ only in a trailing slash, which sites add and remove by redirect all the time.
*/
function isSameAddress(left: string, right: string): boolean {
  return toComparableAddress(left) === toComparableAddress(right);
}

/**
A redirect never carries the fragment, so the one written in the note is kept.
*/
function keepFragment(url: string, target: string): string {
  const hash = /#.*$/u.exec(url)?.[0] ?? '';
  return hash && !target.includes('#') ? `${target}${hash}` : target;
}

function normalizeUrl(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

function toComparableAddress(url: string): string {
  return normalizeUrl(url).replace(/#.*$/u, '').replace(/\/(?=$|\?)/u, '');
}
