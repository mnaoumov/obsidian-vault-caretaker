# Speed budget

`Vault Caretaker` must stay fast in a vault the size of its owner's. This page states the budget, why each line is where it is, and how it is kept. The numbers are the constants of `scripts/helpers/speed-budget.ts`, which the benchmark fails on; change one there and here together.

## The vault

The owner vault on 2026-12-12, read from its `git` index: 37,753 notes holding 108.7 MB of text, about 39,600 attachments, all under `!!files` folders, and about 3.6 Markdown links per note.

The benchmark generates a vault of that size and shape (`scripts/speed-budget-global-setup.ts`, `scripts/helpers/speed-budget-vault.ts`): 37,750 notes holding 108.65 MB, one `!!files` image per prose note and a PDF for every tenth, two Markdown links per prose note, and `attachmentFolderPath: ./!!files`, so no attachment is misplaced. `Consistent Attachments and Links` 5.6.0 and `Advanced Rename and Delete Handler` 3.5.1 (its handlers off) are seeded, and enabled only to time the reference check.

## Budget

| Line | Budget | Why |
| --- | --- | --- |
| When the startup scans start | After Obsidian has indexed the vault | `StartupScanScheduler` waits for the metadata cache before every scan, and again between batches. |
| `onload` | 1 s | Enabling the plugin queues its scans and returns; it never scans in `onload`. |
| Startup scans, first start (every note read once) | 60 s | 1.5 times the 38.6 s measured on 2026-12-14. |
| Startup scans, later start with no change | 50 s, and **no note read** | 1.5 times the 31.6 s measured on 2026-12-14. The kept syntax results mean a start with unchanged notes reads none of them. |
| "Check the entire vault" | 1.2 times `Consistent Attachments and Links`' consistency check of the same vault, in the same run | The item that set the budget asked for "no longer than"; 1.2 is the margin for run-to-run noise. Measured on 2026-12-14: 25.1 s against 40.5 s. |
| Heap peak in any measured phase | 600 MB | 1.5 times the 375 MB measured on 2026-12-14, Obsidian's own index of the vault included. |
| A batch of 500 renames made outside Obsidian, every link to them rewritten | No task longer than both 200 ms and the longest of Obsidian taking the same batch in with the plugin off | Obsidian's own indexing of such a batch can hold the thread longer than 200 ms; the plugin must add no longer task. The plugin compares the batch once it is quiet, in time-sized slices. |
| Longest main-thread task | 200 ms | Past it a typed key visibly lags. 100 ms (the RAIL bound) or 50 ms (the long-task threshold) would measure Obsidian's own metadata and layout work, which makes tasks over 100 ms on a vault this size. |

The longest-task line leaves out the tasks that start inside the `enablePlugin` call: loading the plugin has its own line, `onload`.

## How it is kept

1. `src/speed-budget.desktop-performance.integration.test.ts` measures every line in a real desktop Obsidian and fails on any line over budget. It runs in the toolkit's `integration-tests:desktop-performance` project: `npm run test:integration:desktop:performance`, about 7 minutes. CI has no desktop Obsidian, so it runs on a developer machine, and in the weekly sweep of that project.
2. Measure on a quiet machine only. Every line is wall time or main-thread time: with an Android emulator and another run beside it, the first-start scans took 430 s and Obsidian's file-system queue timed out.
3. A probe on `window` samples what one evaluation cannot see: long tasks through a `longtask` observer, the heap every 50 ms, the notes read through `vault.cachedRead`, and when `Plugin.pendingScanCount` was last nonzero.
4. To find a task over budget, record a CPU profile of the phase over CDP while the benchmark runs and split it into tasks. Whole-vault walks size their batches by time (`src/adaptive-batch-size.ts`, 50 ms a batch), and the check's link slices each run in a task of their own.

## Measurements

| Date | Machine | First start | Later start | Check (`Consistent Attachments and Links`) | Heap peak | Longest task |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-13 | busy | 35.6-53.1 s | 37.2-43.7 s | 33.9-42.1 s (not run) | 371-397 MB | 452-716 ms, fixed batches of 200 notes |
| 2026-12-14 | quiet | 38.6 s, 37,750 read | 31.6 s, 0 read | 25.1 s (40.5 s) | 375 MB | 246 ms in the check (over budget), 165 ms in the scans |
| 2026-12-14 | quiet | 22.1 s, 37,750 read | 22.3 s, 0 read | 16.7 s (51.7 s) | 365 MB | 170 ms in the check, 142 ms in the scans, each link slice in a task of its own |
| 2026-12-14 | quiet, the real owner vault (2.3.0) | not measured | 9.7-14.2 s, 0-1 read | 19.0-20.4 s (40.5 s, an earlier run) | not comparable: 1.4-2.9 GB, the whole renderer | 1,239-1,385 ms in the check and 511 ms in the scans (over budget), the path walk in one task |
| 2026-12-18 | quiet, the real owner vault (3.0.0) | not measured | 22.3-26.2 s, 0 read | 32.1-33.7 s (40.5 s, an earlier run) | not comparable: 2.0-2.5 GB, the whole renderer | up to 548 ms in the scans (over budget), misplaced-attachment batches; check 1,400-1,621 ms from other plugins, and 0.4-0.9 s with at most 10 ms of this plugin's code |
| 2026-12-18 | quiet, the real owner vault (the batch fix, loaded from memory) | not measured | 22.6-25.4 s, 0 read | 28.2-31.2 s (40.5 s, an earlier run) | not comparable: 2.3-2.7 GB, the whole renderer | 169 ms of this plugin's in the scans; check 558-714 ms, at most 10 ms of it this plugin's code |

The real-vault row (37,899 notes, 76,807 files and 14,688 folders) was taken inside the owner's running Obsidian, with the window hidden and the PC idle: the scans of a later start by reloading only the plugin (`disablePlugin`, `enablePlugin`), and two checks, the first after the reload and a warm one. `onload` took 599 ms, 861 ms and 1,988 ms over three reloads, because a reload after layout ready runs the path walk inside `enablePlugin`. `Consistent Attachments and Links` is not installed there, so the check is compared with its 40.5 s from an earlier run on the same vault. The renderer heap holds every plugin of that vault, so it says nothing about this plugin's 600 MB line. A CPU profile of the long tasks (through `require('@electron/remote').getCurrentWebContents().debugger`, since the renderer has no Node inspector) put the over-budget ones of this plugin in `PathCompatibilityComponent.checkTreeWith`, which walks every file and folder with `findNameCollisions` in one task, and in one misplaced-attachment batch of 147-240 ms, most of it in other plugins' patched attachment-path functions. Tasks of 0.3-1.6 s from other plugins ran in the same windows, with no frame of this plugin on their stack.

On 2026-12-18, with 3.0.0 (37,948 notes), `onload` took 316, 158 and 134 ms, and the path walk held no long task. A whole-vault scan's batch is sized only up to its first `await`, so the misplaced-attachment scan, which awaits once per attachment reference, ran 200 notes per task through other plugins' attachment-path functions: 0.2-0.55 s. `StartupScanScheduler.schedule` now hands each batch a `yieldIfDue` that gives the main thread back once a time slice is spent, which the misplaced-attachment, syntax and HTML scans call between notes, and "Check the entire vault" yields every 50 ms rather than `loop`'s 100 ms. That build was measured by loading its `main.js` from memory into the running Obsidian, so nothing was written to the vault's synced plugin folder: the longest task with a frame of this plugin was 169 ms in the scans. The scans' remaining 0.3-1.7 s tasks are `Advanced Metadata Cache` running through `Map View`'s `structuredClone` polyfill. The check's remaining 0.5-0.7 s tasks hold under 10 ms of this plugin's synchronous code. The profiler shows one of them as native `(program)` time with no JavaScript stack, so they need a renderer trace to attribute. Under `Advanced Debug Mode`'s long stack traces, the per-note watchdog of `VaultChecker.runStep` (a timer and an abort listener) cost 1.2 s of a profiled check.

The outside batch line renames 500 notes with backlinks and rewrites every link to them straight on disk through Node's `fs`, so Obsidian learns of them from its file watcher: first with the plugin off (the reference), then back with the plugin on. Not yet measured in a real Obsidian. Its lower-bound estimate (2026-12-18, Node, busy machine): 2.3.0 asked one core backlink lookup per changed path, which for a 548-file batch was 17.6-20.1 s of synchronous work on a 37,750-note vault, against 17-25 ms for the one pass over the resolved links that replaced it.

Two runs on the same quiet machine, minutes apart, differ by up to 40% in wall time, which is why the time lines carry a 1.5 margin and the check is compared with a reference timed in the same run.
