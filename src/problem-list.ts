import type { LinkProblem } from './link-model.ts';
import type { ProblemSeverity } from './problem-severity.ts';

import { getMissingFilePath } from './missing-targets.ts';
import { getPathMatcher } from './path-rule-cache.ts';

/**
One path of a {@link ProblemList} and what it lists.
*/
export interface ListedPath {
  /**
  Whether `Ignore paths in Problems` hides the path.
  */
  readonly isIgnored: boolean;
  readonly path: string;
  /**
  In source-position order, the problems with no position first.
  */
  readonly problems: readonly ListedProblem[];
}

/**
One problem of a {@link ProblemList}, with the answers that cost too much to find again on every render.
*/
export interface ListedProblem {
  readonly level: ProblemSeverity;
  /**
  The path of the file a broken link leads to; `null` for every other problem.
  */
  readonly missingPath: null | string;
  readonly problem: LinkProblem;
}

/**
Dependencies of {@link ProblemList}.
*/
export interface ProblemListConstructorParams {
  readonly getIgnoredPaths: () => readonly string[];
  readonly getLevel: (problem: LinkProblem) => ProblemSeverity;
  /**
  Every path that may list a problem, read after a {@link ProblemList.reset}.
  */
  readonly getPaths: () => Iterable<string>;
  readonly getProblems: (path: string) => readonly LinkProblem[];
}

class MutableListedPath implements ListedPath {
  public isIgnored = false;
  public problems: readonly ListedProblem[] = [];

  public constructor(public readonly path: string) {}
}

const BISECTION_RATIO = 0.5;
const pathCollator = new Intl.Collator();

/**
The listed problems of the vault by path, in path order, for a view that draws them again and again while they change.

It reads only the paths marked as changed. Sorting every problem and matching every path against the ignore list on
each render held the main thread for half of the time a whole-vault check took on a large vault.
*/
export class ProblemList {
  /**
  The paths that list a problem, in path order.
  */
  public get paths(): readonly ListedPath[] {
    return this.orderedPaths;
  }

  private readonly changedPaths = new Set<string>();
  private readonly listedPaths = new Map<string, MutableListedPath>();
  private missingPaths: null | ReadonlySet<string> = null;
  private orderedPaths: readonly MutableListedPath[] = [];
  private readonly params: ProblemListConstructorParams;

  public constructor(params: ProblemListConstructorParams) {
    this.params = params;
  }

  /**
  The missing files the listed links lead to.
  */
  public getMissingPaths(): ReadonlySet<string> {
    if (!this.missingPaths) {
      const missingPaths = new Set<string>();
      for (const { problems } of this.orderedPaths) {
        for (const { missingPath } of problems) {
          if (missingPath !== null) {
            missingPaths.add(missingPath);
          }
        }
      }
      this.missingPaths = missingPaths;
    }
    return this.missingPaths;
  }

  /**
  Reads the given paths again at the next {@link ProblemList.update}.
  */
  public markChanged(paths: Iterable<string>): void {
    for (const path of paths) {
      this.changedPaths.add(path);
    }
  }

  /**
  Reads every path again at the next {@link ProblemList.update}, after a settings change. What is listed stays until then.
  */
  public reset(): void {
    this.markChanged(this.listedPaths.keys());
    this.markChanged(this.params.getPaths());
  }

  /**
  Reads the changed paths until the deadline, at least one of them.

  @param deadline - When to stop, on the `performance.now` clock; never by default.
  @returns Whether every changed path was read; `false` when another call has to go on.
  */
  public update(deadline = Infinity): boolean {
    if (this.changedPaths.size === 0) {
      return true;
    }
    const isIgnored = getPathMatcher(this.params.getIgnoredPaths());
    const added: MutableListedPath[] = [];
    let hasRemoved = false;
    for (const path of this.changedPaths) {
      this.changedPaths.delete(path);
      const problems = this.readProblems(path);
      let listedPath = this.listedPaths.get(path);
      if (problems.length === 0) {
        if (listedPath) {
          listedPath.problems = problems;
          this.listedPaths.delete(path);
          hasRemoved = true;
        }
      } else {
        if (!listedPath) {
          listedPath = new MutableListedPath(path);
          this.listedPaths.set(path, listedPath);
          added.push(listedPath);
        }
        listedPath.isIgnored = isIgnored(path);
        listedPath.problems = problems;
      }
      if (performance.now() >= deadline) {
        break;
      }
    }
    if (hasRemoved) {
      this.orderedPaths = this.orderedPaths.filter((listedPath) => listedPath.problems.length > 0);
    }
    if (added.length > 0) {
      this.orderedPaths = mergeInOrder(this.orderedPaths, added);
    }
    this.missingPaths = null;
    return this.changedPaths.size === 0;
  }

  private readProblems(path: string): readonly ListedProblem[] {
    return sortByPosition(this.params.getProblems(path)).map((problem) => ({ level: this.params.getLevel(problem), missingPath: getMissingFilePath(problem), problem }));
  }
}

/**
Orders two different paths as the Problems view lists them.
*/
export function comparePaths(left: string, right: string): number {
  return pathCollator.compare(left, right) || (left < right ? -1 : 1);
}

/**
The problems of one path in source-position order, the ones with no position first.
*/
export function sortByPosition(problems: readonly LinkProblem[]): readonly LinkProblem[] {
  return [...problems].sort((left, right) => (left.row.position?.start.offset ?? -1) - (right.row.position?.start.offset ?? -1));
}

/**
Finds each added path's place by bisection, so a few new paths cost a few comparisons whatever the list holds.
*/
function mergeInOrder(ordered: readonly MutableListedPath[], added: MutableListedPath[]): readonly MutableListedPath[] {
  added.sort((left, right) => comparePaths(left.path, right.path));
  const merged: MutableListedPath[] = [];
  let taken = 0;
  for (const listedPath of added) {
    let low = taken;
    let high = ordered.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) * BISECTION_RATIO);
      const candidate = ordered[middle];
      if (candidate && comparePaths(candidate.path, listedPath.path) < 0) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    for (const before of ordered.slice(taken, low)) {
      merged.push(before);
    }
    merged.push(listedPath);
    taken = low;
  }
  return [...merged, ...ordered.slice(taken)];
}
