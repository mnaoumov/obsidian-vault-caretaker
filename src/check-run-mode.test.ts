import {
  describe,
  expect,
  it
} from 'vitest';

import {
  getCheckGroup,
  getChosenRunMode,
  getGroupChecks,
  isGroupContinuous,
  isGroupOff,
  planRunModeRefresh,
  RUN_MODE_GROUP_LABELS,
  RUN_MODE_GROUPS,
  setCheckRunMode
} from './check-run-mode.ts';
import { CheckMode } from './plugin-settings.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  PROBLEM_CHECKS,
  ProblemSeverity
} from './problem-severity.ts';

describe('Check run modes', () => {
  it('puts every check in exactly one labelled group', () => {
    expect(RUN_MODE_GROUPS.flatMap((group) => getGroupChecks(group)).sort()).toEqual([...PROBLEM_CHECKS].sort());
    expect(Object.keys(RUN_MODE_GROUP_LABELS).sort()).toEqual([...RUN_MODE_GROUPS].sort());
    expect(getCheckGroup('broken-fragment')).toBe('links');
    expect(getCheckGroup('broken-link')).toBe('links');
    expect(getCheckGroup('html')).toBe('html');
    expect(getCheckGroup('incompatible-path')).toBe('paths');
    expect(getCheckGroup('name-collision')).toBe('paths');
    expect(getCheckGroup('unicode-not-normalized')).toBe('paths');
    expect(getCheckGroup('misplaced-attachment')).toBe('misplaced-attachments');
    expect(getCheckGroup('missing-community-plugin')).toBe('community-plugins');
    expect(getCheckGroup('unclosed-code-span')).toBe('syntax');
  });

  it('runs a group continuously only while the master switch and the group both say so', () => {
    expect(isGroupContinuous('syntax', { checkMode: CheckMode.Continuous, checkRunModes: {} })).toBe(true);
    expect(isGroupContinuous('syntax', { checkMode: CheckMode.OnDemand, checkRunModes: {} })).toBe(false);
    expect(isGroupContinuous('syntax', { checkMode: CheckMode.Continuous, checkRunModes: { syntax: CheckMode.OnDemand } })).toBe(false);
    expect(isGroupContinuous('html', { checkMode: CheckMode.Continuous, checkRunModes: { syntax: CheckMode.OnDemand } })).toBe(true);
  });

  it('runs misplaced attachments on demand while links run on demand', () => {
    expect(isGroupContinuous('misplaced-attachments', { checkMode: CheckMode.Continuous, checkRunModes: {} })).toBe(true);
    expect(isGroupContinuous('misplaced-attachments', { checkMode: CheckMode.Continuous, checkRunModes: { links: CheckMode.OnDemand } })).toBe(false);
  });

  it('reads the chosen mode whatever the master switch says', () => {
    expect(getChosenRunMode('paths', { checkMode: CheckMode.OnDemand, checkRunModes: {} })).toBe(CheckMode.Continuous);
    expect(getChosenRunMode('paths', { checkMode: CheckMode.OnDemand, checkRunModes: { paths: CheckMode.OnDemand } })).toBe(CheckMode.OnDemand);
  });

  it('saves only the groups set to on demand', () => {
    const modes = setCheckRunMode({}, 'html', CheckMode.OnDemand);
    expect(modes).toEqual({ html: CheckMode.OnDemand });
    expect(setCheckRunMode(modes, 'html', CheckMode.Continuous)).toEqual({});
  });

  it('calls a group off only when every check in it is off', () => {
    expect(isGroupOff('links', DEFAULT_SEVERITY_SETTINGS)).toBe(false);
    const linkOff = { ...DEFAULT_SEVERITY_SETTINGS, checkSeverities: { 'broken-link': ProblemSeverity.Off } };
    expect(isGroupOff('links', linkOff)).toBe(false);
    const bothOff = { ...DEFAULT_SEVERITY_SETTINGS, checkSeverities: { 'broken-fragment': ProblemSeverity.Off, 'broken-link': ProblemSeverity.Off } };
    expect(isGroupOff('links', bothOff)).toBe(true);
  });

  describe('planRunModeRefresh', () => {
    const continuous = { checkMode: CheckMode.Continuous, checkRunModes: {} };

    it('restarts only the pass of a group other than links whose mode changed', () => {
      for (const group of ['syntax', 'html', 'paths', 'community-plugins', 'misplaced-attachments'] as const) {
        const onDemand = { checkMode: CheckMode.Continuous, checkRunModes: { [group]: CheckMode.OnDemand } };
        expect(planRunModeRefresh(continuous, onDemand)).toEqual([group]);
        expect(planRunModeRefresh(onDemand, continuous)).toEqual([group]);
      }
    });

    it('restarts every check when links or the master switch change', () => {
      expect(planRunModeRefresh(continuous, { checkMode: CheckMode.Continuous, checkRunModes: { links: CheckMode.OnDemand } })).toBe('all');
      expect(planRunModeRefresh(continuous, { checkMode: CheckMode.OnDemand, checkRunModes: {} })).toBe('all');
    });

    it('restarts nothing when no effective mode changed', () => {
      const linksOnDemand = { checkMode: CheckMode.Continuous, checkRunModes: { links: CheckMode.OnDemand } };
      expect(planRunModeRefresh(linksOnDemand, { checkMode: CheckMode.Continuous, checkRunModes: { 'links': CheckMode.OnDemand, 'misplaced-attachments': CheckMode.OnDemand } })).toEqual([]);
      expect(planRunModeRefresh(continuous, { checkMode: CheckMode.Continuous, checkRunModes: {} })).toEqual([]);
    });

    it('restarts two groups changed together, and leaves the others alone', () => {
      expect(planRunModeRefresh(continuous, { checkMode: CheckMode.Continuous, checkRunModes: { html: CheckMode.OnDemand, syntax: CheckMode.OnDemand } })).toEqual(['syntax', 'html']);
    });
  });
});
