import type { DataHandler } from '@mnaoumov/obsidian-lib/data-handler';
import type { PluginEventSource } from '@mnaoumov/obsidian-lib/plugin/plugin-event-source';

import { PluginSettingsComponentBase } from '@mnaoumov/obsidian-lib/components/plugin-settings-component';
import { ExternalAttachmentLinkMode } from '@mnaoumov/obsidian-lib/misplaced-attachment';
import {
  getForbiddenCharacterReplacementValidationMessage,
  PATH_COMPATIBILITY_PLATFORMS
} from '@mnaoumov/obsidian-lib/path-compatibility';

import {
  CheckMode,
  PluginSettings
} from './plugin-settings.ts';

interface PluginSettingsComponentConstructorParams {
  readonly dataHandler: DataHandler;
  readonly pluginEventSource: PluginEventSource;
}

/**
Loads, validates and saves the settings. A saved value that does not validate reads as its default.
*/
export class PluginSettingsComponent extends PluginSettingsComponentBase<PluginSettings> {
  public constructor(params: PluginSettingsComponentConstructorParams) {
    super({ ...params, pluginSettingsClass: PluginSettings });
  }

  protected override registerValidators(): void {
    this.registerValidator('checkMode', (value) => validate(Object.values(CheckMode).includes(value), 'Choose one of the listed modes.'));
    this.registerValidator('externalAttachmentLinkMode', (value) => validate(Object.values(ExternalAttachmentLinkMode).includes(value), 'Choose one of the listed modes.'));
    this.registerValidator('forbiddenCharacterReplacement', (value) => getForbiddenCharacterReplacementValidationMessage(value));
    this.registerValidator('maxVaultRootPathLength', (value) => validate(Number.isSafeInteger(value) && value >= 0, 'Enter a whole number of characters, 0 for this vault\'s own folder.'));
    this.registerValidator('pathCompatibilityPlatforms', (value) => validate(value.every((platform) => PATH_COMPATIBILITY_PLATFORMS.includes(platform)), 'Choose only the listed platforms.'));
    this.registerValidator('reportPath', (value) => validate(/^[^\\:*?"<>|/][^\\:*?"<>|]*\.md$/u.test(value) && !value.split('/').includes('..'), 'Enter the path of a note in this vault, ending in .md.'));
  }
}

function validate(isValid: boolean, message: string): string {
  return isValid ? '' : message;
}
