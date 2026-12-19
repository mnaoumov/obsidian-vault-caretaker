import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App,
  TFile
} from 'obsidian';

import { loop } from '@mnaoumov/obsidian-lib/loop';
import { ensureMetadataCacheReady } from '@mnaoumov/obsidian-lib/metadata-cache';
import { abortSignalAny } from '@mnaoumov/typescript-lib/abort-controller';
import { sleep } from '@mnaoumov/typescript-lib/async';
import { noop } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { MarkdownView } from 'obsidian';

import type { CheckScope } from './check-scope.ts';
import type { CommunityPluginComponent } from './community-plugin-component.ts';
import type { ExternalUrlCheckComponent } from './external-url-check-component.ts';
import type { FrontmatterSchemaComponent } from './frontmatter-schema-component.ts';
import type { HtmlCheckComponent } from './html-check-component.ts';
import type { LinkEngine } from './link-engine.ts';
import type { LinkProblem } from './link-model.ts';
import type { MisplacedAttachmentComponent } from './misplaced-attachment-component.ts';
import type { PathCompatibilityComponent } from './path-compatibility-component.ts';
import type { SyntaxCheckComponent } from './syntax-check-component.ts';

import {
  AdaptiveBatchSize,
  BATCH_TIME_SLICE_IN_MILLISECONDS
} from './adaptive-batch-size.ts';
import {
  describeScope,
  isInScope
} from './check-scope.ts';
import { ProblemSeverity } from './problem-severity.ts';
import { STARTUP_SCAN_BATCH_SIZE } from './startup-scan-scheduler.ts';
import {
  isNoteGone,
  isVanishedNoteFailure
} from './vanished-note.ts';

/**
How long one note of a check may take before the check gives up on it and moves on: a file-system operation Obsidian times out can leave a read, or another plugin's answer, pending forever.
*/
export const NOTE_STEP_TIMEOUT_IN_MILLISECONDS = 60_000;

/**
How many of the notes a check could not judge its end notice names.
*/
const FAILED_NOTE_NOTICE_LIMIT = 5;

/**
A check in progress, as a caller that waits for it reads it.
*/
export interface RunningVaultCheck {
  /**
  The notes judged or given up on so far.
  */
  readonly checkedNoteCount: number;
  /**
  When the last note was judged or given up on, or the check started; a value that stops moving names a stuck check.
  */
  readonly lastProgressAt: Date;
  /**
  The notes the check holds, or `0` before it has listed them.
  */
  readonly noteCount: number;
  readonly scope: CheckScope;
  readonly startedAt: Date;
}

/**
The last finished check, as the Problems view names it.
*/
export interface VaultCheck {
  /**
  The notes that left the vault while the check ran, deleted or moved before their turn or while they were read; they are skipped, never counted as failed.
  */
  readonly changedNotePaths: readonly string[];
  /**
  The notes the check could not judge: one step failed, or took longer than {@link NOTE_STEP_TIMEOUT_IN_MILLISECONDS}.
  */
  readonly failedNotePaths: readonly string[];
  readonly finishedAt: Date;
  /**
  The problem a check that stops at the first error stopped at, or `null` when it found none or did not stop.
  */
  readonly firstError: LinkProblem | null;
  readonly noteCount: number;
  readonly scope: CheckScope;
}

/**
How a check runs.
*/
export interface VaultCheckerCheckOptions {
  /**
  Whether the check stops at the first problem at the `Error` level, skipping web addresses; lower levels do not stop it.
  */
  readonly shouldStopAtFirstError?: boolean;
}

/**
The engine, and every component that judges something a scope holds.
*/
export interface VaultCheckerConstructorParams {
  readonly abortSignal: AbortSignal;
  readonly app: App;
  readonly communityPluginComponent: CommunityPluginComponent;
  readonly engine: LinkEngine;
  readonly externalUrlCheckComponent: ExternalUrlCheckComponent;
  /**
  Judges notes against the frontmatter schemas; no note is held to one when absent.
  */
  readonly frontmatterSchemaComponent?: FrontmatterSchemaComponent;
  /**
  The level a problem is reported at, which a check that stops at the first error reads.
  */
  readonly getSeverity: (problem: LinkProblem) => ProblemSeverity;
  readonly htmlCheckComponent: HtmlCheckComponent;
  readonly misplacedAttachmentComponent: MisplacedAttachmentComponent;
  readonly pathCompatibilityComponent: PathCompatibilityComponent;
  readonly pluginNoticeComponent: PluginNoticeComponent;
  /**
  How long one note may take; {@link NOTE_STEP_TIMEOUT_IN_MILLISECONDS} by default.
  */
  readonly stepTimeoutInMilliseconds?: number;
  readonly syntaxCheckComponent: SyntaxCheckComponent;
}

interface JudgeLinksInSlicesParams {
  readonly batchSize: AdaptiveBatchSize;
  readonly engine: LinkEngine;
  readonly paths: readonly string[];
}

type StepOutcome = 'aborted' | 'changed' | 'done' | 'failed' | 'timed-out';

interface VaultCheckerCheckNotesParams {
  readonly abortSignal: AbortSignal;
  readonly changedNotePaths: string[];
  readonly failedNotePaths: string[];
  readonly notes: TFile[];
  readonly scope: CheckScope;
  readonly shouldStopAtFirstError: boolean;
}

/**
Runs the whole rule set on a file, a folder or the vault when the user asks, in either check mode.
*/
export class VaultChecker {
  /**
  Whether a check is running now.
  */
  public get isChecking(): boolean {
    return this.running !== null;
  }

  /**
  The last check that ran to its end, or `null` before the first.
  */
  public get lastCheck(): null | VaultCheck {
    return this._lastCheck;
  }

  /**
  The check running now, or `null`.
  */
  public get runningCheck(): null | RunningVaultCheck {
    return this.running;
  }

  private _lastCheck: null | VaultCheck = null;
  private cancelController: AbortController | null = null;
  private readonly params: VaultCheckerConstructorParams;
  private running: null | RunningVaultCheck = null;

  private get stepTimeoutInMilliseconds(): number {
    return this.params.stepTimeoutInMilliseconds ?? NOTE_STEP_TIMEOUT_IN_MILLISECONDS;
  }

  public constructor(params: VaultCheckerConstructorParams) {
    this.params = params;
  }

  /**
  Stops the running check at once, leaving the problems it already listed.

  @returns Whether a check was running.
  */
  public cancel(): boolean {
    if (!this.cancelController) {
      return false;
    }
    this.cancelController.abort();
    return true;
  }

  /**
  Checks a scope, with a progress notice when it takes a while.

  @returns Whether the check ran to its end; `false` when another one is running, or the plugin unloaded under it.
  */
  public async check(scope: CheckScope, options: VaultCheckerCheckOptions = {}): Promise<boolean> {
    if (this.running) {
      this.params.pluginNoticeComponent.showNotice('A check is already running.');
      return false;
    }
    const now = new Date();
    this.running = { checkedNoteCount: 0, lastProgressAt: now, noteCount: 0, scope, startedAt: now };
    const cancelController = new AbortController();
    this.cancelController = cancelController;
    const abortSignal = abortSignalAny(this.params.abortSignal, cancelController.signal);
    try {
      const isFinished = await this.checkScope(scope, options.shouldStopAtFirstError ?? false, abortSignal);
      if (cancelController.signal.aborted) {
        this.params.pluginNoticeComponent.showNotice(`The check of ${describeScope(scope)} was stopped.`);
      }
      return isFinished;
    } catch (error) {
      console.error(`The check of ${describeScope(scope)} failed.`, error);
      this.params.pluginNoticeComponent.showNotice(`The check of ${describeScope(scope)} failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    } finally {
      // Whatever ended the check, the next call starts a fresh one.
      this.running = null;
      this.cancelController = null;
    }
  }

  /**
  Forgets the last check, when the problems it found are dropped.
  */
  public reset(): void {
    this._lastCheck = null;
  }

  /**
  Runs every per-note step on one note. A note deleted or moved since the scope was listed, before its turn or while it was read, is `changed`: there is nothing left to judge at that path, which is not a failure.
  */
  private async checkNote(note: TFile, abortSignal: AbortSignal): Promise<StepOutcome> {
    const { app, frontmatterSchemaComponent, htmlCheckComponent, misplacedAttachmentComponent, syntaxCheckComponent } = this.params;
    if (isNoteGone(app, note)) {
      return 'changed';
    }
    try {
      const outcome = await this.runStep(async () => {
        await syntaxCheckComponent.check(note);
        await frontmatterSchemaComponent?.check(note.path);
        await htmlCheckComponent.check(note.path);
        await misplacedAttachmentComponent.check(note.path);
      }, abortSignal);
      return outcome === 'timed-out' && isNoteGone(app, note) ? 'changed' : outcome;
    } catch (error) {
      if (isVanishedNoteFailure(app, note, error)) {
        return 'changed';
      }
      console.error(`Vault check: ${note.path} could not be checked.`, error);
      return 'failed';
    }
  }

  /**
  Checks the notes one at a time.

  @returns The first error, when the check stops at it; otherwise `null`.
  */
  private async checkNotes(params: VaultCheckerCheckNotesParams): Promise<LinkProblem | null> {
    const { abortSignal, changedNotePaths, failedNotePaths, notes, scope, shouldStopAtFirstError } = params;
    const { engine, misplacedAttachmentComponent } = this.params;
    const notePaths = notes.map((note) => note.path);
    const checkedPaths: string[] = [];
    const stopController = new AbortController();
    // Links are judged a batch at a time as the walk reaches them, so the main thread is never held for the whole scope.
    const noteIndexes = new Map(notes.map((note, index) => [note, index]));
    const linkBatchSize = new AdaptiveBatchSize({ maxSize: STARTUP_SCAN_BATCH_SIZE });
    misplacedAttachmentComponent.beginCheck();
    try {
      await loop({
        abortSignal: abortSignalAny(abortSignal, stopController.signal),
        buildNoticeMessage: ({ item, iterationString }) => `Checking note ${iterationString} - ${item.path}`,
        items: notes,
        noticeMinTimeoutInMilliseconds: 0,
        pluginNoticeComponent: this.params.pluginNoticeComponent,
        processItem: async (note) => {
          const index = ensureNonNullable(noteIndexes.get(note));
          if (index % STARTUP_SCAN_BATCH_SIZE === 0) {
            await judgeLinksInSlices({ batchSize: linkBatchSize, engine, paths: notePaths.slice(index, index + STARTUP_SCAN_BATCH_SIZE) });
            if (index > 0) {
              // The syntax results read so far are kept a batch at a time, so a check stopped midway keeps them too.
              await this.flushSyntaxResults();
            }
          }
          const outcome = await this.checkNote(note, abortSignal);
          if (outcome === 'aborted') {
            return;
          }
          this.reportProgress();
          if (outcome === 'changed') {
            // Not a failure: the vault's own events already tell the engine what became of the note.
            changedNotePaths.push(note.path);
            return;
          }
          if (outcome !== 'done') {
            if (outcome === 'timed-out') {
              console.warn(`Vault check: ${note.path} took longer than ${String(this.stepTimeoutInMilliseconds)} ms, so the check moved on.`);
            }
            failedNotePaths.push(note.path);
            return;
          }
          checkedPaths.push(note.path);
          if (shouldStopAtFirstError && this.findFirstError([note.path])) {
            stopController.abort();
          }
        },
        progressBarTitle: `Checking ${describeScope(scope)}...`,
        // The loop gives the main thread back once it has held it this long; its 100 ms default, plus one note's steps
        // and a collection, made tasks of 400-650 ms on the owner's vault.
        uiUpdateThresholdInMilliseconds: BATCH_TIME_SLICE_IN_MILLISECONDS
      });
    } finally {
      // A check that stopped early publishes only the notes it judged, so the others keep what they listed.
      misplacedAttachmentComponent.endCheck(stopController.signal.aborted ? checkedPaths : notePaths);
      await this.flushSyntaxResults();
    }
    // Misplaced attachments are published at the end of the notes, so their errors are found only here.
    return shouldStopAtFirstError ? this.findFirstError(checkedPaths) : null;
  }

  private async checkScope(scope: CheckScope, shouldStopAtFirstError: boolean, abortSignal: AbortSignal): Promise<boolean> {
    const { app, communityPluginComponent, engine, pathCompatibilityComponent } = this.params;
    // A check stopped while saving finds its signal aborted in the loop, which then judges nothing.
    await this.saveOpenNotes(scope, abortSignal);
    // A check started while Obsidian indexes, such as right after a restart, would judge links against a half-built cache.
    await ensureMetadataCacheReady(app);
    const notes = app.vault.getMarkdownFiles().filter((note) => isInScope(note.path, scope)).sort((left, right) => left.path.localeCompare(right.path));
    this.running = { ...ensureNonNullable(this.running), noteCount: notes.length };
    const failedNotePaths: string[] = [];
    const changedNotePaths: string[] = [];
    const recordCheck = (firstError: LinkProblem | null): void => {
      this._lastCheck = { changedNotePaths, failedNotePaths, finishedAt: new Date(), firstError, noteCount: notes.length, scope };
      this.reportFailedNotes(failedNotePaths);
    };
    const noteError = await this.checkNotes({ abortSignal, changedNotePaths, failedNotePaths, notes, scope, shouldStopAtFirstError });
    if (abortSignal.aborted) {
      return false;
    }
    if (noteError) {
      recordCheck(noteError);
      return true;
    }
    const root = scope.kind === 'vault' ? app.vault.getRoot() : app.vault.getAbstractFileByPath(scope.path);
    if (root && !await pathCompatibilityComponent.checkTreeInSlices(root, abortSignal)) {
      return false;
    }
    if (scope.kind === 'vault') {
      communityPluginComponent.check();
    }
    if (shouldStopAtFirstError) {
      // The web addresses are left out: they wait on the network, and only an address the site says is gone is an error.
      recordCheck(this.findFirstError(engine.getAllProblems().map((problem) => problem.row.sourcePath).filter((path) => isInScope(path, scope))));
      return true;
    }
    // Last, because it waits on the network; the other problems are already listed while it runs.
    if (!await this.params.externalUrlCheckComponent.checkNotes(notes.filter((note) => !isNoteGone(app, note)), abortSignal)) {
      return false;
    }
    recordCheck(null);
    return true;
  }

  /**
  The first problem at the `Error` level among the given paths, in their order.
  */
  private findFirstError(paths: readonly string[]): LinkProblem | null {
    for (const path of paths) {
      const error = this.params.engine.getProblems(path).find((problem) => this.params.getSeverity(problem) === ProblemSeverity.Error);
      if (error) {
        return error;
      }
    }
    return null;
  }

  /**
  Writes the syntax results the check kept; a store that cannot be written costs only a re-read at the next check.
  */
  private async flushSyntaxResults(): Promise<void> {
    try {
      await this.params.syntaxCheckComponent.flushResults();
    } catch (error) {
      console.warn('Vault check: the syntax results could not be kept, so the next check reads those notes again.', error);
    }
  }

  private reportFailedNotes(failedNotePaths: readonly string[]): void {
    if (failedNotePaths.length === 0) {
      return;
    }
    const named = failedNotePaths.slice(0, FAILED_NOTE_NOTICE_LIMIT).join(', ');
    const more = failedNotePaths.length > FAILED_NOTE_NOTICE_LIMIT ? `, and ${String(failedNotePaths.length - FAILED_NOTE_NOTICE_LIMIT)} more` : '';
    this.params.pluginNoticeComponent.showNotice(
      `${String(failedNotePaths.length)} note(s) could not be checked, because a step failed or took too long: ${named}${more}. The console has the details.`
    );
  }

  private reportProgress(): void {
    const running = ensureNonNullable(this.running);
    this.running = { ...running, checkedNoteCount: running.checkedNoteCount + 1, lastProgressAt: new Date() };
  }

  /**
  Runs one step of a check, giving up on it after the time limit or when the check is stopped; the step itself may go on in the background, since nothing can stop a pending read.
  */
  private async runStep(step: () => Promise<void>, abortSignal: AbortSignal): Promise<StepOutcome> {
    // An `abort` listener added after the abort never fires, so a step that would start after it hung until its timeout.
    if (abortSignal.aborted) {
      return 'aborted';
    }
    let endLimit: (outcome: StepOutcome) => void = noop;
    const limit = new Promise<StepOutcome>((resolve) => {
      endLimit = resolve;
    });
    function onAbort(): void {
      endLimit('aborted');
    }
    const timeoutId = window.setTimeout(() => {
      endLimit('timed-out');
    }, this.stepTimeoutInMilliseconds);
    abortSignal.addEventListener('abort', onAbort, { once: true });
    try {
      return await Promise.race([step().then((): StepOutcome => 'done'), limit]);
    } finally {
      window.clearTimeout(timeoutId);
      abortSignal.removeEventListener('abort', onAbort);
    }
  }

  /**
  Writes what is still only in an editor, so the check judges what the user sees.
  */
  private async saveOpenNotes(scope: CheckScope, abortSignal: AbortSignal): Promise<void> {
    for (const leaf of this.params.app.workspace.getLeavesOfType('markdown')) {
      const { view } = leaf;
      if (!(view instanceof MarkdownView) || !view.file || !isInScope(view.file.path, scope)) {
        continue;
      }
      const outcome = await this.runStep(() => view.save(), abortSignal);
      if (outcome === 'aborted') {
        return;
      }
      if (outcome === 'timed-out') {
        console.warn(`Vault check: saving ${view.file.path} took longer than ${String(this.stepTimeoutInMilliseconds)} ms, so the check judges the saved text.`);
      }
    }
  }
}

/**
Judges the links of a batch of notes in slices sized by time, giving the main thread back between them: resolving the
links of 200 notes held it for 450 ms on an owner-sized vault.

Every slice runs in a task of its own, the first and the last included: the walk reaches a batch after up to 100 ms of
other per-note work in the same task, and a slice added to it made one task of 246 ms.
*/
async function judgeLinksInSlices(params: JudgeLinksInSlicesParams): Promise<void> {
  const { batchSize, engine, paths } = params;
  for (let start = 0; start < paths.length;) {
    await sleep({ milliseconds: 0 });
    const slice = paths.slice(start, start + batchSize.size);
    start += slice.length;
    await batchSize.measure(() => {
      engine.checkLinks(slice);
    });
  }
  await sleep({ milliseconds: 0 });
}
