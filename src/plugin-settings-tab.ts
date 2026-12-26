import type { SettingDefinitionItem } from 'obsidian';

import {
  PATH_COMPATIBILITY_PLATFORM_LABELS,
  PATH_COMPATIBILITY_PLATFORMS
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { PluginSettingsTabBase } from '@mnaoumov/obsidian-lib/plugin/plugin-settings-tab';

import type { CheckGroup } from './check-run-mode.ts';
import type { PluginSettings } from './plugin-settings.ts';
import type { ProblemCheck } from './problem-severity.ts';
import type { ReportableUrlStatus } from './url-checker.ts';

import {
  FIX_MODE_LABELS,
  FIX_MODES,
  getCheckFixMode,
  isFixableCheck,
  parseCheckFixMode,
  setCheckFixMode
} from './check-fix-mode.ts';
import {
  getChosenRunMode,
  getGroupChecks,
  isGroupOff,
  RUN_MODE_GROUP_LABELS,
  RUN_MODE_GROUPS,
  setCheckRunMode
} from './check-run-mode.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import {
  CheckMode,
  togglePlatform
} from './plugin-settings.ts';
import {
  DEFAULT_CHECK_SEVERITIES,
  getCheckSeverity,
  isCheckEnabled,
  isProblemSeverity,
  PROBLEM_CHECK_LABELS,
  PROBLEM_CHECKS,
  PROBLEM_SEVERITIES,
  PROBLEM_SEVERITY_LABELS,
  ProblemSeverity
} from './problem-severity.ts';
import { SPELLING_DICTIONARY_HOST } from './spelling-dictionary-loader.ts';
import { SPELLING_LANGUAGES } from './spelling-languages.ts';
import {
  REPORTABLE_URL_STATUSES,
  URL_STATUS_LABELS
} from './url-checker.ts';

/**
The dropdown options, highest level first.
*/
const SEVERITY_OPTIONS: Readonly<Record<string, string>> = Object.fromEntries(PROBLEM_SEVERITIES.map((severity) => [severity, PROBLEM_SEVERITY_LABELS[severity]]));

/**
The fix mode dropdown options, report only first.
*/
const FIX_MODE_OPTIONS: Readonly<Record<string, string>> = Object.fromEntries(FIX_MODES.map((mode) => [mode, FIX_MODE_LABELS[mode]]));

const URL_STATUS_DESCRIPTIONS: Readonly<Record<ReportableUrlStatus, string>> = {
  'gone': 'The site says the page does not exist (HTTP 404 or 410).',
  'moved': 'The page has moved for good to another address. A quick fix puts the new address in the note.',
  'needs-login': 'The site asks for a sign-in, or refuses automated checks (HTTP 401 or 403). The page may open fine in your browser.',
  'not-checked': 'Addresses that were skipped: local and private network addresses, the skip list, and sites that limited the requests.',
  'site-error': 'The site answered with an error, such as HTTP 500.',
  'unreachable': 'No answer: the host name does not exist, the connection failed, or the site took too long. It may need a VPN or a network this device is not on.'
};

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
        desc: 'After Obsidian\'s Copy link to block writes a random block id, show a notice that renames it to words from the block, with every link to it.',
        name: 'Offer readable block ids',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldOfferReadableBlockIdRename', valueComponent: toggle });
          });
        }
      }),
      ...RUN_MODE_GROUPS.map((group) =>
        this.settingEx({
          desc: getRunModeDescription(group),
          disabled: () => isGroupOff(group, this.pluginSettingsComponent.settings),
          name: `Run: ${RUN_MODE_GROUP_LABELS[group]}`,
          render: (setting) => {
            setting.addDropdown((dropdown) => {
              dropdown.addOptions(MODE_LABELS);
              this.bind({
                componentToPluginSettingsValueConverter: (mode: string) => setCheckRunMode(this.pluginSettingsComponent.settings.checkRunModes, group, parseCheckMode(mode)),
                pluginSettingsToComponentValueConverter: (modes) => getChosenRunMode(group, { checkMode: CheckMode.Continuous, checkRunModes: modes }),
                propertyName: 'checkRunModes',
                valueComponent: dropdown
              });
            });
          },
          visible: () => this.pluginSettingsComponent.settings.checkMode === CheckMode.Continuous
        })
      ),
      this.settingEx({
        desc: 'One vault-relative path, folder, glob or /regular expression/ per line, such as Archive, **/*.tldraw.md or /draft\\.md$/. In a glob, * is part of a name, ** any folders, ? one character and [abc] one of them; a glob with no / matches a name in any folder. Letter case is ignored.',
        name: 'Ignore paths in Problems',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'ignoredPaths', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: 'Hold every name to the rules of every platform at once, whatever the platform toggles below say.',
        name: 'Path compatibility: every platform',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldCheckEveryPlatform', valueComponent: toggle });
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
          },
          visible: () => !this.pluginSettingsComponent.settings.shouldCheckEveryPlatform
        })
      ),
      this.settingEx({
        desc: 'Report every file and folder name stored on disk in a Unicode form other than NFC, such as a letter stored as a base letter plus a combining mark. Sync, git and backup tools see the two forms as two different names. Its quick fix stores the name in NFC without renaming it in the vault, so no link changes.',
        name: 'Unicode name form',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldNormalizeUnicodeNames', valueComponent: toggle });
          });
        }
      }),
      this.settingEx({
        desc: 'The length, in characters, of the deepest folder this vault is synced to. 0 uses this vault\'s own folder, or, while Windows is checked, the longest Windows vault folder any device has opened this vault from, when that is longer.',
        name: 'Longest vault folder path',
        render: (setting) => {
          setting.addNumber(($number) => {
            this.bind({ propertyName: 'maxVaultRootPathLength', valueComponent: $number });
          });
        }
      }),
      this.settingEx({
        desc: 'The length, in characters, of the longest Windows vault folder any device has opened this vault from. Recorded on each Windows device and synced with the settings. Set it to 0 to forget it.',
        name: 'Remembered Windows vault folder path',
        render: (setting) => {
          setting.addNumber(($number) => {
            this.bind({ propertyName: 'rememberedWindowsVaultRootPathLength', valueComponent: $number });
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
        desc: 'Per-character replacements that win over the one above, one <character>=<replacement> line each, such as ":= -", "[=(" or "?=", which deletes the character. Everything after = is the replacement, spaces included, and it must be valid in a file name on every platform.',
        name: 'Forbidden character replacements',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'forbiddenCharacterReplacements', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: 'Names in these paths are neither reported by the path checks nor renamed by Fix incompatible paths, but their links are still checked. For names another tool owns, such as a Calibre library. One plain path, glob or /regular expression/ per line.',
        name: 'Keep names unchanged in these paths',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'pathCompatibilityExcludePaths', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: 'When Fix incompatible paths renames an item, add its original name to the aliases of the note that describes it: the note itself, a folder\'s folder note, or an attachment\'s sidecar note. The original name is also written to title when the note has none.',
        name: 'Add the original name as an alias',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldAddOriginalNameAsAlias', valueComponent: toggle });
          });
        }
      }),
      this.settingEx({
        desc: 'The note that carries an attachment\'s original name, beside it. Tokens: {{fileName}}, {{basename}}, {{extension}}. The default makes diagram.png answer diagram.png.md. A renamed attachment\'s sidecar note is renamed with it.',
        name: 'Sidecar note name',
        render: (setting) => {
          setting.addText((text) => {
            this.bind({ propertyName: 'sidecarNoteNamePattern', shouldResetSettingWhenComponentIsEmpty: true, valueComponent: text });
          });
        }
      }),
      this.settingEx({
        desc: 'When a renamed folder has no folder note, or an attachment no sidecar note, create one to hold the original name. Off: nothing new appears on disk.',
        name: 'Create a note to preserve the original name',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldCreateNoteToPreserveOriginalName', valueComponent: toggle });
          });
        }
      }),
      this.settingEx({
        desc: 'When the vault is in a git repository, commit each run of Fix incompatible paths and Fix all unambiguous on its own, so one git revert or the Undo a bulk operation... command undoes it. Desktop only.',
        name: 'Commit bulk operations',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldCommitBulkOperations', valueComponent: toggle });
          });
        }
      }),
      this.settingEx({
        desc: 'At the next start that finds the settings of Consistent Attachments and Links in this vault, offer to import them. Turns itself off once the offer is answered with Import or Dismiss.',
        name: 'Offer to import Consistent Attachments and Links settings',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({
              componentToPluginSettingsValueConverter: (isOffered: boolean) => !isOffered,
              pluginSettingsToComponentValueConverter: (isAnswered: boolean) => !isAnswered,
              propertyName: 'isConsistentAttachmentsAndLinksImportAnswered',
              valueComponent: toggle
            });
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
        desc: 'Folders, globs or /regular expressions/ where any note may keep attachments, one per line. A link into one of them is never reported as misplaced.',
        name: 'Shared attachment paths',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'sharedAttachmentPaths', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: 'An attachment in a subfolder of the note\'s attachment folder, such as Attachments/Diagrams for Attachments, is in place. Never applies when that folder is the vault root or the note\'s own folder.',
        name: 'Accept subfolders of the attachment folder',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldAcceptAttachmentSubfolders', valueComponent: toggle });
          });
        }
      }),
      this.settingEx({
        desc: 'Notes whose file name ends with one of these, one per line, are judged as attachments by the misplaced-attachment check, such as .excalidraw.md drawings.',
        name: 'Treat as attachments',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'treatAsAttachmentExtensions', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: 'The file names a folder note is stored under, one per line, such as index.md. A moved folder note is then matched by its folder\'s name when a broken link looks for candidates.',
        name: 'Folder note file names',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'folderNoteFileNames', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: 'On desktop, when a broken link\'s quick fixes are asked for, read the renames in the git history of the repository the vault is in. It is the strongest evidence of where a missing file went.',
        name: 'Use git history for broken links',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldUseGitHistory', valueComponent: toggle });
          });
        }
      }),
      ...PROBLEM_CHECKS.flatMap((check) => [
        this.settingEx({
          desc: `Default: ${PROBLEM_SEVERITY_LABELS[DEFAULT_CHECK_SEVERITIES[check]]}. Error and Warning are problems to fix, Info is a fact worth knowing, Suggestion is an improvement you may take, and Off stops the check. Id for severity overrides: ${check}.`,
          name: `Severity: ${PROBLEM_CHECK_LABELS[check]}`,
          render: (setting) => {
            setting.addDropdown((dropdown) => {
              dropdown.addOptions(SEVERITY_OPTIONS);
              this.bind({
                componentToPluginSettingsValueConverter: (severity: string) => setCheckSeverity(this.pluginSettingsComponent.settings.checkSeverities, check, parseSeverity(severity)),
                pluginSettingsToComponentValueConverter: (severities) => getCheckSeverity(check, { checkSeverities: severities, externalUrlSeverities: this.pluginSettingsComponent.settings.externalUrlSeverities }),
                propertyName: 'checkSeverities',
                valueComponent: dropdown
              });
            });
          }
        }),
        ...(isFixableCheck(check) ? [this.getFixModeSetting(check)] : [])
      ]),
      this.settingEx({
        desc: 'A different level for some paths, one rule per line: a path, folder, glob or /regular expression/ as in Ignore paths in Problems, a colon, then check=level entries separated by commas, such as Templates/**: broken-link=off or Archive: *=info. Each check\'s id is shown under its severity; external-url covers every web address and * every check. A later line wins over an earlier one.',
        name: 'Severity overrides',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'severityOverrides', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: 'JSON Schemas (draft 2020-12, .json, .yaml or .yml files in the vault) that notes\' properties must follow, one per line: a path, folder, glob or /regular expression/ as in Ignore paths in Problems, a colon, then the schema file, such as Notes/**: Meta/note.schema.yaml. A line with the schema file alone covers every note, and a note covered by several lines must follow each. A relative $ref in a schema names another schema file of the vault. Each note is checked from Obsidian\'s cache of its properties, so no note is read.',
        name: 'Property schemas',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'frontmatterSchemas', valueComponent: multipleText });
          });
        }
      }),
      this.settingEx({
        desc: `The languages your file and folder names are written in. A word is right when the dictionary of any chosen language knows it, and a word in an alphabet none of them uses is not checked. Each dictionary (0.5 to 10 MB) is downloaded once per device from ${SPELLING_DICTIONARY_HOST}, only while one of the spelling checks is on; no name is ever sent.`,
        name: 'Spelling: languages',
        render: (setting) => {
          setting.addMultipleDropdown((dropdown) => {
            dropdown.addOptions(Object.fromEntries(SPELLING_LANGUAGES.map((language) => [language.code, language.name])));
            this.bind({ propertyName: 'spellingLanguages', valueComponent: dropdown });
          });
        },
        visible: () => this.isSpellingCheckEnabled()
      }),
      this.settingEx({
        desc: 'Words the spelling checks take as right, one per line, in any letter case, such as names of people and products. The Add to accepted words quick fix adds to this list.',
        name: 'Spelling: accepted words',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'acceptedWords', valueComponent: multipleText });
          });
        },
        visible: () => this.isSpellingCheckEnabled()
      }),
      this.settingEx({
        desc: 'Check the spelling of names in these paths only, one path, folder, glob or /regular expression/ per line, as in Ignore paths in Problems. Leave empty to check every name.',
        name: 'Spelling: include paths',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'spellingIncludePaths', valueComponent: multipleText });
          });
        },
        visible: () => this.isSpellingCheckEnabled()
      }),
      this.settingEx({
        desc: 'Never check the spelling of names in these paths, one per line, even in an included one. A folder is skipped with everything in it. To skip every folder of one name, however deep, write **/ before it: **/Archive.',
        name: 'Spelling: exclude paths',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'spellingExcludePaths', valueComponent: multipleText });
          });
        },
        visible: () => this.isSpellingCheckEnabled()
      }),
      this.settingEx({
        desc: 'Check the spelling of attachment names too. Off: only the names of notes and folders are checked.',
        name: 'Spelling: check attachment names',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'shouldCheckAttachmentNameSpelling', valueComponent: toggle });
          });
        },
        visible: () => this.isSpellingCheckEnabled()
      }),
      this.settingEx({
        desc: 'When a check command runs, also ask each website linked from the checked notes whether the page still opens. This sends a request to every site the notes link, which uses data and tells each site which of its pages the notes hold. Nothing is sent until a check command runs.',
        name: 'Check web addresses',
        render: (setting) => {
          setting.addToggle((toggle) => {
            this.bind({ propertyName: 'isExternalUrlCheckEnabled', valueComponent: toggle });
          });
        }
      }),
      ...REPORTABLE_URL_STATUSES.map((status) =>
        this.settingEx({
          desc: URL_STATUS_DESCRIPTIONS[status],
          name: `Web addresses: ${URL_STATUS_LABELS[status]}`,
          render: (setting) => {
            setting.addDropdown((dropdown) => {
              dropdown.addOptions(SEVERITY_OPTIONS);
              this.bind({
                componentToPluginSettingsValueConverter: (severity: string) => ({ ...this.pluginSettingsComponent.settings.externalUrlSeverities, [status]: parseSeverity(severity) }),
                pluginSettingsToComponentValueConverter: (severities) => severities[status],
                propertyName: 'externalUrlSeverities',
                valueComponent: dropdown
              });
            });
          },
          visible: () => this.pluginSettingsComponent.settings.isExternalUrlCheckEnabled
        })
      ),
      this.settingEx({
        desc: 'One host name or address per line. A host name such as example.com also covers its subdomains. An address skips exactly that page; end it with * to skip every page under it.',
        name: 'Web addresses to skip',
        render: (setting) => {
          setting.addMultipleText((multipleText) => {
            this.bind({ propertyName: 'externalUrlIgnorePatterns', valueComponent: multipleText });
          });
        },
        visible: () => this.pluginSettingsComponent.settings.isExternalUrlCheckEnabled
      }),
      this.settingEx({
        desc: 'How many seconds a site has to answer before its address is reported as unreachable.',
        name: 'Web address timeout',
        render: (setting) => {
          setting.addNumber(($number) => {
            this.bind({ propertyName: 'externalUrlTimeoutInSeconds', valueComponent: $number });
          });
        },
        visible: () => this.pluginSettingsComponent.settings.isExternalUrlCheckEnabled
      }),
      this.settingEx({
        desc: 'How many hours an answer is reused before the site is asked again. 0 asks every time.',
        name: 'Remember web address answers',
        render: (setting) => {
          setting.addNumber(($number) => {
            this.bind({ propertyName: 'externalUrlCacheHours', valueComponent: $number });
          });
        },
        visible: () => this.pluginSettingsComponent.settings.isExternalUrlCheckEnabled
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

  /**
  The fix mode of one check that takes one, beside its severity; disabled while the check is `Off`.
  */
  private getFixModeSetting(check: ProblemCheck): SettingDefinitionItem {
    return this.settingEx({
      desc: 'Report only leaves each problem for you. Fix automatically applies its one quick fix as soon as it is found, or at the end of a check command, with a notice that names each change and an Undo. Fix after confirming shows the fixes first. Only a problem with exactly one fix is fixed, and never in a note while you type in it.',
      disabled: () => !isCheckEnabled(check, this.pluginSettingsComponent.settings),
      name: `Fix: ${PROBLEM_CHECK_LABELS[check]}`,
      render: (setting) => {
        setting.addDropdown((dropdown) => {
          dropdown.addOptions(FIX_MODE_OPTIONS);
          this.bind({
            componentToPluginSettingsValueConverter: (mode: string) => setCheckFixMode(this.pluginSettingsComponent.settings.checkFixModes, check, parseCheckFixMode(mode)),
            pluginSettingsToComponentValueConverter: (modes) => getCheckFixMode(check, { checkFixModes: modes }),
            propertyName: 'checkFixModes',
            valueComponent: dropdown
          });
        });
      }
    });
  }

  /**
  Whether the settings of the spelling checks matter.
  */
  private isSpellingCheckEnabled(): boolean {
    return !isGroupOff('spelling', this.pluginSettingsComponent.settings);
  }
}

/**
What a group's run mode setting says: the checks it covers, and why links bind misplaced attachments.
*/
export function getRunModeDescription(group: CheckGroup): string {
  const checks = getGroupChecks(group).map((check) => PROBLEM_CHECK_LABELS[check].toLowerCase()).join(', ');
  const note = group === 'misplaced-attachments' ? ' Runs on demand while links do, since it is judged from the links.' : '';
  return `When these checks run: ${checks}. On demand runs them only from a check command, then follows only the notes they list.${note} Disabled while every one of them is set to Off.`;
}

/**
Reads a run mode from the dropdown; anything else is continuous.
*/
export function parseCheckMode(value: string): CheckMode {
  const modes: Partial<Record<string, CheckMode>> = { [CheckMode.Continuous]: CheckMode.Continuous, [CheckMode.OnDemand]: CheckMode.OnDemand };
  return modes[value] ?? CheckMode.Continuous;
}

/**
The saved levels after one check is set: a check set back to its default is dropped, so a later change of the
default reaches it.
*/
export function setCheckSeverity(
  severities: Readonly<Partial<Record<ProblemCheck, ProblemSeverity>>>,
  check: ProblemCheck,
  severity: ProblemSeverity
): Partial<Record<ProblemCheck, ProblemSeverity>> {
  const next = { ...severities };
  if (severity === DEFAULT_CHECK_SEVERITIES[check]) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The key is one of the listed checks.
    delete next[check];
  } else {
    next[check] = severity;
  }
  return next;
}

function parseSeverity(value: string): ProblemSeverity {
  return isProblemSeverity(value) ? value : ProblemSeverity.Off;
}
