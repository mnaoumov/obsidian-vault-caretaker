import type { App } from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { MarkdownView } from 'obsidian';

import type { CheckFixer } from './check-fixer.ts';
import type { LinkEngine } from './link-engine.ts';
import type { LinkProblem } from './link-model.ts';

import { getProblemCheck } from './problem-severity.ts';

/**
Lifecycle dependencies of the continuous fixer.
*/
export interface AutoFixComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  readonly fixer: CheckFixer;
  /**
  Whether a problem is fixed as it is found: its check has a fix mode, and its group follows every change.
  */
  readonly isFollowed: (problem: LinkProblem) => boolean;
  readonly onError: (error: unknown) => void;
}

/**
Fixes each problem of a check set to fix automatically or on confirm as soon as the engine lists it, in continuous
mode.

A problem is tried once: one the planner cannot fix alone stays listed and is not planned again on every keystroke,
until it is gone or {@link fixAll} starts over. A note whose editor has focus is left alone until the user moves to
another tab, so a half-typed link or an unclosed fence is not rewritten under the cursor.
*/
export class AutoFixComponent extends ComponentEx {
  /**
  The notes left alone while their editor had focus.
  */
  private readonly deferredPaths = new Set<string>();
  private readonly params: AutoFixComponentConstructorParams;
  /**
  The problems already tried, per note.
  */
  private readonly triedKeys = new Map<string, Set<string>>();

  public constructor(params: AutoFixComponentConstructorParams) {
    super();
    this.params = params;
  }

  /**
  Tries every listed problem again, such as after a fix mode changed.
  */
  public fixAll(): void {
    this.triedKeys.clear();
    this.fixPaths(new Set(this.params.engine.getAllProblems().map((problem) => problem.row.sourcePath)));
  }

  public override onload(): void {
    const { app, engine } = this.params;
    const ref = engine.onChanged((change) => {
      this.fixPaths(change.sourcePaths);
    });
    this.register(() => {
      engine.offref(ref);
    });
    this.registerEvent(app.workspace.on('active-leaf-change', () => {
      this.fixPaths([...this.deferredPaths]);
    }));
  }

  private fixPaths(paths: Iterable<string>): void {
    const { engine, fixer, isFollowed, onError } = this.params;
    const pending = new Map<string, Set<string>>();
    for (const path of paths) {
      const problems = engine.getProblems(path).filter((problem) => isFollowed(problem));
      if (problems.length === 0) {
        this.triedKeys.delete(path);
        this.deferredPaths.delete(path);
        continue;
      }
      if (this.isBeingEdited(path)) {
        this.deferredPaths.add(path);
        continue;
      }
      this.deferredPaths.delete(path);
      const tried = this.triedKeys.get(path) ?? new Set<string>();
      const keys = new Set(problems.map((problem) => getProblemKey(problem)));
      this.triedKeys.set(path, keys);
      const fresh = new Set([...keys].filter((key) => !tried.has(key)));
      if (fresh.size > 0) {
        pending.set(path, fresh);
      }
    }
    if (pending.size === 0) {
      return;
    }
    invokeAsyncSafely(async () => {
      try {
        // Read again when the batch's turn comes, so a problem fixed or changed meanwhile is judged as it is then.
        await fixer.fix(() => [...pending].flatMap(([path, keys]) => engine.getProblems(path).filter((problem) => isFollowed(problem) && keys.has(getProblemKey(problem)))));
      } catch (error) {
        onError(error);
      }
    });
  }

  private isBeingEdited(path: string): boolean {
    return this.params.app.workspace.getLeavesOfType('markdown').some((leaf) => leaf.view instanceof MarkdownView && leaf.view.file?.path === path && leaf.view.editor.hasFocus());
  }
}

/**
Names a problem each time its note is judged again: its check, its message and its link, without its position, which
moves with every edit above it.
*/
export function getProblemKey(problem: LinkProblem): string {
  return [getProblemCheck(problem) ?? 'external-url', problem.message, problem.row.link].join('\0');
}
