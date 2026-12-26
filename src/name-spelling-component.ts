import type {
  App,
  TAbstractFile
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import {
  isFile,
  isFolder,
  isNote
} from '@mnaoumov/obsidian-lib/file-system';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';

import type { LinkEngine } from './link-engine.ts';
import type { LoadedSpellingDictionaries } from './spelling-dictionary-loader.ts';
import type { StartupScanScheduler } from './startup-scan-scheduler.ts';

import { BATCH_TIME_SLICE_IN_MILLISECONDS } from './adaptive-batch-size.ts';
import {
  NameDictionaries,
  NameSpellingChecker
} from './name-spelling.ts';
import { getPathMatcher } from './path-rule-cache.ts';

const MAX_SUGGESTIONS = 5;

/**
Lifecycle dependencies for the spelling check of names.
*/
export interface NameSpellingComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  Read at every walk, so a settings change applies from the next one; {@link NameSpellingComponent.refresh} applies it
  to the whole vault.
  */
  readonly getScope: () => NameSpellingScope;
  readonly loader: SpellingDictionarySource;
  /**
  Told why the dictionary of a language could not be loaded, each reason once.
  */
  readonly notify: (message: string) => void;
  readonly scheduler: StartupScanScheduler;
}

/**
Which names are checked, and against what.
*/
export interface NameSpellingScope {
  readonly acceptedWords: readonly string[];
  /**
  Paths, globs and regular expressions whose names, and everything under them, are skipped. Wins over the included ones.
  */
  readonly excludePaths: readonly string[];
  /**
  The only paths whose names are checked; every path when empty.
  */
  readonly includePaths: readonly string[];
  /**
  Whether any check that needs a dictionary reports; no dictionary is loaded otherwise.
  */
  readonly isDictionaryCheckEnabled: boolean;
  /**
  Whether any of the spelling checks reports; no name is read otherwise.
  */
  readonly isEnabled: boolean;
  readonly languages: readonly string[];
  readonly shouldCheckAttachments: boolean;
  /**
  The full-name endings of notes such as drawings, left out of the name like an extension.
  */
  readonly treatAsAttachmentExtensions: readonly string[];
}

/**
Where the dictionaries come from.
*/
export interface SpellingDictionarySource {
  /**
  Forgets the parsed dictionaries, which take tens of megabytes.
  */
  readonly clear: () => void;
  readonly load: (codes: readonly string[]) => Promise<LoadedSpellingDictionaries>;
}

interface NameSpellingComponentWalkInSlicesParams {
  readonly checker: NameSpellingChecker;
  readonly isStopped: () => boolean;
  /**
  Told of each item whose name is checked; answers whether to judge it.
  */
  readonly onItem?: (item: TAbstractFile) => boolean;
  readonly root: TAbstractFile;
}

/**
Feeds the engine the words of file and folder names that are written wrong: every name at layout ready, then each name
a create or rename brings.

An excluded folder is never walked into, so the attachments kept in one cost nothing.
*/
export class NameSpellingComponent extends ComponentEx {
  private readonly app: App;
  /**
  The checker of the current settings; `null` until its dictionaries are loaded.
  */
  private checker: NameSpellingChecker | null = null;
  private dictionaries: NameDictionaries | null = null;
  private dictionariesKey = '';
  private readonly engine: LinkEngine;
  private readonly getScope: () => NameSpellingScope;
  private hasFailed = false;
  private isReady = false;
  private readonly loader: SpellingDictionarySource;
  /**
  Loads run one after another, so two never download one language.
  */
  private loadTail: Promise<void> = noopAsync();
  private readonly notifiedMessages = new Set<string>();
  private readonly notify: (message: string) => void;
  private scanGeneration = 0;
  private readonly scheduler: StartupScanScheduler;

  public constructor(params: NameSpellingComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.getScope = params.getScope;
    this.loader = params.loader;
    this.notify = params.notify;
    this.scheduler = params.scheduler;
  }

  /**
  Checks a name, or a folder's name and every name under it, now, whatever the check mode, giving the main thread back
  between time slices.

  @param root - The item to check with everything under it.
  @param abortSignal - Stops the walk.
  @returns Whether the walk reached its end; `false` when it was stopped.
  */
  public async checkTreeInSlices(root: TAbstractFile, abortSignal?: AbortSignal): Promise<boolean> {
    if (!this.getScope().isEnabled) {
      return true;
    }
    const checker = await waitUnlessAborted(this.prepare(), abortSignal);
    return checker !== null && await this.walkInSlices({ checker, isStopped: () => abortSignal?.aborted ?? false, root });
  }

  public override onload(): void {
    this.app.workspace.onLayoutReady(() => {
      // Obsidian replays a create event for every file while it loads the vault; the scan below covers those.
      this.registerEvent(this.app.vault.on('create', (file) => {
        if (this.engine.isContinuous('spelling')) {
          this.checkTree(file);
        }
      }));
      this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
        const clearedPaths = this.engine.clearNameSpellings(oldPath);
        if (this.engine.isContinuous('spelling') || clearedPaths.length > 0) {
          this.checkTree(file);
        }
      }));
      this.registerEvent(this.app.vault.on('delete', (file) => {
        this.engine.clearNameSpellings(file.path);
      }));
      this.registerDomEvent(window, 'online', () => {
        if (this.hasFailed) {
          this.refresh();
        }
      });
      this.isReady = true;
      this.refresh();
    });
  }

  public override onunload(): void {
    // A scan still queued or running ends at its next slice.
    this.scanGeneration++;
    this.isReady = false;
    this.loader.clear();
  }

  /**
  Checks again after a setting changed: every name in continuous mode, on demand only the names already listed. What is
  listed stays until it is judged again.
  */
  public refresh(): void {
    if (!this.isReady) {
      return;
    }
    this.scanGeneration++;
    this.checker = null;
    if (!this.getScope().isEnabled) {
      this.dictionaries = null;
      this.loader.clear();
      this.engine.clearNameSpellings(null);
      return;
    }
    if (!this.engine.isContinuous('spelling') && this.engine.getNameSpellingPaths().length === 0) {
      return;
    }
    const generation = this.scanGeneration;
    invokeAsyncSafely(() => this.scan(generation));
  }

  /**
  The dictionaries' closest words to a misspelled one; none before a check has loaded them.
  */
  public suggest(word: string): readonly string[] {
    return this.dictionaries?.suggest(word, MAX_SUGGESTIONS) ?? [];
  }

  /**
  Checks what an event brought. Before the dictionaries are loaded, the scan that waits for them covers it.
  */
  private checkTree(root: TAbstractFile): void {
    if (!this.checker || !this.getScope().isEnabled) {
      return;
    }
    for (const item of this.walk(root)) {
      if (item) {
        this.judge(item, this.checker);
      }
    }
  }

  private async createChecker(): Promise<NameSpellingChecker> {
    const generation = this.scanGeneration;
    const scope = this.getScope();
    const languages = scope.isDictionaryCheckEnabled ? scope.languages : [];
    const key = JSON.stringify(languages);
    if (!this.dictionaries || this.dictionariesKey !== key || this.hasFailed) {
      const { dictionaries, failures } = await this.loader.load(languages);
      this.hasFailed = failures.size > 0;
      // With one language missing, every word of it would be reported.
      this.dictionaries = new NameDictionaries(this.hasFailed ? [] : dictionaries);
      this.dictionariesKey = key;
      this.reportFailures(failures);
    }
    const checker = new NameSpellingChecker(this.dictionaries, scope.acceptedWords);
    if (this.scanGeneration === generation) {
      this.checker = checker;
    }
    return checker;
  }

  private getCheckedName(item: TAbstractFile): string {
    if (!isFile(item)) {
      return item.name;
    }
    const ending = this.getScope().treatAsAttachmentExtensions.find((extension) => item.name.toLowerCase().endsWith(extension.toLowerCase()));
    return ending === undefined ? item.basename : item.name.slice(0, -ending.length);
  }

  private judge(item: TAbstractFile, checker: NameSpellingChecker): void {
    // The item may have left the vault since the walk listed it.
    if (this.app.vault.getAbstractFileByPath(item.path) === item) {
      this.engine.setNameSpellings(item.path, checker.check(this.getCheckedName(item)));
    }
  }

  /**
  The checker of the current settings, once its dictionaries are loaded; a language that failed is tried again.
  */
  private prepare(): Promise<NameSpellingChecker> {
    const prepared = this.loadTail.then(() => this.checker && !this.hasFailed ? this.checker : this.createChecker());
    this.loadTail = prepared.then(noop).catch(noop);
    return prepared;
  }

  private reportFailures(failures: ReadonlyMap<string, string>): void {
    for (const [language, reason] of failures) {
      const message = `The ${language} spelling dictionary could not be loaded (${reason.replace(/\.$/u, '')}), so names are not checked against any dictionary. It is tried again at the next check, or once the device is back online.`;
      if (this.notifiedMessages.has(message)) {
        continue;
      }

      this.notifiedMessages.add(message);
      this.notify(message);
    }
  }

  private async scan(generation: number): Promise<void> {
    const isStopped = (): boolean => this.scanGeneration !== generation;
    // The scans queued at start go first; a download is awaited outside the queue, so it holds no other scan back.
    await this.scheduler.enqueue(noopAsync);
    if (isStopped()) {
      return;
    }
    const checker = await this.prepare();
    await this.scheduler.enqueue(async () => {
      const isContinuous = this.engine.isContinuous('spelling');
      const unseenPaths = new Set(this.engine.getNameSpellingPaths());
      const isComplete = await this.walkInSlices({
        checker,
        isStopped,
        onItem: (item) => unseenPaths.delete(item.path) || isContinuous,
        root: this.app.vault.getRoot()
      });
      if (isComplete) {
        // What is still listed is no longer checked, such as a folder excluded since.
        for (const path of unseenPaths) {
          this.engine.setNameSpellings(path, []);
        }
      }
    });
  }

  /**
  Gives an item and everything under it, each folder before its contents: the item when its name is checked, `null`
  when it is not. An excluded folder is given as one `null`, and never walked into.
  */
  private *walk(root: TAbstractFile): Generator<null | TAbstractFile> {
    const scope = this.getScope();
    const isExcluded = getPathMatcher(scope.excludePaths);
    const isIncluded = getPathMatcher(scope.includePaths);
    for (let folder = root.parent; folder && folder.path !== '/'; folder = folder.parent) {
      if (isExcluded(folder.path, true)) {
        return;
      }
    }
    const pending = [root];
    for (let item = pending.pop(); item; item = pending.pop()) {
      const children = isFolder(item) ? item.children : null;
      const isItemFolder = children !== null;
      const isVaultRoot = item.path === '/';
      if (!isVaultRoot && isExcluded(item.path, isItemFolder)) {
        yield null;
        continue;
      }
      const isChecked = !isVaultRoot
        && (isItemFolder || scope.shouldCheckAttachments || isNote(item))
        && (scope.includePaths.length === 0 || isIncluded(item.path, isItemFolder));
      yield isChecked ? item : null;
      for (const child of [...(children ?? [])].reverse()) {
        pending.push(child);
      }
    }
  }

  private async walkInSlices(params: NameSpellingComponentWalkInSlicesParams): Promise<boolean> {
    let sliceStartedAt = performance.now();
    for (const item of this.walk(params.root)) {
      if (performance.now() - sliceStartedAt >= BATCH_TIME_SLICE_IN_MILLISECONDS) {
        await yieldToEventLoop();
        sliceStartedAt = performance.now();
      }
      if (params.isStopped()) {
        return false;
      }
      if (item && (params.onItem?.(item) ?? true)) {
        this.judge(item, params.checker);
      }
    }
    return !params.isStopped();
  }
}

/**
Waits for a result, or for the signal: a stopped check must not wait for a download.

@returns The result, or `null` once the signal is aborted.
*/
async function waitUnlessAborted<T>(result: Promise<T>, abortSignal?: AbortSignal): Promise<null | T> {
  if (!abortSignal) {
    return await result;
  }
  let onAbort: () => void = noop;
  const aborted = new Promise<null>((resolve) => {
    onAbort = (): void => {
      resolve(null);
    };
    if (abortSignal.aborted) {
      onAbort();
    }
    abortSignal.addEventListener('abort', onAbort);
  });
  try {
    return await Promise.race([aborted, result]);
  } finally {
    abortSignal.removeEventListener('abort', onAbort);
  }
}
