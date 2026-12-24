import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App,
  Notice
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { appendCodeBlock } from '@mnaoumov/obsidian-lib/html-element';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';

import type { ConsistentAttachmentsAndLinksSettingsImport } from './consistent-attachments-and-links-import.ts';
import type { PluginSettingsComponent } from './plugin-settings-component.ts';

import {
  getConsistentAttachmentsAndLinksDataPath,
  mapConsistentAttachmentsAndLinksSettings,
  readConsistentAttachmentsAndLinksData
} from './consistent-attachments-and-links-import.ts';

const OLD_PLUGIN_NAME = 'Consistent Attachments and Links';

/**
Lifecycle dependencies for {@link ConsistentAttachmentsAndLinksImportComponent}.
*/
export interface ConsistentAttachmentsAndLinksImportComponentConstructorParams {
  readonly app: App;
  readonly pluginNoticeComponent: PluginNoticeComponent;
  readonly settingsComponent: PluginSettingsComponent;
}

/**
Offers once, at the first start that finds the `data.json` of `Consistent Attachments and Links`, to import its
settings, so a user who switches keeps them. The answer, Import or Dismiss, is saved; closing the notice answers
nothing, so it is offered again at the next start. The old file is only read.
*/
export class ConsistentAttachmentsAndLinksImportComponent extends ComponentEx {
  private readonly app: App;
  private readonly pluginNoticeComponent: PluginNoticeComponent;
  private readonly settingsComponent: PluginSettingsComponent;

  public constructor(params: ConsistentAttachmentsAndLinksImportComponentConstructorParams) {
    super();
    this.app = params.app;
    this.pluginNoticeComponent = params.pluginNoticeComponent;
    this.settingsComponent = params.settingsComponent;
  }

  /**
  Remembers that the user declined the import.
  */
  public async dismiss(): Promise<void> {
    await this.settingsComponent.editAndSave((settings) => {
      settings.isConsistentAttachmentsAndLinksImportAnswered = true;
    });
  }

  /**
  Imports the settings of `Consistent Attachments and Links` and remembers that it ran.

  @returns What was imported, or `null` when that plugin has no data.
  @throws When that plugin's data cannot be read; no answer is saved then.
  */
  public async importSettings(): Promise<ConsistentAttachmentsAndLinksSettingsImport | null> {
    const imported = await this.readImport();
    await this.settingsComponent.editAndSave((settings) => {
      if (imported) {
        Object.assign(settings, imported.settings);
      }
      settings.isConsistentAttachmentsAndLinksImportAnswered = true;
    });
    return imported;
  }

  /**
  Shows the offer when it is still unanswered and that plugin has data.

  @returns The notice shown, or `null` when nothing is offered.
  */
  public async offer(): Promise<Notice | null> {
    if (this.settingsComponent.settings.isConsistentAttachmentsAndLinksImportAnswered) {
      return null;
    }

    const imported = await this.readImport();
    if (!imported) {
      return null;
    }

    const fragment = createFragment();
    fragment.appendText('Import the settings of ');
    appendCodeBlock(fragment, OLD_PLUGIN_NAME);
    fragment.appendText(' from ');
    appendCodeBlock(fragment, getConsistentAttachmentsAndLinksDataPath(this.app.vault.configDir));
    fragment.appendText(`? ${String(Object.keys(imported.settings).length)} setting(s) carry over.`);
    appendUnsupported(fragment, imported);
    const buttons = fragment.createDiv();
    buttons.createEl('button', { attr: { 'data-answer': 'import' }, cls: 'mod-cta', text: 'Import' });
    buttons.createEl('button', { attr: { 'data-answer': 'dismiss' }, text: 'Dismiss' });
    const notice = this.pluginNoticeComponent.showNotice(fragment, { shouldHideOnClick: false });
    // The notice may render a copy of the fragment, so the buttons are wired where they are shown.
    notice.messageEl.querySelector('[data-answer="import"]')?.addEventListener('click', () => {
      notice.hide();
      invokeAsyncSafely(() => this.importAndReport());
    });
    notice.messageEl.querySelector('[data-answer="dismiss"]')?.addEventListener('click', () => {
      notice.hide();
      invokeAsyncSafely(() => this.dismiss());
    });
    return notice;
  }

  public override onload(): void {
    this.app.workspace.onLayoutReady(() => {
      invokeAsyncSafely(() => this.offer());
    });
  }

  private async importAndReport(): Promise<void> {
    const fragment = createFragment();
    let imported: ConsistentAttachmentsAndLinksSettingsImport | null;
    try {
      imported = await this.importSettings();
    } catch (error) {
      // The answer is not saved then, so the next start offers the import again.
      console.error(`Could not import ${getConsistentAttachmentsAndLinksDataPath(this.app.vault.configDir)}`, error);
      fragment.appendText('Could not import the settings of ');
      appendCodeBlock(fragment, OLD_PLUGIN_NAME);
      fragment.appendText('. The import will be offered again at the next start.');
      this.pluginNoticeComponent.showNotice(fragment);
      return;
    }
    if (!imported) {
      // The file went away between the offer and the click.
      fragment.appendText('Nothing imported: the settings of ');
      appendCodeBlock(fragment, OLD_PLUGIN_NAME);
      fragment.appendText(' are no longer in this vault.');
      this.pluginNoticeComponent.showNotice(fragment);
      return;
    }
    fragment.appendText(`Imported ${String(Object.keys(imported.settings).length)} setting(s) of `);
    appendCodeBlock(fragment, OLD_PLUGIN_NAME);
    fragment.appendText('.');
    appendUnsupported(fragment, imported);
    this.pluginNoticeComponent.showNotice(fragment);
  }

  private async readImport(): Promise<ConsistentAttachmentsAndLinksSettingsImport | null> {
    const data = await readConsistentAttachmentsAndLinksData(this.app.vault.adapter, this.app.vault.configDir);
    return data ? mapConsistentAttachmentsAndLinksSettings(data) : null;
  }
}

function appendUnsupported(fragment: DocumentFragment, imported: ConsistentAttachmentsAndLinksSettingsImport): void {
  if (imported.unsupported.length === 0) {
    return;
  }
  fragment.appendText(' Not imported:');
  const list = fragment.createEl('ul');
  for (const setting of imported.unsupported) {
    list.createEl('li', { text: `${setting.name}: ${setting.reason}` });
  }
}
