import type {
  App,
  TAbstractFile
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { watchPluginApi } from '@mnaoumov/obsidian-lib/plugin/plugin-api';
import {
  invokeAsyncSafely,
  sleep
} from '@mnaoumov/typescript-lib/async';
import {
  debounce,
  TFile
} from 'obsidian';

import type {
  AdvancedMetadataCacheHtmlApi,
  HtmlDiagnostic,
  HtmlRange
} from './advanced-metadata-cache.ts';
import type { LinkEngine } from './link-engine.ts';

import {
  ADVANCED_METADATA_CACHE_HTML_API_VERSION_RANGE,
  ADVANCED_METADATA_CACHE_PLUGIN_ID
} from './advanced-metadata-cache.ts';
import {
  findMissingHtmlResources,
  getHtmlResourceDependencyNames,
  getHtmlResourceRanges,
  isHtmlResourceDependency
} from './html-resources.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';

/**
How long the first re-query of an edited note waits; each later one waits twice as long.
*/
const PENDING_EDIT_FIRST_DELAY_IN_MILLISECONDS = 250;

/**
How much longer each re-query of an edited note waits than the one before.
*/
const PENDING_EDIT_BACKOFF_FACTOR = 2;

/**
How many times an edited note is re-queried while the provider still answers `null` for it.
*/
const PENDING_EDIT_MAX_RETRIES = 5;

/**
How long a burst of file creations, deletions and renames is let settle before the resource tags are resolved again.
*/
const RESOLVE_AGAIN_DELAY_IN_MILLISECONDS = 300;

/**
Lifecycle dependencies for HTML checks.
*/
export interface HtmlCheckComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  Whether the HTML check is on; while it is off, no note is asked about and nothing is listed. Read at every scan and
  change.

  @default `() => true`
  */
  readonly isEnabled?: () => boolean;
  readonly onStatusChanged: () => void;
  /**
  Runs the startup scan after Obsidian's indexing and the scans queued before it, in batches; one of its own when absent.
  */
  readonly scheduler?: StartupScanScheduler;
}

/**
What the provider answered for one note: its diagnostics and its HTML resource tags.
*/
/**
A file's name, as {@link TFile} splits it.
*/
type FileNameParts = Pick<TFile, 'basename' | 'extension' | 'name'>;

interface HtmlNoteAnswer {
  readonly diagnostics: readonly HtmlDiagnostic[];
  readonly resourceRanges: readonly HtmlRange[];
}

/**
Feeds the engine HTML problems from `Advanced Metadata Cache`'s shared HTML index.

Nothing here parses Markdown or HTML: the provider keeps one persisted index of each note's HTML candidates and judges
them through Obsidian's own sanitizer. One query per note at layout ready, then one per metadata change. The `src` of
each resource tag the provider indexed (`<img>`, `<audio>`, `<video>`, `<source>`) is resolved here as the reading view
resolves it, and resolved again when a file whose name a tag names is created, deleted or renamed, so a missing file is
reported and an added one clears it; the other notes are left alone. While the provider is missing, or answers `null` because its opt-in `HTML` module is off, the status
says the vault was not checked, so an empty list never reads as a clean vault.
*/
export class HtmlCheckComponent extends ComponentEx {
  /**
  A sentence for the Problems view while HTML is not fully checked, or `null` once it is.
  */
  public get statusMessage(): null | string {
    if (!this.isEnabled()) {
      return null;
    }
    if (!this.api) {
      return 'HTML is not checked: it needs the Advanced Metadata Cache plugin, 2.5.0 or later, with its HTML module turned on.';
    }
    if (this.isScanning) {
      return 'Checking HTML in the vault…';
    }
    if (this.uncheckedPaths.size > 0) {
      return `HTML is not checked in ${String(this.uncheckedPaths.size)} note(s): turn on the HTML module in Advanced Metadata Cache, or wait for it to index them.`;
    }
    return null;
  }

  private abortController = new AbortController();
  /**
  The last answer of each note that holds a resource tag, kept to resolve its tags again when files change.
  */
  private readonly answers = new Map<string, HtmlNoteAnswer>();
  private api: AdvancedMetadataCacheHtmlApi | null = null;
  private readonly app: App;
  /**
  The notes changed before the first scan started. The scan asks about them, but the provider may still answer `null`
  for one edited last, so those are asked about again after the scan.
  */
  private readonly changedBeforeScan = new Set<string>();
  private readonly changedDuringScan = new Set<string>();
  /**
  The file names each kept answer's resource tags name, which decide whose tags a file event can change.
  */
  private readonly dependencyNames = new Map<string, ReadonlySet<string>>();
  private readonly engine: LinkEngine;
  private readonly isEnabled: () => boolean;
  private isScanning = false;
  private readonly onStatusChanged: () => void;
  private readonly resolveAgainDebounced = debounce(
    (): void => {
      this.resolveAgain();
    },
    RESOLVE_AGAIN_DELAY_IN_MILLISECONDS,
    true
  );

  /**
  The notes whose kept answers the next resolve-again publishes.
  */
  private readonly resolveAgainPaths = new Set<string>();
  private readonly scheduler: StartupScanScheduler;
  /**
  Whether the next resolve-again publishes every kept answer: a folder was deleted or renamed, which moves files
  whose names nobody tracks.
  */
  private shouldResolveAllAgain = false;
  private readonly uncheckedPaths = new Set<string>();

  public constructor(params: HtmlCheckComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.isEnabled = params.isEnabled ?? ((): boolean => true);
    this.onStatusChanged = params.onStatusChanged;
    this.scheduler = params.scheduler ?? new StartupScanScheduler({ app: params.app });
  }

  /**
  Checks one note now, whatever the check mode; without the provider there is nothing to ask, and the status says so.
  */
  public async check(path: string): Promise<void> {
    if (!this.isEnabled()) {
      return;
    }
    const api = this.api;
    if (!api) {
      return;
    }
    const signal = this.abortController.signal;
    const answer = await query(api, path);
    if (!signal.aborted) {
      this.publish(path, answer);
    }
  }

  public override onload(): void {
    const ref = watchPluginApi<AdvancedMetadataCacheHtmlApi>({
      apiVersionRange: ADVANCED_METADATA_CACHE_HTML_API_VERSION_RANGE,
      app: this.app,
      component: this,
      pluginId: ADVANCED_METADATA_CACHE_PLUGIN_ID
    });
    const connect = (): void => {
      this.connect(ref.value);
    };
    ref.on('change', connect);
    this.register(() => {
      ref.off('change', connect);
      this.abortController.abort();
      this.resolveAgainDebounced.cancel();
    });
    this.registerEvent(this.app.metadataCache.on('changed', (file) => {
      if (this.scheduler.isAwaitingFirstScan && this.engine.isContinuous('html')) {
        this.changedBeforeScan.add(file.path);
        return;
      }
      if (this.isScanning) {
        this.changedDuringScan.add(file.path);
      }
      if (!this.isEnabled() || !this.engine.isWatched(file.path, 'html')) {
        return;
      }
      invokeAsyncSafely(() => this.refresh(file.path, this.abortController.signal));
    }));
    this.registerEvent(this.app.vault.on('create', (file) => {
      // A new folder holds nothing yet; each file put in it has its own event.
      if (file instanceof TFile) {
        this.scheduleResolveAgain(file);
      }
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => {
      this.forgetAnswer(file.path);
      this.scheduleResolveAgain(file);
      if (this.uncheckedPaths.delete(file.path)) {
        this.onStatusChanged();
      }
    }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      const answer = this.answers.get(oldPath);
      const names = this.dependencyNames.get(oldPath);
      if (answer && names) {
        this.forgetAnswer(oldPath);
        this.answers.set(file.path, answer);
        this.dependencyNames.set(file.path, names);
        // Its relative `src` values now resolve from another folder.
        this.resolveAgainPaths.add(file.path);
      }
      this.scheduleResolveAgain(file, getFileNameParts(oldPath));
      if (this.uncheckedPaths.delete(oldPath)) {
        this.uncheckedPaths.add(file.path);
      }
    }));
    connect();
  }

  /**
  Starts over under the current check mode and level.
  */
  public refreshAll(): void {
    this.connect(this.api);
  }

  /**
  Asks again, a few times and ever later, about notes the provider had no answer for yet, in one pass per attempt rather
  than a timer per note, since a start can change every note of the vault.
  */
  private async askAgain(api: AdvancedMetadataCacheHtmlApi, unansweredPaths: readonly string[], signal: AbortSignal): Promise<void> {
    let paths = unansweredPaths;
    let delay = PENDING_EDIT_FIRST_DELAY_IN_MILLISECONDS;
    for (let attempt = 0; attempt < PENDING_EDIT_MAX_RETRIES && paths.length > 0; attempt++) {
      await sleep({ abortSignal: signal, milliseconds: delay });
      delay *= PENDING_EDIT_BACKOFF_FACTOR;
      const attemptPaths = paths;
      const isFinished = await this.scheduler.schedule({
        isCancelled: () => signal.aborted,
        items: () => attemptPaths,
        processBatch: async (batch, yieldIfDue) => {
          for (const path of batch) {
            await yieldIfDue();
            const answer = await query(api, path);
            if (signal.aborted) {
              return;
            }
            if (answer !== null && this.app.vault.getFileByPath(path)) {
              this.publish(path, answer);
            }
          }
        }
      });
      if (!isFinished) {
        return;
      }
      // A later change, a rename or a delete may have settled a note too.
      paths = paths.filter((path) => this.uncheckedPaths.has(path));
      if (paths.length < attemptPaths.length) {
        this.onStatusChanged();
      }
    }
  }

  private connect(api: AdvancedMetadataCacheHtmlApi | null): void {
    this.abortController.abort();
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    this.api = api;
    this.uncheckedPaths.clear();
    this.answers.clear();
    this.dependencyNames.clear();
    this.resolveAgainPaths.clear();
    this.shouldResolveAllAgain = false;
    this.resolveAgainDebounced.cancel();
    this.changedDuringScan.clear();
    const shouldScan = api !== null && this.isEnabled() && this.engine.isContinuous('html');
    this.isScanning = shouldScan;
    this.engine.clearHtmlDiagnostics();
    this.onStatusChanged();
    if (!shouldScan) {
      return;
    }
    this.app.workspace.onLayoutReady(() => {
      invokeAsyncSafely(() => this.scan(api, signal));
    });
  }

  private forgetAnswer(path: string): void {
    this.answers.delete(path);
    this.dependencyNames.delete(path);
    this.resolveAgainPaths.delete(path);
  }

  private publish(path: string, answer: HtmlNoteAnswer | null): void {
    if (answer === null) {
      this.forgetAnswer(path);
      this.uncheckedPaths.add(path);
      return;
    }
    this.uncheckedPaths.delete(path);
    if (answer.resourceRanges.length > 0) {
      this.answers.set(path, answer);
      this.dependencyNames.set(path, getHtmlResourceDependencyNames(answer.resourceRanges));
    } else {
      this.forgetAnswer(path);
    }
    this.publishAnswer(path, answer);
  }

  private publishAnswer(path: string, answer: HtmlNoteAnswer): void {
    this.engine.setHtmlDiagnostics(path, [
      ...answer.diagnostics,
      ...findMissingHtmlResources({ app: this.app, ranges: answer.resourceRanges, sourcePath: path })
    ]);
  }

  /**
  Re-queries an edited note, waiting out the provider's own metadata event, which may run after this one.
  */
  private async refresh(path: string, signal: AbortSignal): Promise<void> {
    const api = this.api;
    if (!api) {
      return;
    }
    const wasUnchecked = this.uncheckedPaths.has(path);
    // A function, so the check after each await reads the signal anew rather than a narrowed earlier value.
    function isAborted(): boolean {
      return signal.aborted;
    }
    let delay = PENDING_EDIT_FIRST_DELAY_IN_MILLISECONDS;
    for (let attempt = 0;; attempt++) {
      if (attempt > 0) {
        await sleep({ abortSignal: signal, milliseconds: delay });
        delay *= PENDING_EDIT_BACKOFF_FACTOR;
      }
      if (isAborted()) {
        return;
      }
      const answer = await query(api, path);
      if (isAborted()) {
        return;
      }
      if (answer !== null || attempt === PENDING_EDIT_MAX_RETRIES) {
        this.publish(path, answer);
        break;
      }
    }
    if (!this.isScanning && wasUnchecked !== this.uncheckedPaths.has(path)) {
      this.onStatusChanged();
    }
  }

  /**
  Resolves the known resource tags of the notes a file event touched again (of every note after a folder event), against
  the files as they are now.
  */
  private resolveAgain(): void {
    const isAll = this.shouldResolveAllAgain;
    const paths = new Set(this.resolveAgainPaths);
    this.shouldResolveAllAgain = false;
    this.resolveAgainPaths.clear();
    for (const [path, answer] of this.answers) {
      if (isAll || paths.has(path)) {
        this.publishAnswer(path, answer);
      }
    }
  }

  /**
  Queries notes one at a time, once the metadata cache is ready; the provider reads no note for an unchanged index record.
  */
  private async scan(api: AdvancedMetadataCacheHtmlApi, signal: AbortSignal): Promise<void> {
    // The loop reads the signal after each query, so an abort while waiting ends the scan before it publishes.
    const isFinished = await this.scheduler.schedule({
      isCancelled: () => signal.aborted,
      items: () => this.app.vault.getMarkdownFiles(),
      processBatch: async (files, yieldIfDue) => {
        for (const file of files) {
          await yieldIfDue();
          if (this.changedDuringScan.has(file.path)) {
            continue;
          }
          const answer = await query(api, file.path);
          if (signal.aborted) {
            return;
          }
          // A change while the query was in flight publishes fresher diagnostics itself.
          if (!this.changedDuringScan.has(file.path) && this.app.vault.getFileByPath(file.path)) {
            this.publish(file.path, answer);
          }
        }
      }
    });
    if (!isFinished) {
      return;
    }
    this.isScanning = false;
    this.changedDuringScan.clear();
    this.onStatusChanged();
    const unansweredPaths = [...this.changedBeforeScan].filter((path) => this.uncheckedPaths.has(path));
    this.changedBeforeScan.clear();
    await this.askAgain(api, unansweredPaths, signal);
  }

  /**
  Queues the notes whose resource tags name the file, under its current name or the given former one; a folder queues
  every note.
  */
  private scheduleResolveAgain(file: TAbstractFile, formerName?: FileNameParts): void {
    if (file instanceof TFile) {
      for (const [path, names] of this.dependencyNames) {
        if (isHtmlResourceDependency(names, file) || (formerName !== undefined && isHtmlResourceDependency(names, formerName))) {
          this.resolveAgainPaths.add(path);
        }
      }
    } else {
      this.shouldResolveAllAgain = true;
    }
    if ((this.shouldResolveAllAgain ? this.answers.size : this.resolveAgainPaths.size) > 0) {
      this.resolveAgainDebounced();
    }
  }
}

/**
The name of a file at a path, split as {@link TFile} splits it.
*/
function getFileNameParts(path: string): FileNameParts {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dotIndex = name.lastIndexOf('.');
  return dotIndex > 0 ? { basename: name.slice(0, dotIndex), extension: name.slice(dotIndex + 1), name } : { basename: name, extension: '', name };
}

/**
Asks the provider for a note's diagnostics and its resource tags; `null` when it cannot answer either.
*/
async function query(api: AdvancedMetadataCacheHtmlApi, path: string): Promise<HtmlNoteAnswer | null> {
  const diagnostics = await api.getHtmlDiagnosticsSafe(path);
  if (diagnostics === null) {
    return null;
  }
  const ranges = await api.getHtmlRangesSafe(path);
  return ranges === null ? null : { diagnostics, resourceRanges: getHtmlResourceRanges(ranges) };
}
