import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { AutoRepairComponent } from './auto-repair-component.ts';
import type { LinkProblem } from './link-model.ts';
import type {
  PathRepairScope,
  UnambiguousFixPlan
} from './problem-fixes.ts';

import { ProblemFixes } from './problem-fixes.ts';

interface Created {
  readonly applyEdits: ReturnType<typeof vi.fn>;
  readonly service: ProblemFixes;
}

const PLAN: UnambiguousFixPlan = { edits: [{ after: 'b', before: 'a', path: 'Note.md' }], fixes: [{ label: 'Fix', problem: castTo({}) }], moves: [], normalizations: [], pluginRemovals: [], renames: [] };

function create(runBulkOperation?: (summary: string, operation: () => Promise<void>) => Promise<void>): Created {
  const applyEdits = vi.fn().mockResolvedValue(undefined);
  const service = new ProblemFixes({
    addAcceptedWord: vi.fn(),
    addExternalUrlIgnorePattern: vi.fn(),
    app: App.createConfigured__().asOriginalType__(),
    getNameSuggestions: (): readonly string[] => [],
    getPathRepairScope: (): PathRepairScope => ({ forbiddenCharacterReplacement: '-', maxVaultRootPathLength: 0, platforms: [], shouldNormalizeUnicodeNames: false }),
    getProblems: (): readonly LinkProblem[] => [],
    normalizeUnicodeName: vi.fn(),
    notify: vi.fn(),
    repairs: castTo<AutoRepairComponent>({ applyEdits }),
    ...(runBulkOperation && { runBulkOperation })
  });
  return { applyEdits, service };
}

describe('ProblemFixes.applyPlan bulk operation', () => {
  it('runs the edits inside one bulk operation named by the plan', async () => {
    const runBulkOperation = vi.fn<(summary: string, operation: () => Promise<void>) => Promise<void>>().mockImplementation(async (_summary, operation) => {
      await operation();
    });
    const { applyEdits, service } = create(runBulkOperation);
    await service.applyPlan(PLAN);
    expect(runBulkOperation).toHaveBeenCalledWith('Fix 1 unambiguous problem(s) in 1 note(s)', expect.any(Function));
    expect(applyEdits).toHaveBeenCalledWith(PLAN.edits);
  });

  it('applies the edits directly with no bulk operation runner', async () => {
    const { applyEdits, service } = create();
    await service.applyPlan(PLAN);
    expect(applyEdits).toHaveBeenCalledWith(PLAN.edits);
  });
});
