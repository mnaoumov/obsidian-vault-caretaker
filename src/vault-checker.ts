import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App,
  TFile
} from 'obsidian';

import { loop } from '@mnaoumov/obsidian-lib/loop';
import { abortSignalAny } from '@mnaoumov/typescript-lib/abort-controller';
import { MarkdownView } from 'obsidian';

import type { CheckScope } from './check-scope.ts';
import type { CommunityPluginComponent } from './community-plugin-component.ts';
import type { ExternalUrlCheckComponent } from './external-url-check-component.ts';
import type { HtmlCheckComponent } from './html-check-component.ts';
import type { LinkEngine } from './link-engine.ts';
import type { LinkProblem } from './link-model.ts';
import type { MisplacedAttachmentComponent } from './misplaced-attachment-component.ts';
import type { PathCompatibilityComponent } from './path-compatibility-component.ts';
import type { SyntaxCheckComponent } from './syntax-check-component.ts';

import {
  describeScope,
  isInScope
} from './check-scope.ts';
import { ProblemSeverity } from './problem-severity.ts';

/**
The last finished check, as the Problems view names it.
*/
export interface VaultCheck {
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
  The level a problem is reported at, which a check that stops at the first error reads.
  */
  readonly getSeverity: (problem: LinkProblem) => ProblemSeverity;
  readonly htmlCheckComponent: HtmlCheckComponent;
  readonly misplacedAttachmentComponent: MisplacedAttachmentComponent;
  readonly pathCompatibilityComponent: PathCompatibilityComponent;
  readonly pluginNoticeComponent: PluginNoticeComponent;
  readonly syntaxCheckComponent: SyntaxCheckComponent;
}

/**
Runs the whole rule set on a file, a folder or the vault when the user asks, in either check mode.
*/
export class VaultChecker {
  /**
  The last check that ran to its end, or `null` before the first.
  */
  public get lastCheck(): null | VaultCheck {
    return this._lastCheck;
  }

  private _lastCheck: null | VaultCheck = null;
  private isChecking = false;
  private readonly params: VaultCheckerConstructorParams;

  public constructor(params: VaultCheckerConstructorParams) {
    this.params = params;
  }

  /**
  Checks a scope, with a progress notice when it takes a while.

  @returns Whether the check ran to its end; `false` when another one is running, or the plugin unloaded under it.
  */
  public async check(scope: CheckScope, options: VaultCheckerCheckOptions = {}): Promise<boolean> {
    if (this.isChecking) {
      this.params.pluginNoticeComponent.showNotice('A check is already running.');
      return false;
    }
    this.isChecking = true;
    try {
      return await this.checkScope(scope, options.shouldStopAtFirstError ?? false);
    } finally {
      this.isChecking = false;
    }
  }

  /**
  Forgets the last check, when the problems it found are dropped.
  */
  public reset(): void {
    this._lastCheck = null;
  }

  /**
  Checks the notes one at a time.

  @returns The first error, when the check stops at it; otherwise `null`.
  */
  private async checkNotes(notes: TFile[], scope: CheckScope, shouldStopAtFirstError: boolean): Promise<LinkProblem | null> {
    const { engine, htmlCheckComponent, misplacedAttachmentComponent, syntaxCheckComponent } = this.params;
    const notePaths = notes.map((note) => note.path);
    const checkedPaths: string[] = [];
    const stopController = new AbortController();
    misplacedAttachmentComponent.beginCheck();
    try {
      engine.checkLinks(notePaths);
      await loop({
        abortSignal: abortSignalAny(this.params.abortSignal, stopController.signal),
        buildNoticeMessage: ({ item, iterationString }) => `Checking note ${iterationString} - ${item.path}`,
        items: notes,
        noticeMinTimeoutInMilliseconds: 0,
        pluginNoticeComponent: this.params.pluginNoticeComponent,
        processItem: async (note) => {
          await syntaxCheckComponent.check(note);
          await htmlCheckComponent.check(note.path);
          await misplacedAttachmentComponent.check(note.path);
          checkedPaths.push(note.path);
          if (shouldStopAtFirstError && this.findFirstError([note.path])) {
            stopController.abort();
          }
        },
        progressBarTitle: `Checking ${describeScope(scope)}...`
      });
    } finally {
      // A check that stopped early publishes only the notes it judged, so the others keep what they listed.
      misplacedAttachmentComponent.endCheck(stopController.signal.aborted ? checkedPaths : notePaths);
    }
    // Misplaced attachments are published at the end of the notes, so their errors are found only here.
    return shouldStopAtFirstError ? this.findFirstError(checkedPaths) : null;
  }

  private async checkScope(scope: CheckScope, shouldStopAtFirstError: boolean): Promise<boolean> {
    const { app, communityPluginComponent, engine, pathCompatibilityComponent } = this.params;
    await this.saveOpenNotes(scope);
    const notes = app.vault.getMarkdownFiles().filter((note) => isInScope(note.path, scope)).sort((left, right) => left.path.localeCompare(right.path));
    const recordCheck = (firstError: LinkProblem | null): void => {
      this._lastCheck = { finishedAt: new Date(), firstError, noteCount: notes.length, scope };
    };
    const noteError = await this.checkNotes(notes, scope, shouldStopAtFirstError);
    if (this.params.abortSignal.aborted) {
      return false;
    }
    if (noteError) {
      recordCheck(noteError);
      return true;
    }
    const root = scope.kind === 'vault' ? app.vault.getRoot() : app.vault.getAbstractFileByPath(scope.path);
    if (root) {
      pathCompatibilityComponent.checkTree(root);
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
    if (!await this.params.externalUrlCheckComponent.checkNotes(notes, this.params.abortSignal)) {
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
  Writes what is still only in an editor, so the check judges what the user sees.
  */
  private async saveOpenNotes(scope: CheckScope): Promise<void> {
    for (const leaf of this.params.app.workspace.getLeavesOfType('markdown')) {
      const { view } = leaf;
      if (view instanceof MarkdownView && view.file && isInScope(view.file.path, scope)) {
        await view.save();
      }
    }
  }
}
