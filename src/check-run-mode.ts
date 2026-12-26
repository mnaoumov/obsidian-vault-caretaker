import type { LinkProblem } from './link-model.ts';
import type {
  ProblemCheck,
  ProblemSeveritySettings
} from './problem-severity.ts';

import { CheckMode } from './plugin-settings.ts';
import {
  getProblemCheck,
  isCheckEnabled,
  PROBLEM_CHECKS
} from './problem-severity.ts';

/**
The checks that share one pass, and so one run mode: a separate mode per check of a group would save nothing, because
the pass runs for any of them.
*/
export type CheckGroup =
  | 'community-plugins'
  | 'html'
  | 'links'
  | 'misplaced-attachments'
  | 'paths'
  | 'schema'
  | 'spelling'
  | 'syntax';

/**
Every group, in the order the settings list them.
*/
export const RUN_MODE_GROUPS: readonly CheckGroup[] = ['links', 'syntax', 'schema', 'html', 'paths', 'spelling', 'misplaced-attachments', 'community-plugins'];

const LINK_ROW_GROUPS: ReadonlySet<CheckGroup> = new Set<CheckGroup>(['links', 'misplaced-attachments']);

/**
How each group is named in the settings.
*/
export const RUN_MODE_GROUP_LABELS: Readonly<Record<CheckGroup, string>> = {
  'community-plugins': 'Community plugins',
  'html': 'HTML',
  'links': 'Links',
  'misplaced-attachments': 'Misplaced attachments',
  'paths': 'File and folder names',
  'schema': 'Property schemas',
  'spelling': 'Spelling in file and folder names',
  'syntax': 'Syntax'
};

/**
The settings a group's run mode is read from.
*/
export interface CheckRunModeSettings {
  /**
  The master switch: on demand, every group runs on demand.
  */
  readonly checkMode: CheckMode;
  /**
  The modes the user chose in continuous mode; a group missing here runs continuously.
  */
  readonly checkRunModes: Readonly<Partial<Record<CheckGroup, CheckMode>>>;
}

/**
What a change of the run modes restarts: `'all'` for every check, or the groups whose pass restarts alone.
*/
export type RunModeRefreshPlan = 'all' | readonly SingleRefreshGroup[];

/**
A group whose pass restarts alone when its run mode changes: every group but links.
*/
export type SingleRefreshGroup = Exclude<CheckGroup, 'links'>;

/**
The group whose pass reports a check.
*/
export function getCheckGroup(check: ProblemCheck): CheckGroup {
  switch (check) {
    case 'broken-fragment':
    case 'broken-link': {
      return 'links';
    }
    case 'frontmatter-schema': {
      return 'schema';
    }
    case 'html':
    case 'missing-html-resource': {
      return 'html';
    }
    case 'incompatible-path':
    case 'name-collision':
    case 'unicode-not-normalized': {
      return 'paths';
    }
    case 'misplaced-attachment': {
      return 'misplaced-attachments';
    }
    case 'missing-community-plugin': {
      return 'community-plugins';
    }
    case 'misspelled-name':
    case 'mixed-script-name':
    case 'unaccented-name': {
      return 'spelling';
    }
    default: {
      return 'syntax';
    }
  }
}

/**
The mode the user chose for a group, whatever the master switch says.
*/
export function getChosenRunMode(group: CheckGroup, settings: CheckRunModeSettings): CheckMode {
  return settings.checkRunModes[group] === CheckMode.OnDemand ? CheckMode.OnDemand : CheckMode.Continuous;
}

/**
The checks a group reports, in the order the settings list them.
*/
export function getGroupChecks(group: CheckGroup): readonly ProblemCheck[] {
  return PROBLEM_CHECKS.filter((check) => getCheckGroup(check) === group);
}

/**
The group whose pass reported a problem, or `null` for a web address, which only a check command asks about.
*/
export function getProblemGroup(problem: LinkProblem): CheckGroup | null {
  const check = getProblemCheck(problem);
  return check === null ? null : getCheckGroup(check);
}

/**
Whether a group's pass follows a path that lists this problem while the group runs on demand. Links and misplaced
attachments follow each other's notes, because a misplaced attachment is judged from the rows links recompute.
*/
export function isFollowedBy(problem: LinkProblem, group: CheckGroup): boolean {
  const problemGroup = getProblemGroup(problem);
  return problemGroup === group || (problemGroup !== null && LINK_ROW_GROUPS.has(group) && LINK_ROW_GROUPS.has(problemGroup));
}

/**
Whether a group follows every change. On demand, nothing of the group runs until a check command does; after that, only
the paths that list a problem are followed.

Misplaced attachments are judged from the link engine's rows, so they run continuously only while links do.
*/
export function isGroupContinuous(group: CheckGroup, settings: CheckRunModeSettings): boolean {
  return settings.checkMode === CheckMode.Continuous && getChosenRunMode(group, settings) === CheckMode.Continuous && (group !== 'misplaced-attachments' || isGroupContinuous('links', settings));
}

/**
Whether every check of a group is `Off`, so its run mode does not matter.
*/
export function isGroupOff(group: CheckGroup, settings: ProblemSeveritySettings): boolean {
  return getGroupChecks(group).every((check) => !isCheckEnabled(check, settings));
}

/**
Plans what a change of the run modes restarts.

The master switch and the links group restart every check, since every other pass is followed through the link
engine's state, which a restart drops. Any other group restarts only its own pass: its problems are kept when it goes on
demand, which then follows only the paths that list one, and it scans the vault when it goes continuous. A group whose
effective mode did not change (misplaced attachments chosen continuous while links run on demand) restarts nothing.
*/
export function planRunModeRefresh(previous: CheckRunModeSettings, next: CheckRunModeSettings): RunModeRefreshPlan {
  if (previous.checkMode !== next.checkMode) {
    return 'all';
  }
  const groups = RUN_MODE_GROUPS.filter((group) => isGroupContinuous(group, previous) !== isGroupContinuous(group, next));
  return groups.includes('links') ? 'all' : groups.filter((group): group is SingleRefreshGroup => group !== 'links');
}

/**
The saved modes after one group is set: a group set back to continuous is dropped, so the default reaches it.
*/
export function setCheckRunMode(
  modes: Readonly<Partial<Record<CheckGroup, CheckMode>>>,
  group: CheckGroup,
  mode: CheckMode
): Partial<Record<CheckGroup, CheckMode>> {
  const next = { ...modes };
  if (mode === CheckMode.OnDemand) {
    next[group] = mode;
  } else {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- The key is one of the listed groups.
    delete next[group];
  }
  return next;
}
