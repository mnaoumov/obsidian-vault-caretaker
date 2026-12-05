import {
  describe,
  expect,
  it
} from 'vitest';

import {
  escapePathSettingsEntry,
  PathRuleCache
} from './path-rule-cache.ts';

describe('PathRuleCache', () => {
  it('matches nothing with no exclusions, also after the list is emptied', () => {
    const cache = new PathRuleCache();
    expect(cache.getExclusion([])('a.md', false)).toBe(false);
    expect(cache.getExclusion(['a.md'])('a.md', false)).toBe(true);
    expect(cache.getExclusion([])('a.md', false)).toBe(false);
  });

  it('matches a plain folder and everything under it, and a glob', () => {
    const isExcluded = new PathRuleCache().getExclusion(['Calibre', '**/*.tmp']);
    expect(isExcluded('Calibre', true)).toBe(true);
    expect(isExcluded('Calibre/Author/book.epub', false)).toBe(true);
    expect(isExcluded('Notes/x.tmp', false)).toBe(true);
    expect(isExcluded('Notes/x.md', false)).toBe(false);
  });

  it('reuses the parsed rules while the setting is unchanged', () => {
    const cache = new PathRuleCache();
    expect(cache.getExclusion(['A'])).toBe(cache.getExclusion(['A']));
    expect(cache.getExclusion(['A'])).not.toBe(cache.getExclusion(['B']));
    expect(cache.getReplacements(['?='])).toBe(cache.getReplacements(['?=']));
    expect([...cache.getReplacements([':= -'])]).toEqual([[':', ' -']]);
  });

  it('escapes a path so it is matched as itself, not as a glob', () => {
    const entry = escapePathSettingsEntry('Slides/2025[1]*?.pptx');
    expect(entry).toBe(String.raw`Slides/2025\[1]\*\?.pptx`);
    const isExcluded = new PathRuleCache().getExclusion([entry]);
    expect(isExcluded('Slides/2025[1]*?.pptx', false)).toBe(true);
    expect(isExcluded('Slides/20251ab.pptx', false)).toBe(false);
  });
});
