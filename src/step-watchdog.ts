/**
@file

One time limit and one abort listener for every step of a check, run one step at a time.

A timer and an abort listener per note, raced with `Promise.race`, cost 1.3 s of a 12.2 s whole-vault check on the
owner's vault, almost all of it in `Advanced Debug Mode`'s long stack traces, which capture a stack for every
`setTimeout`, `addEventListener` and `then`. The watchdog arms its timer and its listener once per check, and a step
is awaited rather than chained, so a note costs none of those calls.
*/

/**
The constructor params of {@link StepWatchdog}.
*/
export interface StepWatchdogConstructorParams {
  /**
  Ends the running step as `aborted`, and starts no step once aborted.
  */
  readonly abortSignal: AbortSignal;

  /**
  How long one step may run before it is given up as `timed-out`.
  */
  readonly timeoutInMilliseconds: number;
}

/**
What became of one step.
*/
export type WatchedStepOutcome = 'aborted' | 'done' | 'timed-out';

interface CurrentStep {
  readonly end: (outcome: WatchedStepOutcome) => void;
  readonly startedAt: number;
}

/**
The longest gap between two looks at the running step, so a step is given up at most this long after its limit.
*/
export const STEP_WATCHDOG_MAX_TICK_IN_MILLISECONDS = 1000;

/**
Gives up a step that runs past its time limit or past the abort of its signal; the step itself may go on in the
background, since nothing can stop a pending read.
*/
export class StepWatchdog {
  private current: CurrentStep | null = null;
  private intervalId: null | number = null;
  private readonly params: StepWatchdogConstructorParams;

  public constructor(params: StepWatchdogConstructorParams) {
    this.params = params;
  }

  /**
  Runs one step; the previous one must have ended.

  @returns `done` when the step settled, `timed-out` or `aborted` when it was given up. A step that throws rejects.
  */
  public async run(step: () => Promise<void>): Promise<WatchedStepOutcome> {
    // An `abort` that already happened never fires again, so a step that would start after it waited for its limit.
    if (this.params.abortSignal.aborted) {
      return 'aborted';
    }
    return await new Promise<WatchedStepOutcome>((resolve, reject) => {
      const release = (): void => {
        if (this.current === currentStep) {
          this.current = null;
        }
      };
      const currentStep: CurrentStep = {
        end: (outcome) => {
          release();
          resolve(outcome);
        },
        startedAt: performance.now()
      };
      this.current = currentStep;
      // Awaited rather than chained with `then` or `catch`, which `Advanced Debug Mode` wraps with a stack capture per
      // call; a step given up and settling later touches only its own promise, and the body catches every failure.
      // eslint-disable-next-line no-void -- The body never rejects, and a handler chained on it would cost a capture per note.
      void (async (): Promise<void> => {
        try {
          await step();
          currentStep.end('done');
        } catch (error) {
          release();
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      })();
    });
  }

  /**
  Arms the timer and the abort listener for the check.
  */
  public start(): void {
    this.params.abortSignal.addEventListener('abort', this.onAbort, { once: true });
    this.intervalId = window.setInterval(this.onTick, Math.min(this.params.timeoutInMilliseconds, STEP_WATCHDOG_MAX_TICK_IN_MILLISECONDS));
  }

  /**
  Disarms them, once the check has ended.
  */
  public stop(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.params.abortSignal.removeEventListener('abort', this.onAbort);
  }

  private readonly onAbort = (): void => {
    this.current?.end('aborted');
  };

  private readonly onTick = (): void => {
    if (this.current && performance.now() - this.current.startedAt >= this.params.timeoutInMilliseconds) {
      this.current.end('timed-out');
    }
  };
}
