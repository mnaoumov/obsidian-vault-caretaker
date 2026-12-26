import type { CheckScope } from './check-scope.ts';
import type {
  LinkProblem,
  LinkRow
} from './link-model.ts';
import type {
  ListedPath,
  ListedProblem
} from './problem-list.ts';
import type { ProblemSeverity } from './problem-severity.ts';

import { isInScope } from './check-scope.ts';
import {
  getPathMatcher,
  isPathMatchedByEntries
} from './path-rule-cache.ts';
import {
  comparePaths,
  sortByPosition
} from './problem-list.ts';

/**
What the Problems view narrows its list to.
*/
export interface ProblemFilter {
  readonly folder: string;
  /**
  Whether a problem is hidden as a planned note: a link to a missing file with no candidate it may have meant.
  */
  readonly isPlanned?: (listedProblem: ListedProblem) => boolean;
  /**
  The one row kind to show; every kind when empty.
  */
  readonly kind: string;
  /**
  What the last check covered; the whole vault when absent.
  */
  readonly scope?: CheckScope;
  /**
  The one level to show; every level when absent or empty.
  */
  readonly severity?: '' | ProblemSeverity;
}

/**
What the Problems view groups its rows by.
*/
export type ProblemGrouping = 'file' | 'kind';

/**
How each row kind is named as a group heading.
*/
export const PROBLEM_KIND_LABELS: Readonly<Record<LinkProblem['row']['kind'], string>> = {
  'community-plugin': 'Community plugins',
  'embed': 'Embeds',
  'external-url': 'Web addresses',
  'frontmatter': 'Links in properties',
  'html': 'HTML',
  'link': 'Links',
  'misplaced-attachment': 'Misplaced attachments',
  'path': 'Path compatibility',
  'reference': 'Reference links',
  'schema': 'Property schemas',
  'spelling': 'Spelling in names',
  'syntax': 'Syntax'
};

/**
Where in its file a problem sits: a line, a frontmatter property, the file or folder name itself, or a plugin id in
the enabled list.
*/
export function describeLocation(row: LinkRow): string {
  if (row.position) {
    return `Line ${String(row.position.start.line + 1)}`;
  }
  switch (row.kind) {
    case 'community-plugin': {
      // The row's link is the enabled id itself.
      return `Plugin ${row.link}`;
    }
    case 'path':
    case 'spelling': {
      return 'Name';
    }
    case 'schema': {
      // A rule about the properties as a whole, or the schema file's own failure, names no property.
      return row.key === null ? 'Properties' : `Property ${row.key}`;
    }
    default: {
      return `Property ${row.key ?? ''}`;
    }
  }
}

/**
Groups the listed problems the filter shows, in the list's path and source-position order.

Grouped by file, each key is a source path. Grouped by kind, each key is a row kind, the kinds in heading order
and each kind's rows still in note and source-position order.
*/
export function groupListedProblems(paths: readonly ListedPath[], filter: ProblemFilter, grouping: ProblemGrouping): Map<string, readonly ListedProblem[]> {
  const folderPath = filter.folder.trim().replaceAll(/^\/+|\/+$/gu, '');
  const isFilteredByProblem = filter.kind !== '' || Boolean(filter.severity) || filter.isPlanned !== undefined;
  const groups = new Map<string, readonly ListedProblem[]>();
  const allShownProblems: ListedProblem[] = [];
  for (const { isIgnored, path, problems } of paths) {
    if (isIgnored || (folderPath && !isInScope(path, { kind: 'folder', path: folderPath })) || (filter.scope && !isInScope(path, filter.scope))) {
      continue;
    }
    const shownProblems = isFilteredByProblem ? problems.filter((listedProblem) => isShown(listedProblem, filter)) : problems;
    if (grouping === 'kind') {
      for (const listedProblem of shownProblems) {
        allShownProblems.push(listedProblem);
      }
    } else if (shownProblems.length > 0) {
      groups.set(path, shownProblems);
    }
  }
  return grouping === 'kind' ? groupByKind(allShownProblems, ({ problem }) => problem) : groups;
}

/**
Groups problems by row kind, the kinds in heading order and each kind's rows in path and source-position order.
*/
export function groupProblemsByKind(problems: readonly LinkProblem[]): Map<string, readonly LinkProblem[]> {
  return groupByKind(orderProblems(problems, []), (problem) => problem);
}

/**
Whether a path is hidden by `Ignore paths in Problems`: plain paths and folders, globs and `/regular expressions/`, in
the `PathSettings` syntax.
*/
export function isIgnoredPath(path: string, patterns: readonly string[]): boolean {
  return isPathMatchedByEntries(path, patterns);
}

/**
Returns the problems of the paths that are not ignored, in path and source-position order.
*/
export function orderProblems(problems: readonly LinkProblem[], ignoredPaths: readonly string[]): readonly LinkProblem[] {
  const isIgnored = getPathMatcher(ignoredPaths);
  const problemsByPath = new Map<string, LinkProblem[]>();
  for (const problem of problems) {
    const pathProblems = problemsByPath.get(problem.row.sourcePath);
    if (pathProblems) {
      pathProblems.push(problem);
    } else {
      problemsByPath.set(problem.row.sourcePath, [problem]);
    }
  }
  return [...problemsByPath]
    .filter(([path]) => !isIgnored(path))
    .sort(([left], [right]) => comparePaths(left, right))
    .flatMap(([, pathProblems]) => sortByPosition(pathProblems));
}

function groupByKind<T>(items: readonly T[], getProblem: (item: T) => LinkProblem): Map<string, readonly T[]> {
  const groups = new Map<string, T[]>(Object.keys(PROBLEM_KIND_LABELS).map((kind) => [kind, []]));
  for (const item of items) {
    groups.get(getProblem(item).row.kind)?.push(item);
  }
  return new Map([...groups].filter(([, group]) => group.length > 0));
}

function isShown(listedProblem: ListedProblem, filter: ProblemFilter): boolean {
  return (!filter.kind || listedProblem.problem.row.kind === filter.kind)
    && (!filter.severity || listedProblem.level === filter.severity)
    && !filter.isPlanned?.(listedProblem);
}
