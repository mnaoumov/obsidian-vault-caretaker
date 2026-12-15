import type { LinkProblem } from './link-model.ts';
import type { ProblemCheck } from './problem-severity.ts';

import { getProblemCheck } from './problem-severity.ts';

/**
What happens to a problem of a check once it is found.
*/
export enum CheckFixMode {
  /**
  Its one quick fix is applied as soon as it is found, with a notice and an Undo.
  */
  AutoFix = 'AutoFix',
  /**
  Its one quick fix is shown in a preview, and applied once the user confirms it.
  */
  FixOnConfirm = 'FixOnConfirm',
  /**
  It is reported, and fixed only by hand.
  */
  ReportOnly = 'ReportOnly'
}

/**
Every mode, in the order the settings list them.
*/
export const FIX_MODES: readonly CheckFixMode[] = [CheckFixMode.ReportOnly, CheckFixMode.AutoFix, CheckFixMode.FixOnConfirm];

/**
How each mode is named in the settings.
*/
export const FIX_MODE_LABELS: Readonly<Record<CheckFixMode, string>> = {
  [CheckFixMode.AutoFix]: 'Fix automatically',
  [CheckFixMode.FixOnConfirm]: 'Fix after confirming',
  [CheckFixMode.ReportOnly]: 'Report only'
};

/**
The checks whose problem `Fix all unambiguous` can repair with no choice to make: a link to a missing note with one
candidate, a link to a missing heading or block with one close match, the syntax issues that carry their fix, a
misplaced attachment with one destination (a move), a name a checked platform refuses (a rename to its repaired name),
an enabled community plugin id with no plugin (removed from the list), all with an Undo, and a name not stored in
Unicode NFC (the same name stored again, with no Undo). A web address always offers several fixes, so it takes no fix
mode; `src/batch-coverage.test.ts` fails when a check whose one quick fix needs no choice is missing here.
*/
export const FIXABLE_CHECKS: readonly ProblemCheck[] = [
  'broken-link',
  'broken-fragment',
  'frontmatter-parse-error',
  'frontmatter-parse-warning',
  'incompatible-path',
  'misplaced-attachment',
  'missing-community-plugin',
  'unclosed-code-fence',
  'unicode-not-normalized',
  'unquoted-frontmatter-link',
  'unterminated-quote'
];

/**
The settings a fix mode is read from.
*/
export interface CheckFixModeSettings {
  /**
  The modes the user chose; a check missing here is reported only.
  */
  readonly checkFixModes: Readonly<Partial<Record<ProblemCheck, CheckFixMode>>>;
}

/**
The mode of a check: {@link CheckFixMode.ReportOnly} for a check that takes no fix mode, or that the user left alone.
*/
export function getCheckFixMode(check: ProblemCheck, settings: CheckFixModeSettings): CheckFixMode {
  const mode = settings.checkFixModes[check];
  return mode !== undefined && isFixableCheck(check) && isCheckFixMode(mode) ? mode : CheckFixMode.ReportOnly;
}

/**
The mode of the check that reported a problem; a web address is reported only.
*/
export function getProblemFixMode(problem: LinkProblem, settings: CheckFixModeSettings): CheckFixMode {
  const check = getProblemCheck(problem);
  return check === null ? CheckFixMode.ReportOnly : getCheckFixMode(check, settings);
}

/**
Whether a value is one of the modes.
*/
export function isCheckFixMode(value: unknown): value is CheckFixMode {
  return FIX_MODES.some((mode) => mode === value);
}

/**
Whether a check takes a fix mode.
*/
export function isFixableCheck(check: ProblemCheck): boolean {
  return FIXABLE_CHECKS.includes(check);
}

/**
A mode read back from a dropdown; anything else is reported only.
*/
export function parseCheckFixMode(value: string): CheckFixMode {
  return isCheckFixMode(value) ? value : CheckFixMode.ReportOnly;
}

/**
The saved modes after one check is set: a check set back to report only is dropped, so the default reaches it.
*/
export function setCheckFixMode(
  modes: Readonly<Partial<Record<ProblemCheck, CheckFixMode>>>,
  check: ProblemCheck,
  mode: CheckFixMode
): Partial<Record<ProblemCheck, CheckFixMode>> {
  const next = { ...modes };
  if (mode === CheckFixMode.ReportOnly) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The key is one of the listed checks.
    delete next[check];
  } else {
    next[check] = mode;
  }
  return next;
}
