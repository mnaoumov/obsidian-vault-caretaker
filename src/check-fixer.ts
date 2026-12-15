import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';

import type { LinkProblem } from './link-model.ts';
import type {
  ProblemFixes,
  UnambiguousFixPlan
} from './problem-fixes.ts';

import { CheckFixMode } from './check-fix-mode.ts';
import { describePlanExtent } from './problem-fixes.ts';

/**
How many fixes an automatic fix notice names before it only counts the rest.
*/
export const AUTO_FIX_NOTICE_LIMIT = 5;

/**
What the fixer needs: the mode of each problem, the shared batch planner, and a preview the user confirms.
*/
export interface CheckFixerConstructorParams {
  /**
  Shows a plan of fixes and answers whether the user wants it applied.

  @param plan - The plan.
  @param problemCount - How many problems the plan was made from.
  */
  readonly confirmPlan: (plan: UnambiguousFixPlan, problemCount: number) => Promise<boolean>;
  readonly getMode: (problem: LinkProblem) => CheckFixMode;
  readonly problemFixes: Pick<ProblemFixes, 'applyPlan' | 'planUnambiguousFixes'>;
}

/**
Applies the one quick fix of every problem whose check is set to fix automatically or on confirm, one batch at a time.

Every batch goes through the repair journal as one Undo step, through the same planner as `Fix all unambiguous`, so
nothing is fixed that the Problems view would not fix in a batch.
*/
export class CheckFixer {
  private readonly params: CheckFixerConstructorParams;
  private queue: Promise<void> = noopAsync();

  public constructor(params: CheckFixerConstructorParams) {
    this.params = params;
  }

  /**
  Fixes the problems given, after every batch queued before them.

  @param getProblems - Read when the batch's turn comes, so it judges the problems as they are then.
  */
  public async fix(getProblems: () => readonly LinkProblem[]): Promise<void> {
    const run = this.queue.then(() => this.fixNow(getProblems()));
    this.queue = run.catch(noop);
    await run;
  }

  private async fixNow(problems: readonly LinkProblem[]): Promise<void> {
    const { confirmPlan, getMode, problemFixes } = this.params;
    const automatic = problems.filter((problem) => getMode(problem) === CheckFixMode.AutoFix);
    if (automatic.length > 0) {
      const plan = await problemFixes.planUnambiguousFixes(automatic);
      if (plan.fixes.length > 0) {
        await problemFixes.applyPlan(plan, { message: describeAutomaticFixes(plan) });
      }
    }
    const confirmed = problems.filter((problem) => getMode(problem) === CheckFixMode.FixOnConfirm);
    if (confirmed.length === 0) {
      return;
    }
    const plan = await problemFixes.planUnambiguousFixes(confirmed);
    if (plan.fixes.length > 0 && await confirmPlan(plan, confirmed.length)) {
      await problemFixes.applyPlan(plan);
    }
  }
}

/**
The notice of an automatic fix: what it changed, note by note, the first few named.
*/
export function describeAutomaticFixes(plan: UnambiguousFixPlan): string {
  const named = plan.fixes.slice(0, AUTO_FIX_NOTICE_LIMIT).map((fix) => `${fix.problem.row.sourcePath}: ${fix.label}`);
  const rest = plan.fixes.length - named.length;
  return `Fixed ${String(plan.fixes.length)} problem(s) automatically ${describePlanExtent(plan)}: ${named.join('; ')}${rest > 0 ? `; and ${String(rest)} more` : ''}.`;
}
