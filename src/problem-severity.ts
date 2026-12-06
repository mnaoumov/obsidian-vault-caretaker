import { PathCompatibilityViolationType } from '@mnaoumov/obsidian-lib/path-compatibility';

import type { LinkProblem } from './link-model.ts';
import type { SyntaxIssueCode } from './syntax-checks.ts';
import type { ReportableUrlStatus } from './url-checker.ts';

/**
How a problem is reported, highest first, like ESLint's rule levels and VS Code's diagnostic severities.

The string values `Error`, `Warning` and `Off` are the ones saved web address severities already hold, so no saved
setting needs migrating.
*/
export enum ProblemSeverity {
  /**
  The vault is broken here: a dead link, an unparsable frontmatter block.
  */
  Error = 'Error',
  /**
  A fact worth knowing, not a problem to fix.
  */
  Info = 'Info',
  /**
  The check does not report, and where that saves work, does not run.
  */
  Off = 'Off',
  /**
  An improvement that may be taken or left.
  */
  Suggestion = 'Suggestion',
  /**
  Likely wrong and worth fixing soon.
  */
  Warning = 'Warning'
}

/**
Every check that has its own severity. A web address has one severity per status instead.
*/
export type ProblemCheck =
  | 'broken-fragment'
  | 'broken-link'
  | 'html'
  | 'incompatible-path'
  | 'misplaced-attachment'
  | 'missing-community-plugin'
  | 'name-collision'
  | 'unicode-not-normalized'
  | SyntaxIssueCode;

/**
The levels that report, highest first.
*/
export const REPORTED_SEVERITIES: readonly ProblemSeverity[] = [ProblemSeverity.Error, ProblemSeverity.Warning, ProblemSeverity.Info, ProblemSeverity.Suggestion];

/**
Every level, highest first, as the settings list them.
*/
export const PROBLEM_SEVERITIES: readonly ProblemSeverity[] = [...REPORTED_SEVERITIES, ProblemSeverity.Off];

/**
How each level is named to a reader.
*/
export const PROBLEM_SEVERITY_LABELS: Readonly<Record<ProblemSeverity, string>> = {
  [ProblemSeverity.Error]: 'Error',
  [ProblemSeverity.Info]: 'Info',
  [ProblemSeverity.Off]: 'Off',
  [ProblemSeverity.Suggestion]: 'Suggestion',
  [ProblemSeverity.Warning]: 'Warning'
};

/**
Each check's level until the user sets another. A break is an error; a candidate to review is a warning.
*/
export const DEFAULT_CHECK_SEVERITIES: Readonly<Record<ProblemCheck, ProblemSeverity>> = {
  'broken-fragment': ProblemSeverity.Error,
  'broken-link': ProblemSeverity.Error,
  'duplicate-frontmatter-key': ProblemSeverity.Error,
  // The first definition wins and the note still renders.
  'duplicate-reference-definition': ProblemSeverity.Warning,
  'frontmatter-parse-error': ProblemSeverity.Error,
  // The frontmatter parses; only the value YAML warns about is read other than written.
  'frontmatter-parse-warning': ProblemSeverity.Warning,
  // A finding from a lexical index is a candidate, reviewed rather than asserted.
  'html': ProblemSeverity.Warning,
  'incompatible-path': ProblemSeverity.Error,
  // The attachment still resolves; only its place is questioned.
  'misplaced-attachment': ProblemSeverity.Warning,
  // An enabled id with no plugin may be one still syncing to this device.
  'missing-community-plugin': ProblemSeverity.Warning,
  'name-collision': ProblemSeverity.Error,
  'unclosed-code-fence': ProblemSeverity.Error,
  'unclosed-code-span': ProblemSeverity.Error,
  'unclosed-comment': ProblemSeverity.Error,
  'unclosed-link-destination': ProblemSeverity.Error,
  'unicode-not-normalized': ProblemSeverity.Error,
  'unquoted-frontmatter-link': ProblemSeverity.Error,
  'unterminated-quote': ProblemSeverity.Error
};

/**
Every check, in the order the settings list them.
*/
export const PROBLEM_CHECKS: readonly ProblemCheck[] = Object.keys(DEFAULT_CHECK_SEVERITIES) as ProblemCheck[];

/**
How each check is named in the settings.
*/
export const PROBLEM_CHECK_LABELS: Readonly<Record<ProblemCheck, string>> = {
  'broken-fragment': 'Link to a missing heading or block',
  'broken-link': 'Link to a missing note or attachment',
  'duplicate-frontmatter-key': 'Repeated frontmatter key',
  'duplicate-reference-definition': 'Repeated reference definition',
  'frontmatter-parse-error': 'Frontmatter that does not parse',
  'frontmatter-parse-warning': 'Frontmatter value read other than written',
  'html': 'HTML problem',
  'incompatible-path': 'Name a platform cannot store',
  'misplaced-attachment': 'Misplaced attachment',
  'missing-community-plugin': 'Enabled community plugin that is not installed',
  'name-collision': 'Names that collide',
  'unclosed-code-fence': 'Unclosed code fence',
  'unclosed-code-span': 'Unclosed code span',
  'unclosed-comment': 'Unclosed comment',
  'unclosed-link-destination': 'Unclosed link destination',
  'unicode-not-normalized': 'Name not stored in Unicode NFC',
  'unquoted-frontmatter-link': 'Unquoted link in frontmatter',
  'unterminated-quote': 'Unterminated quote in frontmatter'
};

/**
How each status of a web address is reported until the user sets another. Only an address the site says is gone is an
error; the others say why the check could not tell.
*/
export const DEFAULT_EXTERNAL_URL_SEVERITIES: Readonly<Record<ReportableUrlStatus, ProblemSeverity>> = {
  'gone': ProblemSeverity.Error,
  'moved': ProblemSeverity.Warning,
  'needs-login': ProblemSeverity.Warning,
  'not-checked': ProblemSeverity.Off,
  'site-error': ProblemSeverity.Warning,
  'unreachable': ProblemSeverity.Warning
};

/**
The settings a severity is read from.
*/
export interface ProblemSeveritySettings {
  /**
  The levels the user chose; a check missing here takes its default.
  */
  readonly checkSeverities: Readonly<Partial<Record<ProblemCheck, ProblemSeverity>>>;
  readonly externalUrlSeverities: Readonly<Record<ReportableUrlStatus, ProblemSeverity>>;
}

/**
The levels every check takes while the user has set none.
*/
export const DEFAULT_SEVERITY_SETTINGS: ProblemSeveritySettings = {
  checkSeverities: {},
  externalUrlSeverities: DEFAULT_EXTERNAL_URL_SEVERITIES
};

/**
The level a check reports at: the user's choice, else its default.
*/
export function getCheckSeverity(check: ProblemCheck, settings: ProblemSeveritySettings): ProblemSeverity {
  return readSeverity(settings.checkSeverities[check]) ?? DEFAULT_CHECK_SEVERITIES[check];
}

/**
The check that reported a problem, or `null` for a web address, whose level comes from its status.
*/
export function getProblemCheck(problem: LinkProblem): null | ProblemCheck {
  return problem.externalUrl ? null : getNonUrlCheck(problem);
}

/**
The level a problem is reported at under the given settings.
*/
export function getProblemSeverity(problem: LinkProblem, settings: ProblemSeveritySettings): ProblemSeverity {
  return problem.externalUrl ? readSeverity(settings.externalUrlSeverities[problem.externalUrl.status]) ?? ProblemSeverity.Off : getCheckSeverity(getNonUrlCheck(problem), settings);
}

/**
Whether a check reports at all, so a check set to `off` can skip its work.
*/
export function isCheckEnabled(check: ProblemCheck, settings: ProblemSeveritySettings): boolean {
  return getCheckSeverity(check, settings) !== ProblemSeverity.Off;
}

/**
Whether a saved value is one of the levels.
*/
export function isProblemSeverity(value: unknown): value is ProblemSeverity {
  return PROBLEM_SEVERITIES.includes(value as ProblemSeverity);
}

function getNonUrlCheck(problem: LinkProblem): ProblemCheck {
  if (problem.syntax) {
    return problem.syntax.code;
  }
  if (problem.html) {
    return 'html';
  }
  if (problem.misplacedAttachment) {
    return 'misplaced-attachment';
  }
  if (problem.missingCommunityPluginId !== undefined) {
    return 'missing-community-plugin';
  }
  if (problem.pathViolation) {
    return getPathCheck(problem.pathViolation.type);
  }
  return problem.row.targetPath === null ? 'broken-link' : 'broken-fragment';
}

function getPathCheck(type: PathCompatibilityViolationType): ProblemCheck {
  switch (type) {
    case PathCompatibilityViolationType.NameCollision: {
      return 'name-collision';
    }
    case PathCompatibilityViolationType.UnicodeNotNormalized: {
      return 'unicode-not-normalized';
    }
    default: {
      return 'incompatible-path';
    }
  }
}

function readSeverity(value: unknown): null | ProblemSeverity {
  return isProblemSeverity(value) ? value : null;
}
