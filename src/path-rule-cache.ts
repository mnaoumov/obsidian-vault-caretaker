import { PathSettings } from '@mnaoumov/obsidian-lib/path-settings';

import { parseForbiddenCharacterReplacements } from './forbidden-character-replacements.ts';

/**
Whether the names under a path are left out of the path checks.
*/
export type PathExclusion = (path: string, isFolder: boolean) => boolean;

/**
Parses the path rule settings once per distinct value, since the path checks read them for every item.
*/
export class PathRuleCache {
  private exclusion: PathExclusion = isExcludedByNothing;
  private exclusionKey = '[]';
  private replacements: ReadonlyMap<string, string> = new Map();
  private replacementsKey = '[]';
  /**
  The exclusion matcher for `pathCompatibilityExcludePaths`, in the `PathSettings` syntax: plain paths, globs and
  `/regular expressions/flags`.
  */
  public getExclusion(excludePaths: readonly string[]): PathExclusion {
    const key = JSON.stringify(excludePaths);
    if (key !== this.exclusionKey) {
      const pathSettings = new PathSettings();
      pathSettings.excludePaths = [...excludePaths];
      this.exclusion = excludePaths.length === 0 ? isExcludedByNothing : (path, isFolder): boolean => pathSettings.isPathIgnored(path, isFolder);
      this.exclusionKey = key;
    }
    return this.exclusion;
  }

  /**
  The per-character replacements for `forbiddenCharacterReplacements`.
  */
  public getReplacements(lines: readonly string[]): ReadonlyMap<string, string> {
    const key = JSON.stringify(lines);
    if (key !== this.replacementsKey) {
      this.replacements = parseForbiddenCharacterReplacements(lines);
      this.replacementsKey = key;
    }
    return this.replacements;
  }
}

const MAX_CACHED_MATCHERS = 100;
const matcherCache = new Map<string, PathSettings>();

/**
Writes a vault path as a `PathSettings` plain-path entry, escaping the characters that would make it a glob.
*/
export function escapePathSettingsEntry(path: string): string {
  return path.replaceAll(/[*?[\\]/gu, (char) => `\\${char}`);
}

/**
Whether a path is matched by any of the entries, in the `PathSettings` syntax: plain paths and folders, globs (`*`,
`**`, `?`, `[abc]`) and `/regular expressions/flags`, all case-insensitive. A list holding an entry that does not
compile matches nothing, as `PathSettings` does.

@param path - The vault-relative path.
@param entries - The entries, such as `Ignore paths in Problems`.
@param isFolder - Whether the path is a folder, read only by a folder-only glob (one ending in `/`).
*/
export function isPathMatchedByEntries(path: string, entries: readonly string[], isFolder = false): boolean {
  if (entries.length === 0) {
    return false;
  }
  const key = JSON.stringify(entries);
  let pathSettings = matcherCache.get(key);
  if (!pathSettings) {
    if (matcherCache.size >= MAX_CACHED_MATCHERS) {
      matcherCache.clear();
    }
    pathSettings = new PathSettings();
    pathSettings.excludePaths = [...entries];
    matcherCache.set(key, pathSettings);
  }
  return pathSettings.isPathIgnored(path, isFolder);
}

function isExcludedByNothing(): boolean {
  return false;
}
