import { requestUrl } from 'obsidian';

import type {
  HttpProbeRequest,
  HttpProbeResponse,
  HttpTransport
} from './url-checker.ts';

import {
  UrlTimeoutError,
  UrlUnreachableError
} from './url-checker.ts';

/**
Sends requests through Obsidian's `requestUrl`, which works on every platform and is not limited by CORS. On Android it
hands back a redirect with its `Location` header, as the desktop transport does (seen live on 2026-12-06), so the checker
follows the chain itself. Were a platform to follow redirects on its own, a permanent move would be seen as `ok`.
*/
export function createRequestUrlTransport(): HttpTransport {
  return sendRequest;
}

/**
Reads a header whatever case the platform spelled its name in.
*/
function getHeader(headers: Record<string, string>, name: string): null | string {
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === name) {
      return value;
    }
  }
  return null;
}

async function sendRequest(request: HttpProbeRequest): Promise<HttpProbeResponse> {
  let timer = 0;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      reject(new UrlTimeoutError('The site did not answer in time'));
    }, request.timeoutInMilliseconds);
  });
  try {
    const response = await Promise.race([
      requestUrl({ headers: { 'User-Agent': request.userAgent }, method: request.method, throw: false, url: request.url }),
      timeout
    ]);
    return { location: getHeader(response.headers, 'location'), status: response.status };
  } catch (error) {
    if (error instanceof UrlUnreachableError) {
      throw error;
    }
    throw new UrlUnreachableError(error instanceof Error ? error.message : String(error));
  } finally {
    window.clearTimeout(timer);
  }
}
