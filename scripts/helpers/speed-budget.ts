/**
 * @file
 *
 * The speed budget of `docs/speed-budget.md`, as the numbers the benchmark
 * (`src/speed-budget.desktop-performance.integration.test.ts`) fails on. Change one here and there together.
 */

/**
 * The longest `onload`: enabling the plugin queues its scans and returns, it never scans in `onload`.
 */
export const SPEED_BUDGET_ONLOAD_IN_MILLISECONDS = 1000;

/**
 * The startup scans of a first start in the vault, every note read once.
 */
export const SPEED_BUDGET_COLD_SCAN_IN_MILLISECONDS = 60_000;

/**
 * The startup scans of a later start with no change, no note read.
 */
export const SPEED_BUDGET_WARM_SCAN_IN_MILLISECONDS = 50_000;

/**
 * The heap peak during any measured phase (600 MB), Obsidian's own index of the vault included.
 */
export const SPEED_BUDGET_HEAP_PEAK_IN_BYTES = 629_145_600;

/**
 * The longest main-thread task: past it a typed key visibly lags (decision D2 of the budget).
 */
export const SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS = 200;

/**
 * How much longer than `Consistent Attachments and Links`' consistency check "Check the entire vault" may take.
 */
export const SPEED_BUDGET_CHECK_TO_CONSISTENT_ATTACHMENTS_AND_LINKS_RATIO = 1.2;

/**
 * The longest block of the Problems view's own code while a check runs (the long-task threshold).
 */
export const SPEED_BUDGET_PROBLEMS_VIEW_BLOCK_IN_MILLISECONDS = 50;
