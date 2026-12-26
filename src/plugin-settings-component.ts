import type { DataHandler } from '@mnaoumov/obsidian-lib/data-handler';
import type { PluginEventSource } from '@mnaoumov/obsidian-lib/plugin/plugin-event-source';
import type { GenericObject } from '@mnaoumov/typescript-lib/type-guards';

import { PluginSettingsComponentBase } from '@mnaoumov/obsidian-lib/components/plugin-settings-component';
import {
  getForbiddenCharacterReplacementValidationMessage,
  PATH_COMPATIBILITY_PLATFORMS
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { pathsValidator } from '@mnaoumov/obsidian-lib/path-settings';

import {
  isCheckFixMode,
  isFixableCheck
} from './check-fix-mode.ts';
import { RUN_MODE_GROUPS } from './check-run-mode.ts';
import { getForbiddenCharacterReplacementsValidationMessage } from './forbidden-character-replacements.ts';
import { getFrontmatterSchemasValidationMessage } from './frontmatter-schema.ts';
import {
  convertLegacyPathEntry,
  convertLegacySeverityOverride,
  PATH_ENTRY_SYNTAX_VERSION
} from './legacy-path-entries.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import {
  CheckMode,
  PluginSettings
} from './plugin-settings.ts';
import {
  getSeverityOverridesValidationMessage,
  isProblemSeverity,
  PROBLEM_CHECKS
} from './problem-severity.ts';
import { findSpellingLanguage } from './spelling-languages.ts';
import { REPORTABLE_URL_STATUSES } from './url-checker.ts';

const MAX_TIMEOUT_IN_SECONDS = 120;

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

  /**
  Converts `ignoredPaths` and the path part of `severityOverrides` saved before they took the `PathSettings` syntax, so
  each entry keeps its meaning.
  */
  protected override async onLoadRecord(record: GenericObject): Promise<void> {
    await super.onLoadRecord(record);
    if (record['pathEntrySyntaxVersion'] !== undefined) {
      return;
    }
    const ignoredPaths = record['ignoredPaths'];
    if (isStringArray(ignoredPaths)) {
      record['ignoredPaths'] = ignoredPaths.map((entry) => convertLegacyPathEntry(entry)).filter((entry) => entry !== null);
    }
    const severityOverrides = record['severityOverrides'];
    if (isStringArray(severityOverrides)) {
      record['severityOverrides'] = severityOverrides.map((line) => convertLegacySeverityOverride(line));
    }
    record['pathEntrySyntaxVersion'] = PATH_ENTRY_SYNTAX_VERSION;
  }

  protected override registerValidators(): void {
    this.registerValidator('checkFixModes', (value) => validate(Object.entries(value).every(([check, mode]) => PROBLEM_CHECKS.some((known) => known === check && isFixableCheck(known)) && isCheckFixMode(mode)), 'Choose one of the listed fix modes for every check that takes one.'));
    this.registerValidator('checkMode', (value) => validate(Object.values(CheckMode).includes(value), 'Choose one of the listed modes.'));
    this.registerValidator('checkRunModes', (value) => validate(Object.entries(value).every(([group, mode]) => RUN_MODE_GROUPS.some((known) => known === group) && Object.values(CheckMode).includes(mode)), 'Choose one of the listed modes for every group.'));
    this.registerValidator('externalAttachmentLinkMode', (value) => validate(Object.values(ExternalAttachmentLinkMode).includes(value), 'Choose one of the listed modes.'));
    this.registerValidator('externalUrlCacheHours', (value) => validate(Number.isSafeInteger(value) && value >= 0, 'Enter a whole number of hours, 0 to ask every time.'));
    this.registerValidator('checkSeverities', (value) => validate(Object.entries(value).every(([check, severity]) => PROBLEM_CHECKS.some((known) => known === check) && isProblemSeverity(severity)), 'Choose one of the listed severities for every check.'));
    this.registerValidator('severityOverrides', (value) => getSeverityOverridesValidationMessage(value));
    this.registerValidator('frontmatterSchemas', (value) => getFrontmatterSchemasValidationMessage(value));
    this.registerValidator('externalUrlSeverities', (value) => validate(REPORTABLE_URL_STATUSES.every((status) => isProblemSeverity(value[status])), 'Choose one of the listed severities for every status.'));
    this.registerValidator('externalUrlTimeoutInSeconds', (value) => validate(Number.isSafeInteger(value) && value >= 1 && value <= MAX_TIMEOUT_IN_SECONDS, `Enter a whole number of seconds from 1 to ${String(MAX_TIMEOUT_IN_SECONDS)}.`));
    this.registerValidator('forbiddenCharacterReplacement', (value) => getForbiddenCharacterReplacementValidationMessage(value));
    this.registerValidator('forbiddenCharacterReplacements', (value) => getForbiddenCharacterReplacementsValidationMessage(value));
    this.registerValidator('ignoredPaths', (value) => pathsValidator(value) ?? '');
    this.registerValidator('pathEntrySyntaxVersion', (value) => validate(value === PATH_ENTRY_SYNTAX_VERSION, 'Saved path entries are in an unknown syntax.'));
    this.registerValidator('pathCompatibilityExcludePaths', (value) => pathsValidator(value) ?? '');
    this.registerValidator('sharedAttachmentPaths', (value) => pathsValidator(value) ?? '');
    this.registerValidator('spellingExcludePaths', (value) => pathsValidator(value) ?? '');
    this.registerValidator('spellingIncludePaths', (value) => pathsValidator(value) ?? '');
    this.registerValidator('spellingLanguages', (value) => validate(value.every((code) => findSpellingLanguage(code) !== null), 'Choose only the listed languages.'));
    this.registerValidator('folderNoteFileNames', (value) => validate(value.every((name) => name.trim() !== '' && !name.includes('/')), 'Enter one file name per line, such as index.md, with no folder.'));
    this.registerValidator('treatAsAttachmentExtensions', (value) => validate(value.every((extension) => /^\.[^/]+$/u.test(extension)), 'Enter one ending per line, starting with a dot, such as .excalidraw.md.'));
    this.registerValidator('rememberedWindowsVaultRootPathLength', (value) => validate(Number.isSafeInteger(value) && value >= 0, 'Enter a whole number of characters.'));
    this.registerValidator('sidecarNoteNamePattern', (value) => validate(value.endsWith('.md') && value.includes('{{') && !value.includes('/'), 'Enter a note name ending in .md that holds {{fileName}}, {{basename}} or {{extension}}, with no folder.'));
    this.registerValidator('maxVaultRootPathLength', (value) => validate(Number.isSafeInteger(value) && value >= 0, 'Enter a whole number of characters, 0 for this vault\'s own folder.'));
    this.registerValidator('pathCompatibilityPlatforms', (value) => validate(value.every((platform) => PATH_COMPATIBILITY_PLATFORMS.includes(platform)), 'Choose only the listed platforms.'));
    this.registerValidator('reportPath', (value) => validate(/^[^\\:*?"<>|/][^\\:*?"<>|]*\.md$/u.test(value) && !value.split('/').includes('..'), 'Enter the path of a note in this vault, ending in .md.'));
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function validate(isValid: boolean, message: string): string {
  return isValid ? '' : message;
}
