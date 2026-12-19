import type { App } from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';

import type { LinkEngine } from './link-engine.ts';
import type { LinkProblem } from './link-model.ts';
import type { LinkProblemVerdict } from './link-problem-verification.ts';

import { verifyLinkProblem } from './link-problem-verification.ts';

/**
How long the link engine must publish nothing before the broken links it claimed are announced, in milliseconds. A
batch of outside changes breaks a link when it renames the target and repairs it when it rewrites the link; the
notice waits for the batch to settle, so a break it repairs is never announced.
*/
export const BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS = 2000;

/**
Dependencies of {@link BrokenLinkNoticeComponent}.
*/
export interface BrokenLinkNoticeComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  Shows the notice for the links that are still broken.
  */
  readonly show: (problems: readonly LinkProblem[]) => void;
  /**
  Reads a problem's note and target again; {@link verifyLinkProblem} by default.
  */
  readonly verify?: (problem: LinkProblem) => Promise<LinkProblemVerdict>;
}

/**
Gathers the links the engine claims just broke, and announces them in one notice once the engine has been quiet for
{@link BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS}: only those still listed, whose note on disk still holds the link and
whose target is still missing. A problem the disk contradicts has its note judged again.
*/
export class BrokenLinkNoticeComponent extends ComponentEx {
  private readonly app: App;
  private readonly engine: LinkEngine;
  private readonly problems: LinkProblem[] = [];
  private readonly show: (problems: readonly LinkProblem[]) => void;
  private timeoutId: null | number = null;
  private readonly verify: (problem: LinkProblem) => Promise<LinkProblemVerdict>;

  public constructor(params: BrokenLinkNoticeComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.show = params.show;
    this.verify = params.verify ?? ((problem): Promise<LinkProblemVerdict> => verifyLinkProblem(this.app, problem));
  }

  /**
  Queues links the engine claims just broke.
  */
  public add(problems: readonly LinkProblem[]): void {
    this.problems.push(...problems);
    this.arm();
  }

  /**
  Announces the queued problems now, without waiting for the quiet window; for tests and for a flush on demand.
  */
  public async flush(): Promise<void> {
    this.clearTimer();
    const queued = this.problems.splice(0);
    const seen = new Set<string>();
    const stillListed: LinkProblem[] = [];
    for (const problem of queued) {
      const key = `${problem.row.sourcePath}\0${problem.row.id}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      // A later change repaired it, or moved its note: the engine no longer lists it.
      const listed = this.engine.getProblems(problem.row.sourcePath).find((candidate) => candidate.row.id === problem.row.id && candidate.status === 'new');
      if (listed) {
        stillListed.push(listed);
      }
    }
    const confirmed: LinkProblem[] = [];
    const stalePaths = new Set<string>();
    for (const problem of stillListed) {
      if (await this.verify(problem) === 'current') {
        confirmed.push(problem);
      } else {
        stalePaths.add(problem.row.sourcePath);
      }
    }
    if (stalePaths.size > 0) {
      this.engine.dropVanishedSources();
      this.engine.checkLinks([...stalePaths].filter((path) => this.app.vault.getFileByPath(path)));
    }
    if (confirmed.length > 0) {
      this.show(confirmed);
    }
  }

  public override onload(): void {
    const ref = this.engine.onChanged(() => {
      // Every publication restarts the quiet window, so the notice waits out the whole batch.
      if (this.problems.length > 0) {
        this.arm();
      }
    });
    this.register(() => {
      this.engine.offref(ref);
      this.clearTimer();
      this.problems.length = 0;
    });
  }

  private arm(): void {
    this.clearTimer();
    this.timeoutId = window.setTimeout(() => {
      this.timeoutId = null;
      invokeAsyncSafely(() => this.flush());
    }, BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS);
  }

  private clearTimer(): void {
    if (this.timeoutId === null) {
      return;
    }

    window.clearTimeout(this.timeoutId);
    this.timeoutId = null;
  }
}
