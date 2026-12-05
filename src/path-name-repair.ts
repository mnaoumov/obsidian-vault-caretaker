import type { TAbstractFile } from 'obsidian';

import {
  isFile,
  isFolder
} from '@mnaoumov/obsidian-lib/file-system';
import { repairName } from '@mnaoumov/obsidian-lib/path-compatibility';

import type { PathRepairScope } from './problem-fixes.ts';

import { applyForbiddenCharacterReplacements } from './forbidden-character-replacements.ts';

/**
The basename and extension of a name, split as Obsidian splits a file name.
*/
export interface SplitName {
  readonly basename: string;
  readonly extension: string;
}

const NO_REPLACEMENTS: ReadonlyMap<string, string> = new Map();

/**
The vault path of the folder an item sits in, empty at the vault root.
*/
export function getItemParentPath(file: TAbstractFile): string {
  return !file.parent || file.parent.path === '/' ? '' : file.parent.path;
}

/**
Joins a parent path from {@link getItemParentPath} and a name.
*/
export function joinPath(parentPath: string, name: string): string {
  return parentPath === '' ? name : `${parentPath}/${name}`;
}

/**
The name an item would be repaired to under the current rules: the per-character replacements first, then the fallback
replacement and the length limits.

@param basenameOverride - A basename to repair instead of the item's own, for a retry with a shorter name.
@returns The repaired name, or `null` when no name survives the repair.
*/
export function repairItemName(file: TAbstractFile, scope: PathRepairScope, basenameOverride?: string): null | string {
  const { basename, extension } = splitItemName(file);
  const replacements = scope.forbiddenCharacterReplacements ?? NO_REPLACEMENTS;
  return repairName({
    basename: applyForbiddenCharacterReplacements({ name: basenameOverride ?? basename, platforms: scope.platforms, replacements }),
    extension: applyForbiddenCharacterReplacements({ name: extension, platforms: scope.platforms, replacements }),
    forbiddenCharacterReplacement: scope.forbiddenCharacterReplacement,
    isFolder: isFolder(file),
    maxVaultRootPathLength: scope.maxVaultRootPathLength,
    parentPath: getItemParentPath(file),
    platforms: scope.platforms
  });
}

/**
Splits an item's name, or another name given for it, into basename and extension. A folder has no extension.
*/
export function splitItemName(file: TAbstractFile, name?: string): SplitName {
  if (!isFile(file)) {
    return { basename: name ?? file.name, extension: '' };
  }
  if (name === undefined) {
    return { basename: file.basename, extension: file.extension };
  }
  const dotIndex = name.lastIndexOf('.');
  return dotIndex <= 0 ? { basename: name, extension: '' } : { basename: name.slice(0, dotIndex), extension: name.slice(dotIndex + 1) };
}
