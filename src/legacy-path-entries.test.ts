import {
  describe,
  expect,
  it
} from 'vitest';

import {
  convertLegacyPathEntry,
  convertLegacySeverityOverride
} from './legacy-path-entries.ts';
import { isPathMatchedByEntries } from './path-rule-cache.ts';

/**
The matcher `Ignore paths in Problems` used before `PathSettings`, kept here as the meaning each conversion must keep.
*/
function isLegacyMatch(path: string, entry: string): boolean {
  const normalized = entry.trim().replaceAll('\\', '/').replaceAll(/^\/+|\/+$/gu, '');
  if (!normalized) {
    return false;
  }
  const expression = normalized.split(/(?<wildcard>\*\*\/|\*\*|\*|\?)/u).map((part) => {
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
        return '(?:.*/)?';
      }
      default: {
        return part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      }
    }
  }).join('');
  return new RegExp(`^(?:${expression})(?:/.*)?$`, 'u').test(path);
}

const PATHS = [
  'a.md',
  'notes/a.md',
  'notes',
  'notes2/a.md',
  'a[1].md',
  'a1.md',
  'deep/folder/x.tldraw.md',
  'x.tldraw.md',
  'Archive/2020/old.md',
  'Archive',
  'a/x.md',
  'a/xx.md',
  'ab/c/d.md',
  'a/b/c/d.md',
  'draft.md',
  'folder/draft.md'
];

const ENTRIES = [
  'notes',
  ' notes/ ',
  'a[1].md',
  '*.tldraw.md',
  '?.md',
  'Archive/**',
  '**/draft.md',
  'a/*.md',
  String.raw`/a\?.md/`,
  'a**/d.md',
  'a/**/d.md',
  '**',
  'a(b)+.md'
];

describe('convertLegacyPathEntry', () => {
  it.each(ENTRIES)('keeps the meaning of %j for every sample path', (entry) => {
    const converted = convertLegacyPathEntry(entry);
    expect(converted).not.toBeNull();
    for (const path of PATHS) {
      expect({ isMatch: isPathMatchedByEntries(path, [converted ?? '']), path }).toEqual({ isMatch: isLegacyMatch(path, entry), path });
    }
  });

  it('keeps plain paths and anchored globs as written, with [ escaped', () => {
    expect(convertLegacyPathEntry('Archive')).toBe('Archive');
    expect(convertLegacyPathEntry('Archive/**')).toBe('Archive/**');
    expect(convertLegacyPathEntry('**/draft.md')).toBe('**/draft.md');
    expect(convertLegacyPathEntry('a[1].md')).toBe(String.raw`a\[1].md`);
  });

  it('writes a glob with no / as the regular expression of its old, root-anchored meaning', () => {
    expect(convertLegacyPathEntry('*.md')).toBe(String.raw`/^[^/]*\.md(?:\/|$)/`);
  });

  it('drops an entry that matched nothing', () => {
    expect(convertLegacyPathEntry(' / ')).toBeNull();
  });
});

describe('convertLegacySeverityOverride', () => {
  it('converts the path part and keeps the levels', () => {
    expect(convertLegacySeverityOverride('*.md: *=off')).toBe(String.raw`/^[^/]*\.md(?:\/|$)/: *=off`);
    expect(convertLegacySeverityOverride('Templates/**: broken-link=off')).toBe('Templates/**: broken-link=off');
  });

  it('leaves a line with no path part as it is', () => {
    expect(convertLegacySeverityOverride('broken-link=off')).toBe('broken-link=off');
    expect(convertLegacySeverityOverride(': *=off')).toBe(': *=off');
  });
});
