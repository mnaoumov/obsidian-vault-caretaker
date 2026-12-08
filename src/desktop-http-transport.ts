import type {
  IncomingMessage,
  request as requestHttp
} from 'node:http';
import type { request as requestHttps } from 'node:https';

import { Platform } from 'obsidian';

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
The part of `node:http` or `node:https` the transport reads.
*/
interface NodeRequestModule<Request> {
  readonly request: Request;
}

/**
What each Node network error code means, in words a user can act on.
*/
const ERROR_DESCRIPTIONS: Readonly<Record<string, string>> = {
  EAI_AGAIN: 'The host name could not be looked up',
  ECONNREFUSED: 'The site refused the connection',
  ECONNRESET: 'The connection was reset',
  EHOSTUNREACH: 'The host cannot be reached from this network',
  ENETUNREACH: 'The network cannot be reached',
  ENOTFOUND: 'The host name does not exist',
  ETIMEDOUT: 'The site did not answer in time'
};

/**
Sends requests with Node, on desktop only. Redirects are not followed here: the checker follows them itself, so it can
tell a permanent move from a temporary one. The answer's body is never read.

`node:http` and `node:https` are loaded through the renderer's `require()`, behind `Platform.isDesktopApp`, rather than
imported: a static import is read wherever the bundle runs, and the bundler keeps a dynamic `import()` of a Node module
native, which the renderer cannot load.
*/
export function createDesktopHttpTransport(): HttpTransport {
  if (!Platform.isDesktopApp) {
    throw new Error('The Node HTTP transport runs only in the desktop app.');
  }
  // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- Node's require() lives on the main window, which another window may lack.
  const http = window.require('node:http') as NodeRequestModule<typeof requestHttp>;
  // eslint-disable-next-line obsidian-dev-toolkit/prefer-active-window -- Node's require() lives on the main window, which another window may lack.
  const https = window.require('node:https') as NodeRequestModule<typeof requestHttps>;
  return (request) => sendRequest(request, new URL(request.url).protocol === 'http:' ? http.request : https.request);
}

/**
Names a network error: its known meaning, a certificate problem, or Node's own message.
*/
export function describeNetworkError(error: NodeJS.ErrnoException): string {
  const code = error.code ?? '';
  const known = ERROR_DESCRIPTIONS[code];
  if (known !== undefined) {
    return known;
  }
  if (/CERT|SSL|TLS/u.test(code)) {
    return `The site's certificate could not be verified (${code})`;
  }
  return code ? `${error.message} (${code})` : error.message;
}

function sendRequest(request: HttpProbeRequest, send: typeof requestHttp | typeof requestHttps): Promise<HttpProbeResponse> {
  return new Promise((resolve, reject) => {
    const clientRequest = send(new URL(request.url), { headers: { 'Accept': '*/*', 'User-Agent': request.userAgent }, method: request.method }, (response: IncomingMessage) => {
      resolve({ location: response.headers.location ?? null, status: response.statusCode ?? 0 });
      response.destroy();
    });
    clientRequest.setTimeout(request.timeoutInMilliseconds, () => {
      clientRequest.destroy(Object.assign(new Error('Timed out'), { code: 'ETIMEDOUT' }));
    });
    clientRequest.on('error', (error: NodeJS.ErrnoException) => {
      const ErrorClass = error.code === 'ETIMEDOUT' ? UrlTimeoutError : UrlUnreachableError;
      reject(new ErrorClass(describeNetworkError(error)));
    });
    clientRequest.end();
  });
}
