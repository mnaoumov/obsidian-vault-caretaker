import type { CheckScope } from './check-scope.ts';
import type {
  LinkProblem,
  LinkRow
} from './link-model.ts';
import type { ProblemSeverity } from './problem-severity.ts';

import { isInScope } from './check-scope.ts';

/**
View filters also provide the shared path exclusion policy for diagnostics consumers.
*/
export interface ProblemFilter {
  readonly folder: string;
  /**
  The level each problem is reported at; required for {@link ProblemFilter.severity} to apply.
  */
  readonly getSeverity?: (problem: LinkProblem) => ProblemSeverity;
  readonly ignoredPaths: readonly string[];
  readonly kind: string;
  /**
  The problems to hide as planned notes: links to a missing file with no candidate it may have meant.
  */
  readonly plannedProblems?: ReadonlySet<LinkProblem>;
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
  'frontmatter': 'Frontmatter links',
  'html': 'HTML',
  'link': 'Links',
  'misplaced-attachment': 'Misplaced attachments',
  'path': 'Path compatibility',
  'reference': 'Reference links',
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
    case 'path': {
      return 'Name';
    }
    default: {
      return `Property ${row.key ?? ''}`;
    }
  }
}

/**
Returns groups in note and source-position order without changing the engine's snapshot.

Grouped by file, each key is a source path. Grouped by kind, each key is a row kind, the kinds in heading order
and each kind's rows still in note and source-position order.
*/
export function groupProblems(problems: readonly LinkProblem[], filter: ProblemFilter, grouping: ProblemGrouping = 'file'): Map<string, LinkProblem[]> {
  const groups = new Map<string, LinkProblem[]>();
  if (grouping === 'kind') {
    for (const kind of Object.keys(PROBLEM_KIND_LABELS)) {
      groups.set(kind, []);
    }
  }
  const folder = filter.folder.trim().replaceAll(/^\/+|\/+$/gu, '');
  for (const problem of [...problems].sort((left, right) => left.row.sourcePath.localeCompare(right.row.sourcePath) || (left.row.position?.start.offset ?? -1) - (right.row.position?.start.offset ?? -1))) {
    const path = problem.row.sourcePath;
    if (!isShown(problem, filter, folder)) {
      continue;
    }
    const key = grouping === 'kind' ? problem.row.kind : path;
    const group = groups.get(key) ?? [];
    group.push(problem);
    groups.set(key, group);
  }
  for (const [key, group] of groups) {
    if (group.length === 0) {
      groups.delete(key);
    }
  }
  return groups;
}

/**
Matches vault-relative paths and folders, with `*`, `**` and `?` glob wildcards.
*/
export function isIgnoredPath(path: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => {
    const normalized = pattern.trim().replaceAll('\\', '/').replaceAll(/^\/+|\/+$/gu, '');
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
  });
}

function isShown(problem: LinkProblem, filter: ProblemFilter, folder: string): boolean {
  const path = problem.row.sourcePath;
  if (isIgnoredPath(path, filter.ignoredPaths) || (filter.kind && problem.row.kind !== filter.kind) || (folder && !isInScope(path, { kind: 'folder', path: folder }))) {
    return false;
  }
  if ((filter.scope && !isInScope(path, filter.scope)) || filter.plannedProblems?.has(problem)) {
    return false;
  }
  return !filter.severity || !filter.getSeverity || filter.getSeverity(problem) === filter.severity;
}
