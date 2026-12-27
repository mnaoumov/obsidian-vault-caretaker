import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';

import { createNoticeButtons } from '@mnaoumov/obsidian-lib/notice-buttons';
import { noop } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

/**
Shows one repair and keeps its Undo button available if the guarded operation fails.
*/
export function showRepairNotice(notices: PluginNoticeComponent, message: string, undo: () => Promise<void>): HTMLButtonElement {
  // Not the `undo` option, which takes the button away when the undo fails, and not `buttons`, because the button is
  // disabled while the undo runs.
  const buttonsEl = createNoticeButtons({
    buttons: [{ onClick: (): Promise<void> => undoRepair(button, undo, notices), shouldHideNotice: false, text: 'Undo' }],
    hideNotice: noop
  });
  const button = ensureNonNullable(buttonsEl.querySelector('button'));
  const fragment = createFragment();
  fragment.append(message, buttonsEl);
  notices.showNotice(fragment);
  return button;
}

/**
Disables duplicate clicks while the entire multi-file undo is in progress.
*/
export async function undoRepair(button: HTMLButtonElement, undo: () => Promise<void>, notices: PluginNoticeComponent): Promise<void> {
  button.disabled = true;
  try {
    await undo();
    notices.showNotice('Link repair undone.');
  } catch (error) {
    button.disabled = false;
    throw error;
  }
}
