/**
@file

Converts path entries saved in the syntax `Ignore paths in Problems` and the severity overrides used before they moved
onto `PathSettings`, so a saved entry keeps its meaning.

The old syntax trimmed an entry, read `\` as `/`, dropped leading and trailing `/`, and matched the result anchored at
the vault root, with the path itself and everything inside it: `*` within one segment, `?` one character, `**` followed
by a slash zero or more folders, and any other `**` across segments; every other character, `[` included, was literal.
*/

/**
The version of the path entry syntax the saved settings are written in. Version 2 is `PathSettings`.
*/
export const PATH_ENTRY_SYNTAX_VERSION = 2;

const GLOB_CHARACTERS_REG_EXP = /[*?]/u;
const GLOBSTAR = '**';
const REG_EXP_SPECIAL_CHARACTERS_REG_EXP = /[.*+?^${}()|[\]\\/]/gu;

/**
Converts one entry of the old syntax to a `PathSettings` entry of the same meaning, letter case aside, since
`PathSettings` always matches case-insensitively.

@param entry - The entry as saved.
@returns The converted entry, or `null` for an entry that matched nothing.
*/
export function convertLegacyPathEntry(entry: string): null | string {
  const normalized = entry.trim().replaceAll('\\', '/').replaceAll(/^\/+|\/+$/gu, '');
  if (!normalized) {
    return null;
  }
  if (!GLOB_CHARACTERS_REG_EXP.test(normalized) || (normalized.includes('/') && !hasMidSegmentGlobstar(normalized))) {
    // A plain path, or a glob anchored to the vault root by its `/`, means the same in `PathSettings` once `[` is literal.
    return normalized.replaceAll('[', String.raw`\[`);
  }
  // A glob with no `/` matches a name at any depth in `PathSettings`, and a mid-segment `**` stays in one segment there.
  return String.raw`/^${toLegacyRegExpSource(normalized)}(?:\/|$)/`;
}

/**
Converts the path part of one severity override line, `<path or glob>: <check>=<level>, ...`, keeping the rest.

@param line - The line as saved.
@returns The converted line; a line with no path part is returned unchanged.
*/
export function convertLegacySeverityOverride(line: string): string {
  const colonIndex = line.lastIndexOf(':');
  if (colonIndex === -1) {
    return line;
  }
  const pattern = convertLegacyPathEntry(line.slice(0, colonIndex));
  return pattern === null ? line : `${pattern}:${line.slice(colonIndex + 1)}`;
}

function hasMidSegmentGlobstar(glob: string): boolean {
  for (const match of glob.matchAll(/\*\*/gu)) {
    const index = match.index;
    const endIndex = index + GLOBSTAR.length;
    const isSegmentStart = index === 0 || glob[index - 1] === '/';
    const isSegmentEnd = endIndex === glob.length || glob[endIndex] === '/';
    if (!isSegmentStart || !isSegmentEnd) {
      return true;
    }
  }
  return false;
}

function toLegacyRegExpSource(glob: string): string {
  return glob.split(/(?<wildcard>\*\*\/|\*\*|\*|\?)/u).map((part) => {
    switch (part) {
      case '?': {
        return '[^/]';
      }
      case '*': {
        return '[^/]*';
      }
      case '**': {
        return '.*';
      }
      case '**/': {
        return String.raw`(?:.*\/)?`;
      }
      default: {
        return part.replaceAll(REG_EXP_SPECIAL_CHARACTERS_REG_EXP, String.raw`\$&`);
      }
    }
  }).join('');
}
