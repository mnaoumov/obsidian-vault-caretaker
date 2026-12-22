import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App,
  TFile
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { PluginNoticeMode } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import { retryOnFileSystemTimeout } from '@mnaoumov/obsidian-lib/file-system-timeout';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { Platform } from 'obsidian';

import type { ExternalUrl } from './external-urls.ts';
import type {
  ExternalUrlEntry,
  LinkEngine
} from './link-engine.ts';
import type {
  HttpTransport,
  ReportableUrlStatus,
  UrlCheckerCheckAllOptions,
  UrlCheckResult
} from './url-checker.ts';

import { findExternalUrls } from './external-urls.ts';
import { ProblemSeverity } from './problem-severity.ts';
import { createRequestUrlTransport } from './request-url-transport.ts';
import {
  getSkipReason,
  UrlChecker
} from './url-checker.ts';
import { isVanishedNoteFailure } from './vanished-note.ts';

/**
Collaborators of the web address check.
*/
export interface ExternalUrlCheckComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  readonly getSettings: () => ExternalUrlCheckSettings;
  /**
  The pause between two requests to the same host.

  @default `500`
  */
  readonly hostGapInMilliseconds?: number;
  readonly pluginNoticeComponent: PluginNoticeComponent;
  /**
  Sends the requests; the platform's own transport when omitted.
  */
  readonly transport?: HttpTransport;
  readonly userAgent: string;
}

/**
The settings of the web address check, read when a check starts and whenever its rows are placed again.
*/
export interface ExternalUrlCheckSettings {
  readonly isEnabled: boolean;
  readonly options: UrlCheckerCheckAllOptions;
  readonly severities: Readonly<Record<ReportableUrlStatus, ProblemSeverity>>;
}

/**
Asks the sites behind the web addresses in the checked notes whether each address still opens, only when a check
command runs and the setting is on. Between checks no request is sent: when a note listing an address problem
changes, its rows are placed again from the answers already known.
*/
export class ExternalUrlCheckComponent extends ComponentEx {
  private readonly checker: UrlChecker;
  private readonly params: ExternalUrlCheckComponentConstructorParams;

  private get app(): App {
    return this.params.app;
  }

  public constructor(params: ExternalUrlCheckComponentConstructorParams) {
    super();
    this.params = params;
    this.checker = new UrlChecker({
      transport: params.transport ?? createPlatformTransport(),
      userAgent: params.userAgent,
      ...(params.hostGapInMilliseconds !== undefined && { hostGapInMilliseconds: params.hostGapInMilliseconds })
    });
  }

  /**
  Checks the web addresses of the given notes, when the setting is on, with a progress notice that can cancel it.

  @param notes - The notes in the checked scope.
  @param abortSignal - Ends the check when the plugin unloads.
  @returns `false` when the plugin unloaded during the check. Cancelling from the notice still lists what was checked.
  */
  public async checkNotes(notes: readonly TFile[], abortSignal: AbortSignal): Promise<boolean> {
    const settings = this.params.getSettings();
    if (!settings.isEnabled) {
      return true;
    }
    const urlsByNote = new Map<string, readonly ExternalUrl[]>();
    for (const note of notes) {
      let content: string;
      try {
        content = await this.params.app.vault.cachedRead(note);
      } catch (error) {
        // A note deleted or moved while the check runs has no addresses left to judge at its path.
        if (isVanishedNoteFailure(this.params.app, note, error)) {
          continue;
        }
        throw error;
      }
      urlsByNote.set(note.path, findExternalUrls(content));
    }
    const abortController = new AbortController();
    function onAbort(): void {
      abortController.abort();
    }
    abortSignal.addEventListener('abort', onAbort);
    let progress = 'Checking web addresses...';
    const notice = this.params.pluginNoticeComponent.showNoticeAfterDelay({ abortController, content: () => progress, mode: PluginNoticeMode.Separate });
    try {
      const results = await this.checker.checkAll([...urlsByNote.values()].flat().map((url) => url.url), settings.options, {
        abortSignal: abortController.signal,
        onChecked: (checkedCount, totalCount, url) => {
          progress = `Checking web address ${String(checkedCount)} of ${String(totalCount)} - ${url}`;
          notice.setContent(progress);
        }
      });
      if (abortSignal.aborted) {
        return false;
      }
      for (const [path, urls] of urlsByNote) {
        this.publish(path, urls, (url) => results.get(url) ?? this.checker.getLastResult(url));
      }
      return true;
    } finally {
      notice.dispose();
      abortSignal.removeEventListener('abort', onAbort);
    }
  }

  public override onload(): void {
    // The changed event carries the text it was parsed from, so placing the rows again needs no read and no request.
    this.registerEvent(this.app.metadataCache.on('changed', (file, data) => {
      if (this.params.engine.getProblems(file.path).some((problem) => problem.externalUrl)) {
        this.publishKnown(file.path, data);
      }
    }));
  }

  /**
  Applies changed settings to the rows already listed: a severity, the ignore list, or the check turned off.
  */
  public refreshAll(): void {
    if (!this.params.getSettings().isEnabled) {
      this.params.engine.clearExternalUrlProblems();
      return;
    }
    invokeAsyncSafely(async () => {
      for (const path of this.params.engine.getExternalUrlSourcePaths()) {
        const file = this.app.vault.getFileByPath(path);
        if (!file) {
          continue;
        }
        const content = await retryOnFileSystemTimeout({
          operationFunction: () => this.app.vault.cachedRead(file),
          operationName: `Read ${path} to place its web address problems`
        });
        this.publishKnown(path, content);
      }
    });
  }

  private publish(path: string, urls: readonly ExternalUrl[], getResult: (url: string) => null | UrlCheckResult): void {
    const { options, severities } = this.params.getSettings();
    const entries: ExternalUrlEntry[] = [];
    for (const { position, url } of urls) {
      const skipReason = getSkipReason(url, options.ignorePatterns);
      const result: null | UrlCheckResult = skipReason === null ? getResult(url) : { detail: skipReason, movedTo: null, status: 'not-checked' };
      if (!result || result.status === 'ok') {
        continue;
      }
      const severity = severities[result.status];
      if (severity === ProblemSeverity.Off) {
        continue;
      }
      entries.push({
        finding: { detail: result.detail, movedTo: result.movedTo, status: result.status, url },
        position
      });
    }
    this.params.engine.setExternalUrlProblems(path, entries);
  }

  /**
  Places a note's rows again from the answers already known; an address not asked yet waits for the next check.
  */
  private publishKnown(path: string, content: string): void {
    this.publish(path, findExternalUrls(content), (url) => this.checker.getLastResult(url));
  }
}

/**
Node on desktop, where redirects can be followed by hand; Obsidian's `requestUrl` everywhere else.
*/
function createPlatformTransport(): HttpTransport {
  let transportPromise: null | Promise<HttpTransport> = null;
  return async (request) => {
    transportPromise ??= Platform.isDesktopApp
      ? import('./desktop-http-transport.ts').then((desktopTransport) => desktopTransport.createDesktopHttpTransport())
      : Promise.resolve(createRequestUrlTransport());
    const transport = await transportPromise;
    return await transport(request);
  };
}
