import {
  describe,
  expect,
  it
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type {
  ProblemFilter,
  ProblemGrouping
} from './problem-filter.ts';

import {
  groupListedProblems,
  groupProblemsByKind,
  isIgnoredPath,
  orderProblems
} from './problem-filter.ts';
import { ProblemList } from './problem-list.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  getProblemSeverity,
  ProblemSeverity
} from './problem-severity.ts';

interface GroupOptions {
  readonly filter?: Partial<ProblemFilter>;
  readonly grouping?: ProblemGrouping;
  readonly ignoredPaths?: readonly string[];
}

function group(items: readonly LinkProblem[], options: GroupOptions = {}): Map<string, readonly LinkProblem[]> {
  const list = new ProblemList({
    getIgnoredPaths: (): readonly string[] => options.ignoredPaths ?? [],
    getLevel: (item): ProblemSeverity => getProblemSeverity(item, DEFAULT_SEVERITY_SETTINGS),
    getPaths: (): Iterable<string> => items.map((item) => item.row.sourcePath),
    getProblems: (path): readonly LinkProblem[] => items.filter((item) => item.row.sourcePath === path)
  });
  list.reset();
  list.update();
  return new Map([...groupListedProblems(list.paths, { folder: '', kind: '', ...options.filter }, options.grouping ?? 'file')].map(([key, listed]) => [key, listed.map((item) => item.problem)]));
}

function problem(path: string, offset: null | number, kind: LinkProblem['row']['kind'] = 'link'): LinkProblem {
  return { cause: null, message: 'Missing', row: { id: path, key: null, kind, link: 'Missing', position: offset === null ? null : { end: { col: offset, line: 0, offset }, start: { col: offset, line: 0, offset } }, sourcePath: path, target: null, targetPath: null }, status: 'standing' };
}

describe('Problems filters', () => {
  it('rates a duplicate reference definition a warning and other syntax issues errors', () => {
    const position = { end: { col: 0, line: 0, offset: 0 }, start: { col: 0, line: 0, offset: 0 } };
    function syntax(code: 'duplicate-frontmatter-key' | 'duplicate-reference-definition'): LinkProblem {
      return { ...problem('a.md', 0, 'syntax'), syntax: { code, fix: null, message: code, position } };
    }
    expect(getProblemSeverity(syntax('duplicate-reference-definition'), DEFAULT_SEVERITY_SETTINGS) === ProblemSeverity.Warning).toBe(true);
    expect(getProblemSeverity(syntax('duplicate-frontmatter-key'), DEFAULT_SEVERITY_SETTINGS) === ProblemSeverity.Warning).toBe(false);
    expect(getProblemSeverity(problem('a.md', 0), DEFAULT_SEVERITY_SETTINGS) === ProblemSeverity.Warning).toBe(false);
  });

  it('matches plain paths and folders, case-insensitively, with escapes for literal glob characters', () => {
    expect(isIgnoredPath('notes/a.md', ['notes'])).toBe(true);
    expect(isIgnoredPath('Notes/a.md', ['notes'])).toBe(true);
    expect(isIgnoredPath('notes2/a.md', ['notes'])).toBe(false);
    expect(isIgnoredPath('a[1].md', [String.raw`a\[1].md`])).toBe(true);
    expect(isIgnoredPath('a1.md', ['a[1].md'])).toBe(true);
    expect(isIgnoredPath('file.md', [])).toBe(false);
  });

  it('supports zero or more folders, a single segment, question marks and names at any depth', () => {
    for (const path of ['draft.md', 'folder/draft.md', 'a/b/draft.md']) {
      expect(isIgnoredPath(path, ['**/draft.md'])).toBe(true);
    }
    expect(isIgnoredPath('a/b/c.md', ['a/**'])).toBe(true);
    expect(isIgnoredPath('a/b/c.md', ['a/*.md'])).toBe(false);
    expect(isIgnoredPath('a/xx.md', ['a/?.md'])).toBe(false);
    expect(isIgnoredPath('deep/folder/x.tldraw.md', ['*.tldraw.md'])).toBe(true);
  });

  it('reads regular expressions, such as the ones Consistent Attachments and Links saves', () => {
    const entries = [String.raw`/consistency\-report\.md$/`, String.raw`/.+\.tldraw\.md$/`];
    expect(isIgnoredPath('consistency-report.md', entries)).toBe(true);
    expect(isIgnoredPath('a/b.tldraw.md', entries)).toBe(true);
    expect(isIgnoredPath('a/b.md', entries)).toBe(false);
  });

  it('matches nothing while an entry does not compile', () => {
    expect(isIgnoredPath('a.md', ['a.md', '/(/'])).toBe(false);
  });

  it('groups by source path, sorts by position, and filters independently', () => {
    const items = [problem('b/x.md', 4), problem('a/x.md', 20), problem('a/x.md', 2), problem('a/x.md', null, 'frontmatter'), problem('ab/x.md', 1)];
    const all = group(items);
    expect([...all.keys()]).toEqual(['a/x.md', 'ab/x.md', 'b/x.md']);
    expect(all.get('a/x.md')?.map((item) => item.row.position?.start.offset)).toEqual([undefined, 2, 20]);
    expect([...group(items, { filter: { folder: '/a/', kind: 'frontmatter' } }).values()].flat()).toEqual([items[3]]);
    expect([...group(items, { filter: { scope: { kind: 'file', path: 'b/x.md' } } }).keys()]).toEqual(['b/x.md']);
    expect(group(items, { ignoredPaths: ['**/x.md'] }).size).toBe(0);
    expect(orderProblems(items, ['b'])).toEqual([items[3], items[2], items[1], items[4]]);
  });

  it('hides the planned-note problems it is given, and nothing else', () => {
    const items = [problem('a.md', 1), problem('a.md', 2), problem('b.md', 1)];
    const groups = group(items, { filter: { isPlanned: (item) => item.problem !== items[0] } });
    expect([...groups.values()].flat()).toEqual([items[0]]);
  });

  it('groups by kind in heading order, drops empty kinds, and keeps note order inside a kind', () => {
    const items = [problem('b/x.md', 4, 'syntax'), problem('b/x.md', 1), problem('a/x.md', 9), problem('a/x.md', null, 'frontmatter')];
    const byKind = group(items, { grouping: 'kind' });
    expect([...byKind.keys()]).toEqual(['frontmatter', 'link', 'syntax']);
    expect(groupProblemsByKind(items)).toEqual(byKind);
    expect(byKind.get('link')?.map((item) => item.row.sourcePath)).toEqual(['a/x.md', 'b/x.md']);
    expect([...group(items, { filter: { folder: 'b' }, grouping: 'kind' }).keys()]).toEqual(['link', 'syntax']);
  });
});
