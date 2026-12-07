import type { DataAdapter } from 'obsidian';

import { ExternalAttachmentLinkMode } from '@mnaoumov/obsidian-lib/misplaced-attachment';
import {
  getCurrentPathCompatibilityPlatform,
  PATH_COMPATIBILITY_PLATFORMS,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';

import type { PluginSettings } from './plugin-settings.ts';

/**
The id of `Consistent Attachments and Links`, whose settings a user who switches may import.
*/
export const CONSISTENT_ATTACHMENTS_AND_LINKS_PLUGIN_ID = 'consistent-attachments-and-links';

/**
The settings read from `Consistent Attachments and Links`, under their `Vault Caretaker` names, and the ones that have
no counterpart.
*/
export interface ConsistentAttachmentsAndLinksSettingsImport {
  /**
  The `Vault Caretaker` settings to write. A key is present only when the old file holds a value of the right type.
  */
  readonly settings: Partial<ImportableSettings>;
  /**
  The old settings set to something that cannot be carried over, each with its reason, for the user to read.
  */
  readonly unsupported: readonly UnsupportedSetting[];
}

/**
The settings an import can write: those with a counterpart in `Consistent Attachments and Links`.
*/
export type ImportableSettings = Pick<
  PluginSettings,
  | 'externalAttachmentLinkMode'
  | 'folderNoteFileNames'
  | 'forbiddenCharacterReplacement'
  | 'forbiddenCharacterReplacements'
  | 'ignoredPaths'
  | 'maxVaultRootPathLength'
  | 'pathCompatibilityExcludePaths'
  | 'pathCompatibilityPlatforms'
  | 'rememberedWindowsVaultRootPathLength'
  | 'reportPath'
  | 'sharedAttachmentPaths'
  | 'shouldAddOriginalNameAsAlias'
  | 'shouldCheckEveryPlatform'
  | 'shouldCommitBulkOperations'
  | 'shouldCreateNoteToPreserveOriginalName'
  | 'shouldNormalizeUnicodeNames'
  | 'shouldUseGitHistory'
  | 'sidecarNoteNamePattern'
  | 'treatAsAttachmentExtensions'
>;

/**
A setting of `Consistent Attachments and Links` that has no counterpart here.
*/
export interface UnsupportedSetting {
  /**
  The setting's name as its settings tab shows it.
  */
  readonly name: string;
  /**
  Why it is not imported.
  */
  readonly reason: string;
}

type BooleanSettingName = 'shouldAddOriginalNameAsAlias' | 'shouldCheckEveryPlatform' | 'shouldCommitBulkOperations' | 'shouldCreateNoteToPreserveOriginalName' | 'shouldNormalizeUnicodeNames' | 'shouldUseGitHistory';

/**
The `Exclude paths` entries split by whether `Ignore paths in Problems` reads them the same way.
*/
interface IgnoredPathsImport {
  readonly ignoredPaths: string[];
  readonly unsupportedPaths: string[];
}
type NumberSettingName = 'maxVaultRootPathLength' | 'rememberedWindowsVaultRootPathLength';
type StringArraySettingName = 'folderNoteFileNames' | 'forbiddenCharacterReplacements' | 'pathCompatibilityExcludePaths' | 'sharedAttachmentPaths' | 'treatAsAttachmentExtensions';
type StringSettingName = 'forbiddenCharacterReplacement' | 'reportPath' | 'sidecarNoteNamePattern';

const BOOLEAN_KEYS: Readonly<Record<string, BooleanSettingName>> = {
  shouldAddOriginalNameAsAlias: 'shouldAddOriginalNameAsAlias',
  shouldCommitBulkOperations: 'shouldCommitBulkOperations',
  shouldCreateNoteToPreserveOriginalName: 'shouldCreateNoteToPreserveOriginalName',
  shouldEnsurePathCompatibilityOnEveryPlatform: 'shouldCheckEveryPlatform',
  shouldNormalizeUnicodeNames: 'shouldNormalizeUnicodeNames',
  shouldUseGitHistoryForBrokenLinks: 'shouldUseGitHistory'
};

const NUMBER_KEYS: Readonly<Record<string, NumberSettingName>> = {
  maxVaultRootPathLength: 'maxVaultRootPathLength',
  rememberedWindowsVaultRootPathLength: 'rememberedWindowsVaultRootPathLength'
};

const STRING_ARRAY_KEYS: Readonly<Record<string, StringArraySettingName>> = {
  folderNoteFileNames: 'folderNoteFileNames',
  forbiddenCharacterReplacements: 'forbiddenCharacterReplacements',
  pathCompatibilityExcludePaths: 'pathCompatibilityExcludePaths',
  sharedAttachmentPaths: 'sharedAttachmentPaths',
  treatAsAttachmentExtensions: 'treatAsAttachmentExtensions'
};

const STRING_KEYS: Readonly<Record<string, StringSettingName>> = {
  consistencyReportFile: 'reportPath',
  forbiddenCharacterReplacement: 'forbiddenCharacterReplacement',
  sidecarNoteNamePattern: 'sidecarNoteNamePattern'
};

const PLATFORM_KEYS: Readonly<Record<PathCompatibilityPlatform, string>> = {
  [PathCompatibilityPlatform.Android]: 'shouldEnsurePathCompatibilityOnAndroid',
  [PathCompatibilityPlatform.Ios]: 'shouldEnsurePathCompatibilityOnIos',
  [PathCompatibilityPlatform.Linux]: 'shouldEnsurePathCompatibilityOnLinux',
  [PathCompatibilityPlatform.MacOs]: 'shouldEnsurePathCompatibilityOnMacOs',
  [PathCompatibilityPlatform.Windows]: 'shouldEnsurePathCompatibilityOnWindows'
};

/**
The path of the `data.json` of `Consistent Attachments and Links`.

@param configDirectory - The vault's configuration folder, such as `.obsidian`.
@returns The vault path.
*/
export function getConsistentAttachmentsAndLinksDataPath(configDirectory: string): string {
  return `${configDirectory}/plugins/${CONSISTENT_ATTACHMENTS_AND_LINKS_PLUGIN_ID}/data.json`;
}

/**
Maps the `data.json` of `Consistent Attachments and Links` to these settings. Its pending handovers to
`Advanced Rename and Delete Handler` and `Custom Attachment Location` are left out: they stay that plugin's.

@param data - The parsed `data.json`.
@param currentPlatform - The running platform, which that plugin turns on when its toggle was never saved.
@returns What to write, and what cannot be carried over.
*/
export function mapConsistentAttachmentsAndLinksSettings(
  data: unknown,
  currentPlatform: null | PathCompatibilityPlatform = getCurrentPathCompatibilityPlatform()
): ConsistentAttachmentsAndLinksSettingsImport {
  const settings: Partial<ImportableSettings> = {};
  const unsupported: UnsupportedSetting[] = [];
  if (!isRecord(data)) {
    return { settings, unsupported };
  }

  for (const [key, name] of Object.entries(BOOLEAN_KEYS)) {
    const value = data[key];
    if (typeof value === 'boolean') {
      settings[name] = value;
    }
  }

  for (const [key, name] of Object.entries(NUMBER_KEYS)) {
    const value = data[key];
    if (typeof value === 'number') {
      settings[name] = value;
    }
  }

  for (const [key, name] of Object.entries(STRING_KEYS)) {
    const value = data[key];
    if (typeof value === 'string') {
      settings[name] = value;
    }
  }

  for (const [key, name] of Object.entries(STRING_ARRAY_KEYS)) {
    const value = data[key];
    if (isStringArray(value)) {
      settings[name] = [...value];
    }
  }

  // That plugin starts with no folder note names and this one with `!.md` and `index.md`; an empty list is its default,
  // not a choice, so it does not take this plugin's defaults away.
  if (settings.folderNoteFileNames?.length === 0) {
    delete settings.folderNoteFileNames;
  }

  if (isExternalAttachmentLinkMode(data['externalAttachmentLinkMode'])) {
    settings.externalAttachmentLinkMode = data['externalAttachmentLinkMode'];
  }

  const { ignoredPaths, unsupportedPaths } = readIgnoredPaths(data);
  if (ignoredPaths.length > 0) {
    settings.ignoredPaths = ignoredPaths;
  }
  if (unsupportedPaths.length > 0) {
    unsupported.push({
      name: 'Exclude paths',
      reason: `Ignore paths in Problems takes paths and the globs *, ** and ?, but no regular expression, escape or [ ] class. Not imported: ${unsupportedPaths.join(', ')}`
    });
  }

  if (PATH_COMPATIBILITY_PLATFORMS.some((platform) => typeof data[PLATFORM_KEYS[platform]] === 'boolean')) {
    settings.pathCompatibilityPlatforms = PATH_COMPATIBILITY_PLATFORMS.filter((platform) => {
      const value = data[PLATFORM_KEYS[platform]];
      return typeof value === 'boolean' ? value : platform === currentPlatform;
    });
  }

  const includePaths = data['includePaths'];
  if (isStringArray(includePaths) && includePaths.length > 0) {
    unsupported.push({
      name: 'Include paths',
      reason: `Vault Caretaker checks every path. To hide the rest, list them in Ignore paths in Problems. It was: ${includePaths.join(', ')}`
    });
  }

  return { settings, unsupported };
}

/**
Reads the `data.json` of `Consistent Attachments and Links`.

@param adapter - The vault's data adapter.
@param configDirectory - The vault's configuration folder, such as `.obsidian`.
@returns The parsed object, or `null` when there is no such file or it does not hold a JSON object.
*/
export async function readConsistentAttachmentsAndLinksData(adapter: Pick<DataAdapter, 'exists' | 'read'>, configDirectory: string): Promise<null | Record<string, unknown>> {
  const path = getConsistentAttachmentsAndLinksDataPath(configDirectory);
  if (!await adapter.exists(path)) {
    return null;
  }

  try {
    const data = JSON.parse(await adapter.read(path)) as unknown;
    return isRecord(data) ? data : null;
  } catch (error) {
    console.warn(`Could not read ${path}`, error);
    return null;
  }
}

function isExternalAttachmentLinkMode(value: unknown): value is ExternalAttachmentLinkMode {
  return Object.values(ExternalAttachmentLinkMode).some((mode) => mode === value);
}

/**
Whether an `Exclude paths` entry means the same in `Ignore paths in Problems`: a path or a glob of `*`, `**` and `?`.
A `/regular expression/flags`, a `\` escape and a `[ ]` class have no counterpart there.
*/
function isPortablePathEntry(entry: string): boolean {
  return !/^\/.*\/[a-z]*$/u.test(entry) && !/[\\[\]{}]/u.test(entry);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

/**
`excludePaths`, plus the keys it replaced (`ignoreFiles`, regular expressions, and `ignoreFolders`, literal folders),
split into the entries `ignoredPaths` reads the same way and the ones it cannot.
*/
function readIgnoredPaths(data: Record<string, unknown>): IgnoredPathsImport {
  const ignoredPaths: string[] = [];
  const unsupportedPaths: string[] = [];
  const excludePaths = data['excludePaths'];
  for (const entry of isStringArray(excludePaths) ? excludePaths : []) {
    (isPortablePathEntry(entry) ? ignoredPaths : unsupportedPaths).push(entry);
  }

  const ignoreFiles = data['ignoreFiles'];
  if (isStringArray(ignoreFiles)) {
    unsupportedPaths.push(...ignoreFiles.map((pattern) => `/${pattern}$/`));
  }

  const ignoreFolders = data['ignoreFolders'];
  for (const folder of isStringArray(ignoreFolders) ? ignoreFolders : []) {
    // A literal folder holding a wildcard would become a glob here.
    (isPortablePathEntry(folder) && !/[*?]/u.test(folder) ? ignoredPaths : unsupportedPaths).push(folder);
  }

  return { ignoredPaths, unsupportedPaths };
}
