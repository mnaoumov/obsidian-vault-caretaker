/**
 * @file
 *
 * The review behind `Fix incompatible paths`: every planned rename, before any of them happens. Each row shows the old
 * path, the new path and why; the user can clear an item's checkbox for this run, or keep it out of the path checks for good
 * (`Always keep`, which writes `pathCompatibilityExcludePaths`). Ported from `Consistent Attachments and Links` (MIT).
 */

import type { PromiseResolve } from '@mnaoumov/typescript-lib/async';

import { appendCodeBlock } from '@mnaoumov/obsidian-lib/html-element';
import {
  ModalBase,
  showModal
} from '@mnaoumov/obsidian-lib/modals/modal';
import { convertAsyncToSync } from '@mnaoumov/typescript-lib/async';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { ButtonComponent } from 'obsidian';

import type {
  IncompatiblePathEntry,
  IncompatiblePathReviewParams
} from './incompatible-path-fixer.ts';

import { describePathViolation } from './link-engine.ts';

/**
What the fixer hands the review.
*/
export type ShowIncompatiblePathReviewModalParams = IncompatiblePathReviewParams;

const CSS_PREFIX = 'vault-caretaker-path-review';

interface IncompatiblePathReviewModalConstructorParams extends IncompatiblePathReviewParams {
  readonly promiseResolve: PromiseResolve<null | ReadonlySet<string>>;
}

interface ReviewRow {
  readonly checkboxEl: HTMLInputElement | null;
  readonly entry: IncompatiblePathEntry;
}

class IncompatiblePathReviewModal extends ModalBase<null | ReadonlySet<string>> {
  private readonly entries: readonly IncompatiblePathEntry[];
  private isConfirmed = false;
  private readonly keepPath: (path: string) => Promise<void>;
  private renameButton: ButtonComponent | null = null;
  private readonly rows: ReviewRow[] = [];

  public constructor(params: IncompatiblePathReviewModalConstructorParams) {
    super(params);
    this.entries = params.entries;
    this.keepPath = params.keepPath;
    this.addCssClasses(CSS_PREFIX);
  }

  public override onClose(): void {
    this.promiseResolve(this.isConfirmed ? this.getTickedPaths() : null);
  }

  public override onOpen(): void {
    this.titleEl.setText('Fix incompatible paths');
    this.contentEl.createEl('p', {
      text: `${String(this.entries.length)} item(s) have a name some enabled platform cannot store. Clear an item's checkbox to leave it for this run, or keep it out of the check for good.`
    });
    const toolbarEl = this.contentEl.createDiv(`${CSS_PREFIX}-toolbar`);
    new ButtonComponent(toolbarEl).setButtonText('Select all').onClick(() => {
      this.setAllTicked(true);
    });
    new ButtonComponent(toolbarEl).setButtonText('Select none').onClick(() => {
      this.setAllTicked(false);
    });
    const listEl = this.contentEl.createDiv(`${CSS_PREFIX}-list`);
    for (const entry of this.entries) {
      this.renderRow(listEl, entry);
    }
    const buttonsEl = this.contentEl.createDiv('modal-button-container');
    this.renameButton = new ButtonComponent(buttonsEl).setCta().onClick(() => {
      this.isConfirmed = true;
      this.close();
    });
    new ButtonComponent(buttonsEl).setButtonText('Cancel').onClick(() => {
      this.close();
    });
    this.updateRenameButton();
  }

  private getTickedPaths(): ReadonlySet<string> {
    return new Set(this.rows.filter((row) => row.checkboxEl?.checked === true).map((row) => row.entry.path));
  }

  private renderRow(listEl: HTMLElement, entry: IncompatiblePathEntry): void {
    const rowEl = listEl.createDiv(`${CSS_PREFIX}-row`);
    // An item no name survives the repair of cannot be ticked: there is nothing to rename it to.
    const checkboxEl = entry.newPath === null ? null : rowEl.createEl('input', { attr: { 'aria-label': entry.path }, type: 'checkbox' });
    if (checkboxEl) {
      checkboxEl.checked = true;
      checkboxEl.addEventListener('change', () => {
        this.updateRenameButton();
      });
    }
    const row: ReviewRow = { checkboxEl, entry };
    this.rows.push(row);
    const bodyEl = rowEl.createDiv(`${CSS_PREFIX}-body`);
    const pathsEl = bodyEl.createDiv();
    appendCodeBlock(pathsEl, entry.path);
    if (entry.newPath === null) {
      bodyEl.createDiv({ cls: 'mod-warning', text: 'No name survives the rules, so this item cannot be renamed.' });
    } else {
      pathsEl.appendText(' → ');
      appendCodeBlock(pathsEl, entry.newPath);
    }
    const violationsEl = bodyEl.createEl('ul', { cls: `${CSS_PREFIX}-violations` });
    for (const violation of entry.violations) {
      violationsEl.createEl('li', { text: describePathViolation(violation) });
    }
    const keepButton = new ButtonComponent(rowEl).setButtonText('Always keep').setTooltip('Keep this name, and leave it out of the path checks from now on.');
    keepButton.onClick(convertAsyncToSync(async () => {
      keepButton.setDisabled(true);
      await this.keepPath(entry.path);
      checkboxEl?.remove();
      this.rows.splice(this.rows.indexOf(row), 1);
      keepButton.buttonEl.remove();
      bodyEl.createDiv({ cls: 'mod-success', text: 'Kept, and left out of the path checks from now on.' });
      this.updateRenameButton();
    }));
  }

  private setAllTicked(isTicked: boolean): void {
    for (const row of this.rows) {
      if (row.checkboxEl) {
        row.checkboxEl.checked = isTicked;
      }
    }
    this.updateRenameButton();
  }

  private updateRenameButton(): void {
    const count = this.getTickedPaths().size;
    // Built in `onOpen` before any row can call this.
    ensureNonNullable(this.renameButton).setButtonText(`Rename ${String(count)} item(s)`).setDisabled(count === 0);
  }
}

/**
Shows the planned renames and lets the user choose which to apply.

@returns The paths of the ticked entries, or `null` when the review was cancelled or closed. Nothing is renamed here.
*/
export async function showIncompatiblePathReviewModal(params: ShowIncompatiblePathReviewModalParams): Promise<null | ReadonlySet<string>> {
  return await showModal<null | ReadonlySet<string>>((promiseResolve) => new IncompatiblePathReviewModal({ ...params, promiseResolve }));
}
