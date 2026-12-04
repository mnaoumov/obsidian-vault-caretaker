import type { SettingDefinitionItem } from 'obsidian';

import { ExternalAttachmentLinkMode } from '@mnaoumov/obsidian-lib/misplaced-attachment';
import {
  PATH_COMPATIBILITY_PLATFORM_LABELS,
  PATH_COMPATIBILITY_PLATFORMS
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { PluginSettingsTabBase } from '@mnaoumov/obsidian-lib/plugin/plugin-settings-tab';

import type { PluginSettings } from './plugin-settings.ts';

import {
  CheckMode,
  togglePlatform
} from './plugin-settings.ts';

const MODE_LABELS: Readonly<Record<CheckMode, string>> = {
  [CheckMode.Continuous]: 'Continuous',
  [CheckMode.OnDemand]: 'On demand'
};

const EXTERNAL_ATTACHMENT_LINK_MODE_LABELS: Readonly<Record<ExternalAttachmentLinkMode, string>> = {
  [ExternalAttachmentLinkMode.Ignore]: 'Ignore',
  [ExternalAttachmentLinkMode.Report]: 'Report',
  [ExternalAttachmentLinkMode.ReportUnowned]: 'Report unowned'
};

/**
The plugin's settings; the Commands and menus section comes from the library.
*/
export class PluginSettingsTab extends PluginSettingsTabBase<PluginSettings> {
  protected override getSettingDefinitionItems(): SettingDefinitionItem[] {
    return [
      this.settingEx({
        desc: 'Continuous checks every change as you work. On demand checks nothing until you run a check command, then keeps only the listed problems up to date, which costs a big vault nothing in between.',
        name: 'Check mode',
        render: (setting) => {
          setting.addDropdown((dropdown) => {
            dropdown.addOptions(MODE_LABELS);
            this.bind({ propertyName: 'checkMode', valueComponent: dropdown });
          });
        }
      }),
      this.settingEx({
        desc: 'Follow unambiguous heading edits and cut-and-paste moves. Each repair offers undo. Turning this off keeps problems reported without changing notes. Works in continuous mode only.',
        name: 'Automatically repair links',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'isAutoRepairEnabled', valueComponent: toggle });
          });
        },
        visible: () => this.pluginSettingsComponent.settings.checkMode === CheckMode.Continuous
      }),
      this.settingEx({
        desc: 'One vault-relative path, folder or glob per line. Use * for part of a name, ** for any folders, and ? for one character.',
        name: 'Ignore paths in Problems',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'ignoredPaths', valueComponent: multipleText });
          });
        }
      }),
      ...PATH_COMPATIBILITY_PLATFORMS.map((platform) =>
        this.settingEx({
          desc: `Report every file and folder name that ${PATH_COMPATIBILITY_PLATFORM_LABELS[platform]} cannot store, for a vault synced there.`,
          name: `Path compatibility: ${PATH_COMPATIBILITY_PLATFORM_LABELS[platform]}`,
          render: (setting) => {
            setting.addToggle((toggle) => {
              this.bind({
                componentToPluginSettingsValueConverter: (isEnabled: boolean) => togglePlatform(this.pluginSettingsComponent.settings.pathCompatibilityPlatforms, platform, isEnabled),
                pluginSettingsToComponentValueConverter: (platforms) => platforms.includes(platform),
                propertyName: 'pathCompatibilityPlatforms',
                valueComponent: toggle
              });
            });
          }
        })
      ),
      this.settingEx({
        desc: 'The length, in characters, of the deepest folder this vault is synced to. 0 uses this vault\'s own folder.',
        name: 'Longest vault folder path',
        render: (setting) => {
          setting.addNumber(($number) => {
            this.bind({ propertyName: 'maxVaultRootPathLength', valueComponent: $number });
          });
        }
      }),
      this.settingEx({
        desc: 'What a path quick fix puts in place of each character a platform forbids. Leave empty to delete the character.',
        name: 'Forbidden character replacement',
        render: (setting) => {
          setting.addText((text) => {
            this.bind({ propertyName: 'forbiddenCharacterReplacement', shouldResetSettingWhenComponentIsEmpty: false, shouldShowPlaceholderForDefaultValues: false, valueComponent: text });
          });
        }
      }),
      this.settingEx({
        desc: 'A note linking an attachment outside its own attachment folder: report every such link, only links to an attachment no linking note owns, or none.',
        name: 'Misplaced attachments',
        render: (setting) => {
          setting.addDropdown((dropdown) => {
            dropdown.addOptions(EXTERNAL_ATTACHMENT_LINK_MODE_LABELS);
            this.bind({ propertyName: 'externalAttachmentLinkMode', valueComponent: dropdown });
          });
        }
      }),
      this.settingEx({
        desc: 'The note Export problems writes. Each export replaces it.',
        name: 'Report note',
        render: (setting) => {
          setting.addText((text) => {
            this.bind({ propertyName: 'reportPath', shouldResetSettingWhenComponentIsEmpty: true, valueComponent: text });
          });
        }
      })
    ];
  }
}
