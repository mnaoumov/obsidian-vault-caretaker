import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';

import {
  comparePaths,
  ProblemList
} from './problem-list.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  getProblemSeverity,
  ProblemSeverity
} from './problem-severity.ts';

interface Fixture {
  readonly getProblems: ReturnType<typeof vi.fn<(path: string) => readonly LinkProblem[]>>;
  readonly ignoredPaths: string[];
  readonly list: ProblemList;
  readonly problems: Map<string, readonly LinkProblem[]>;
}

const readClock = vi.spyOn(performance, 'now');

beforeEach(() => {
  readClock.mockReturnValue(0);
});

function createFixture(paths: readonly string[]): Fixture {
  const problems = new Map(paths.map((path): [string, readonly LinkProblem[]] => [path, [problem(path)]]));
  const ignoredPaths: string[] = [];
  const getProblems = vi.fn<(path: string) => readonly LinkProblem[]>((path) => problems.get(path) ?? []);
  const list = new ProblemList({
    getIgnoredPaths: (): readonly string[] => ignoredPaths,
    getLevel: (item): ProblemSeverity => getProblemSeverity(item, DEFAULT_SEVERITY_SETTINGS),
    getPaths: (): Iterable<string> => problems.keys(),
    getProblems
  });
  return { getProblems, ignoredPaths, list, problems };
}

function listedPaths(list: ProblemList): string[] {
  return list.paths.map(({ path }) => path);
}

function problem(path: string, offset: null | number = null, link = 'Missing'): LinkProblem {
  return { cause: null, message: `Cannot resolve ${link}`, row: { id: `${path}:${String(offset)}`, key: null, kind: 'link', link, position: offset === null ? null : { end: { col: 0, line: 0, offset }, start: { col: 0, line: 0, offset } }, sourcePath: path, target: null, targetPath: null }, status: 'standing' };
}

describe('ProblemList', () => {
  it('lists every path in path order, its problems in position order, with their level and missing file', () => {
    const { list, problems } = createFixture(['b.md', 'B/a.md', 'a 10.md', 'a 2.md']);
    problems.set('b.md', [problem('b.md', 9), problem('b.md', 3, 'Folder/Other#Heading'), problem('b.md')]);
    expect(list.update()).toBe(true);
    expect(listedPaths(list)).toEqual([]);
    list.reset();
    expect(list.update()).toBe(true);
    expect(listedPaths(list)).toEqual([...problems.keys()].sort((left, right) => left.localeCompare(right)));
    const listed = list.paths.find(({ path }) => path === 'b.md')?.problems ?? [];
    expect(listed.map((item) => item.problem.row.position?.start.offset)).toEqual([undefined, 3, 9]);
    expect(listed.map((item) => item.level)).toEqual([ProblemSeverity.Error, ProblemSeverity.Error, ProblemSeverity.Error]);
    expect(listed.map((item) => item.missingPath)).toEqual(['Missing.md', 'Folder/Other.md', 'Missing.md']);
    expect(list.getMissingPaths()).toEqual(new Set(['Folder/Other.md', 'Missing.md']));
    expect(list.getMissingPaths()).toBe(list.getMissingPaths());
  });

  it('reads only the changed paths again', () => {
    const { getProblems, list, problems } = createFixture(['a.md', 'c.md', 'e.md']);
    list.reset();
    list.update();
    getProblems.mockClear();
    problems.delete('c.md');
    for (const path of ['d.md', '0.md', 'f.md', 'b.md']) {
      problems.set(path, [problem(path)]);
    }
    problems.set('a.md', [problem('a.md', 1, 'Changed')]);
    list.markChanged(['a.md', 'c.md', 'd.md', '0.md', 'f.md', 'b.md', 'never listed.md']);
    // Nothing changes until the update.
    expect(listedPaths(list)).toEqual(['a.md', 'c.md', 'e.md']);
    list.update();
    expect(listedPaths(list)).toEqual(['0.md', 'a.md', 'b.md', 'd.md', 'e.md', 'f.md']);
    expect(getProblems.mock.calls.map(([path]) => path)).toEqual(['a.md', 'c.md', 'd.md', '0.md', 'f.md', 'b.md', 'never listed.md']);
    expect(list.getMissingPaths().has('Changed.md')).toBe(true);
    problems.set('c.md', [problem('c.md')]);
    list.markChanged(['c.md']);
    list.update();
    expect(listedPaths(list)).toEqual(['0.md', 'a.md', 'b.md', 'c.md', 'd.md', 'e.md', 'f.md']);
  });

  it('keeps two paths that differ only in Unicode form apart, in one order', () => {
    const { list } = createFixture(['й.md', 'й.md']);
    list.reset();
    list.update();
    expect(listedPaths(list)).toEqual(['й.md', 'й.md']);
  });

  it('orders two paths the collator takes for equal one way only', () => {
    const composed = 'Café.md'.normalize('NFC');
    const decomposed = composed.normalize('NFD');
    expect(comparePaths(composed, decomposed)).toBe(-comparePaths(decomposed, composed));
    expect(Math.abs(comparePaths(composed, decomposed))).toBe(1);
  });

  it('answers whether a path is ignored again after a reset, and drops what is gone', () => {
    const { ignoredPaths, list, problems } = createFixture(['Archive/a.md', 'b.md', 'gone.md']);
    list.reset();
    list.update();
    expect(list.paths.map(({ isIgnored }) => isIgnored)).toEqual([false, false, false]);
    ignoredPaths.push('Archive', '*.canvas');
    problems.delete('gone.md');
    list.reset();
    list.update();
    expect(list.paths.map(({ isIgnored, path }) => [path, isIgnored])).toEqual([['Archive/a.md', true], ['b.md', false]]);
  });

  it('stops at the deadline and goes on from there, reading at least one path a call', () => {
    const { list } = createFixture(['a.md', 'b.md', 'c.md']);
    list.reset();
    readClock.mockReturnValue(100);
    expect(list.update(50)).toBe(false);
    expect(listedPaths(list)).toEqual(['a.md']);
    expect(list.update(50)).toBe(false);
    expect(list.update(50)).toBe(true);
    expect(listedPaths(list)).toEqual(['a.md', 'b.md', 'c.md']);
  });
});
