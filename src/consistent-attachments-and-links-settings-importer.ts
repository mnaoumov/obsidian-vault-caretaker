import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type { App } from 'obsidian';

import { appendCodeBlock } from '@mnaoumov/obsidian-lib/html-element';

import type { ConsistentAttachmentsAndLinksSettingsImport } from './consistent-attachments-and-links-import.ts';
import type { PluginSettingsComponent } from './plugin-settings-component.ts';

import {
  getConsistentAttachmentsAndLinksDataPath,
  mapConsistentAttachmentsAndLinksSettings,
  readConsistentAttachmentsAndLinksData
} from './consistent-attachments-and-links-import.ts';

const SOURCE_PLUGIN_NAME = 'Consistent Attachments and Links';

/**
What {@link ConsistentAttachmentsAndLinksSettingsImporter} needs.
*/
export interface ConsistentAttachmentsAndLinksSettingsImporterConstructorParams {
  readonly app: App;
  readonly pluginNoticeComponent: PluginNoticeComponent;
  readonly settingsComponent: PluginSettingsComponent;
}

/**
Imports the settings `Consistent Attachments and Links` keeps in this vault, only when the user runs the command. That
plugin's file is only read.
*/
export class ConsistentAttachmentsAndLinksSettingsImporter {
  private readonly app: App;
  private readonly pluginNoticeComponent: PluginNoticeComponent;
  private readonly settingsComponent: PluginSettingsComponent;

  public constructor(params: ConsistentAttachmentsAndLinksSettingsImporterConstructorParams) {
    this.app = params.app;
    this.pluginNoticeComponent = params.pluginNoticeComponent;
    this.settingsComponent = params.settingsComponent;
  }

  /**
  Imports the settings and shows a notice with what was imported and what cannot carry over. Nothing is saved when that
  plugin has no settings file in this vault, or when the file cannot be read.
  */
  public async importSettings(): Promise<void> {
    const dataPath = getConsistentAttachmentsAndLinksDataPath(this.app.vault.configDir);
    const fragment = createFragment();
    let data: null | Record<string, unknown>;
    try {
      data = await readConsistentAttachmentsAndLinksData(this.app.vault.adapter, this.app.vault.configDir);
    } catch (error) {
      console.error(`Could not read ${dataPath}`, error);
      fragment.appendText('Nothing imported: could not read ');
      appendCodeBlock(fragment, dataPath);
      fragment.appendText('. Try again.');
      this.pluginNoticeComponent.showNotice(fragment);
      return;
    }
    if (!data) {
      fragment.appendText('Nothing imported: this vault has no settings of ');
      appendCodeBlock(fragment, SOURCE_PLUGIN_NAME);
      fragment.appendText('.');
      this.pluginNoticeComponent.showNotice(fragment);
      return;
    }

    const imported = mapConsistentAttachmentsAndLinksSettings(data);
    await this.settingsComponent.editAndSave((settings) => {
      Object.assign(settings, imported.settings);
    });
    fragment.appendText(`Imported ${String(Object.keys(imported.settings).length)} setting(s) from `);
    appendCodeBlock(fragment, SOURCE_PLUGIN_NAME);
    fragment.appendText('.');
    appendUnsupported(fragment, imported);
    this.pluginNoticeComponent.showNotice(fragment);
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
