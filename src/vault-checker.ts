import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App,
  TFile
} from 'obsidian';

import { loop } from '@mnaoumov/obsidian-lib/loop';
import { MarkdownView } from 'obsidian';

import type { CheckScope } from './check-scope.ts';
import type { CommunityPluginComponent } from './community-plugin-component.ts';
import type { ExternalUrlCheckComponent } from './external-url-check-component.ts';
import type { HtmlCheckComponent } from './html-check-component.ts';
import type { LinkEngine } from './link-engine.ts';
import type { MisplacedAttachmentComponent } from './misplaced-attachment-component.ts';
import type { PathCompatibilityComponent } from './path-compatibility-component.ts';
import type { SyntaxCheckComponent } from './syntax-check-component.ts';

import {
  describeScope,
  isInScope
} from './check-scope.ts';

/**
The last finished check, as the Problems view names it.
*/
export interface VaultCheck {
  readonly finishedAt: Date;
  readonly noteCount: number;
  readonly scope: CheckScope;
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
  public async check(scope: CheckScope): Promise<boolean> {
    if (this.isChecking) {
      this.params.pluginNoticeComponent.showNotice('A check is already running.');
      return false;
    }
    this.isChecking = true;
    try {
      return await this.checkScope(scope);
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

  private async checkNotes(notes: TFile[], scope: CheckScope): Promise<void> {
    const { engine, htmlCheckComponent, misplacedAttachmentComponent, syntaxCheckComponent } = this.params;
    const notePaths = notes.map((note) => note.path);
    misplacedAttachmentComponent.beginCheck();
    try {
      engine.checkLinks(notePaths);
      await loop({
        abortSignal: this.params.abortSignal,
        buildNoticeMessage: ({ item, iterationString }) => `Checking note ${iterationString} - ${item.path}`,
        items: notes,
        noticeMinTimeoutInMilliseconds: 0,
        pluginNoticeComponent: this.params.pluginNoticeComponent,
        processItem: async (note) => {
          await syntaxCheckComponent.check(note);
          await htmlCheckComponent.check(note.path);
          await misplacedAttachmentComponent.check(note.path);
        },
        progressBarTitle: `Checking ${describeScope(scope)}...`
      });
    } finally {
      misplacedAttachmentComponent.endCheck(notePaths);
    }
  }

  private async checkScope(scope: CheckScope): Promise<boolean> {
    const { app, communityPluginComponent, pathCompatibilityComponent } = this.params;
    await this.saveOpenNotes(scope);
    const notes = app.vault.getMarkdownFiles().filter((note) => isInScope(note.path, scope)).sort((left, right) => left.path.localeCompare(right.path));
    await this.checkNotes(notes, scope);
    if (this.params.abortSignal.aborted) {
      return false;
    }
    const root = scope.kind === 'vault' ? app.vault.getRoot() : app.vault.getAbstractFileByPath(scope.path);
    if (root) {
      pathCompatibilityComponent.checkTree(root);
    }
    if (scope.kind === 'vault') {
      communityPluginComponent.check();
    }
    // Last, because it waits on the network; the other problems are already listed while it runs.
    if (!await this.params.externalUrlCheckComponent.checkNotes(notes, this.params.abortSignal)) {
      return false;
    }
    this._lastCheck = { finishedAt: new Date(), noteCount: notes.length, scope };
    return true;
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
