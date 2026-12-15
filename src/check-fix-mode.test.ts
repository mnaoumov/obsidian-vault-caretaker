import type { Mock } from 'vitest';

import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { UnambiguousFixPlan } from './problem-fixes.ts';

import {
  CheckFixMode,
  FIX_MODE_LABELS,
  FIX_MODES,
  FIXABLE_CHECKS,
  getCheckFixMode,
  getProblemFixMode,
  isCheckFixMode,
  isFixableCheck,
  parseCheckFixMode,
  setCheckFixMode
} from './check-fix-mode.ts';
import {
  AUTO_FIX_NOTICE_LIMIT,
  CheckFixer,
  describeAutomaticFixes
} from './check-fixer.ts';
import { PROBLEM_CHECKS } from './problem-severity.ts';

function plan(count: number): UnambiguousFixPlan {
  return {
    edits: [{ after: 'b', before: 'a', path: 'Note.md' }],
    fixes: Array.from({ length: count }, (_, index) => ({ label: `Fix ${String(index)}`, problem: problem(String(index)) })),
    moves: [],
    normalizations: [],
    pluginRemovals: [],
    renames: []
  };
}

function problem(message: string, extra: Partial<LinkProblem> = {}): LinkProblem {
  return {
    cause: null,
    message,
    row: { id: message, key: null, kind: 'link', link: message, position: null, sourcePath: 'Note.md', target: null, targetPath: null },
    status: 'standing',
    ...extra
  };
}

describe('Check fix modes', () => {
  it('names every mode and takes one only for the checks the batch planner fixes alone', () => {
    expect(Object.keys(FIX_MODE_LABELS).sort()).toEqual([...FIX_MODES].sort());
    expect(FIXABLE_CHECKS.every((check) => PROBLEM_CHECKS.includes(check))).toBe(true);
    expect(isFixableCheck('broken-link')).toBe(true);
    expect(isFixableCheck('name-collision')).toBe(false);
    expect(isCheckFixMode(CheckFixMode.AutoFix)).toBe(true);
    expect(isCheckFixMode('Sometimes')).toBe(false);
    expect(parseCheckFixMode(CheckFixMode.FixOnConfirm)).toBe(CheckFixMode.FixOnConfirm);
    expect(parseCheckFixMode('Sometimes')).toBe(CheckFixMode.ReportOnly);
  });

  it('reads a mode only where the check takes one and the saved value is a mode', () => {
    const settings = { checkFixModes: { 'broken-link': CheckFixMode.AutoFix, 'name-collision': CheckFixMode.AutoFix, 'unterminated-quote': castTo<CheckFixMode>('Sometimes') } };
    expect(getCheckFixMode('broken-link', settings)).toBe(CheckFixMode.AutoFix);
    expect(getCheckFixMode('name-collision', settings)).toBe(CheckFixMode.ReportOnly);
    expect(getCheckFixMode('unterminated-quote', settings)).toBe(CheckFixMode.ReportOnly);
    expect(getCheckFixMode('broken-fragment', settings)).toBe(CheckFixMode.ReportOnly);
    expect(getProblemFixMode(problem('missing'), settings)).toBe(CheckFixMode.AutoFix);
    expect(getProblemFixMode(problem('web', { externalUrl: { detail: 'HTTP 404', movedTo: null, status: 'gone', url: 'https://example.com' } }), settings)).toBe(CheckFixMode.ReportOnly);
  });

  it('drops a check set back to report only', () => {
    const modes = setCheckFixMode({}, 'broken-link', CheckFixMode.FixOnConfirm);
    expect(modes).toEqual({ 'broken-link': CheckFixMode.FixOnConfirm });
    expect(setCheckFixMode(modes, 'broken-link', CheckFixMode.ReportOnly)).toEqual({});
  });
});

interface FixerSetup {
  readonly applyPlan: Mock<() => Promise<void>>;
  readonly fixer: CheckFixer;
  readonly planUnambiguousFixes: Mock<(problems: readonly LinkProblem[]) => Promise<UnambiguousFixPlan>>;
  readonly shouldApplyPlan: Mock<() => Promise<boolean>>;
}

describe('Check fixer', () => {
  function setup(modes: Readonly<Record<string, CheckFixMode>>, isConfirmed = true): FixerSetup {
    const planUnambiguousFixes = vi.fn((problems: readonly LinkProblem[]): Promise<UnambiguousFixPlan> => Promise.resolve(plan(problems.length)));
    const applyPlan = vi.fn((): Promise<void> => noopAsync());
    const shouldApplyPlan = vi.fn((): Promise<boolean> => Promise.resolve(isConfirmed));
    const fixer = new CheckFixer({
      confirmPlan: shouldApplyPlan,
      getMode: (item): CheckFixMode => modes[item.message] ?? CheckFixMode.ReportOnly,
      problemFixes: { applyPlan, planUnambiguousFixes }
    });
    return { applyPlan, fixer, planUnambiguousFixes, shouldApplyPlan };
  }

  it('applies the automatic fixes with a notice that names them, and the others after a confirmation', async () => {
    const { applyPlan, fixer, planUnambiguousFixes, shouldApplyPlan } = setup({ ask: CheckFixMode.FixOnConfirm, auto: CheckFixMode.AutoFix });
    await fixer.fix(() => [problem('auto'), problem('ask'), problem('report')]);
    expect(planUnambiguousFixes).toHaveBeenCalledTimes(2);
    expect(applyPlan).toHaveBeenNthCalledWith(1, expect.anything(), { message: 'Fixed 1 problem(s) automatically in 1 note(s): Note.md: Fix 0.' });
    expect(shouldApplyPlan).toHaveBeenCalledWith(expect.anything(), 1);
    expect(applyPlan).toHaveBeenCalledTimes(2);
  });

  it('writes nothing the user declines, nothing with no fix, and nothing for a report-only problem', async () => {
    const declined = setup({ ask: CheckFixMode.FixOnConfirm }, false);
    await declined.fixer.fix(() => [problem('ask')]);
    expect(declined.applyPlan).not.toHaveBeenCalled();
    const empty = setup({ ask: CheckFixMode.FixOnConfirm, auto: CheckFixMode.AutoFix });
    empty.planUnambiguousFixes.mockResolvedValue(plan(0));
    await empty.fixer.fix(() => [problem('auto'), problem('ask')]);
    expect(empty.applyPlan).not.toHaveBeenCalled();
    expect(empty.shouldApplyPlan).not.toHaveBeenCalled();
    const none = setup({});
    await none.fixer.fix(() => [problem('report')]);
    expect(none.planUnambiguousFixes).not.toHaveBeenCalled();
  });

  it('runs one batch at a time, and a failed batch does not stop the next', async () => {
    const { applyPlan, fixer } = setup({ auto: CheckFixMode.AutoFix });
    applyPlan.mockRejectedValueOnce(new Error('conflict'));
    const first = fixer.fix(() => [problem('auto')]);
    const second = fixer.fix(() => [problem('auto')]);
    await expect(first).rejects.toThrow('conflict');
    await second;
    expect(applyPlan).toHaveBeenCalledTimes(2);
  });

  it('names the first few fixes and counts the rest', () => {
    expect(describeAutomaticFixes(plan(AUTO_FIX_NOTICE_LIMIT + 2))).toBe(
      'Fixed 7 problem(s) automatically in 1 note(s): Note.md: Fix 0; Note.md: Fix 1; Note.md: Fix 2; Note.md: Fix 3; Note.md: Fix 4; and 2 more.'
    );
  });
});
