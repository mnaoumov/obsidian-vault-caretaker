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
| A plugin update that leaves the syntax checks alone | The later-start budget, and no note read | The kept syntax results are keyed by the syntax-check version, not the plugin version. |
| A change of one check group's run mode (not links) | The group's own pass only | Every other group keeps its problems. A change of the links group or of the master mode still restarts every check. |
| One edited note | No task longer than both 200 ms and the longest of the same edit with the plugin off | Typing must not lag. |
| Longest main-thread task | 200 ms | Past it a typed key visibly lags. 100 ms (the RAIL bound) or 50 ms (the long-task threshold) would measure Obsidian's own metadata and layout work, which makes tasks over 100 ms on a vault this size. |

The longest-task line leaves out the tasks that start inside the `enablePlugin` call: loading the plugin has its own line, `onload`.

## How it is kept

1. `src/speed-budget.desktop-performance.integration.test.ts` measures every line in a real desktop Obsidian and fails on any line over budget. It runs in the toolkit's `integration-tests:desktop-performance` project: `npm run test:integration:desktop:performance`, about 12 minutes. The outside batch line runs only with `SPEED_BUDGET_OUTSIDE_BATCH=1` set, and adds about two hours. CI has no desktop Obsidian, so it runs on a developer machine, and in the weekly sweep of that project.
2. Measure on a quiet machine only. Every line is wall time or main-thread time: with an Android emulator and another run beside it, the first-start scans took 430 s and Obsidian's file-system queue timed out.
3. A probe on `window` samples what one evaluation cannot see: long tasks through a `longtask` observer, the heap every 50 ms, the notes read through `vault.cachedRead`, and when `Plugin.pendingScanCount` was last nonzero.
4. To find a task over budget, record a CPU profile of the phase over CDP while the benchmark runs and split it into tasks. Whole-vault walks size their batches by time (`src/adaptive-batch-size.ts`, 50 ms a batch), and the check's link slices each run in a task of their own.
5. Start that profile before the phase's work. A main thread held for minutes answers no CDP call at all, not even `Profiler.enable` or a worker's `Runtime.evaluate`, and the benchmark's own evaluation dies at the harness's 600 s cap. A profiler started earlier keeps sampling, and its `Profiler.stop` is answered once the thread is free. The benchmark prints `Speed budget phase: <kind>` before each phase and the owned instance's `cdpPort=<n>` at launch, so a script can watch the log, connect to the page target at that marker, and start profiling. To reproduce the outside batch fast, run the batch with the plugin on and fewer renames: 100 already showed the 37.8 s task of 2026-12-18.

## Measurements

| Date | Machine | First start | Later start | Check (`Consistent Attachments and Links`) | Heap peak | Longest task |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-12-13 | busy | 35.6-53.1 s | 37.2-43.7 s | 33.9-42.1 s (not run) | 371-397 MB | 452-716 ms, fixed batches of 200 notes |
| 2026-12-14 | quiet | 38.6 s, 37,750 read | 31.6 s, 0 read | 25.1 s (40.5 s) | 375 MB | 246 ms in the check (over budget), 165 ms in the scans |
| 2026-12-14 | quiet | 22.1 s, 37,750 read | 22.3 s, 0 read | 16.7 s (51.7 s) | 365 MB | 170 ms in the check, 142 ms in the scans, each link slice in a task of its own |
| 2026-12-14 | quiet, the real owner vault (2.3.0) | not measured | 9.7-14.2 s, 0-1 read | 19.0-20.4 s (40.5 s, an earlier run) | not comparable: 1.4-2.9 GB, the whole renderer | 1,239-1,385 ms in the check and 511 ms in the scans (over budget), the path walk in one task |
| 2026-12-18 | quiet, the real owner vault (3.0.0) | not measured | 22.3-26.2 s, 0 read | 32.1-33.7 s (40.5 s, an earlier run) | not comparable: 2.0-2.5 GB, the whole renderer | up to 548 ms in the scans (over budget), misplaced-attachment batches; check 1,400-1,621 ms from other plugins, and 0.4-0.9 s with at most 10 ms of this plugin's code |
| 2026-12-18 | quiet, the real owner vault (the batch fix, loaded from memory) | not measured | 22.6-25.4 s, 0 read | 28.2-31.2 s (40.5 s, an earlier run) | not comparable: 2.3-2.7 GB, the whole renderer | 169 ms of this plugin's in the scans; check 558-714 ms, at most 10 ms of it this plugin's code |
| 2026-12-18 | quiet (the bulk runner's idle window) | 27.2 s, 37,750 read | 35.5 s, 0 read | 31.5 s (41.2 s) | 390 MB | 175 ms in the scans, 149 ms in the check; outside batch not measured, see below |
| 2026-12-19 | quiet (the bulk runner's idle window), `d10a727` | 24.0 s, 37,750 read | 27.3 s, 0 read | 31.8 s (56.0 s) | 404 MB | 107 ms in the scans, 155 ms in the check; 50.6-54.1 s after one edited note, see below |
| 2026-12-19 | quiet (the bulk runner's idle window), `06f0c90` | not run | not run | not run | not measured | outside batch only: plugin off about 5,000 s until Obsidian's resolver queue drained, 73.9 s of long tasks, longest 357 ms; plugin on, renamed back, one task of 82,536 ms (over budget, not yet attributed), see below |

The real-vault row (37,899 notes, 76,807 files and 14,688 folders) was taken inside the owner's running Obsidian, with the window hidden and the PC idle: the scans of a later start by reloading only the plugin (`disablePlugin`, `enablePlugin`), and two checks, the first after the reload and a warm one. `onload` took 599 ms, 861 ms and 1,988 ms over three reloads, because a reload after layout ready runs the path walk inside `enablePlugin`. `Consistent Attachments and Links` is not installed there, so the check is compared with its 40.5 s from an earlier run on the same vault. The renderer heap holds every plugin of that vault, so it says nothing about this plugin's 600 MB line. A CPU profile of the long tasks (through `require('@electron/remote').getCurrentWebContents().debugger`, since the renderer has no Node inspector) put the over-budget ones of this plugin in `PathCompatibilityComponent.checkTreeWith`, which walks every file and folder with `findNameCollisions` in one task, and in one misplaced-attachment batch of 147-240 ms, most of it in other plugins' patched attachment-path functions. Tasks of 0.3-1.6 s from other plugins ran in the same windows, with no frame of this plugin on their stack.

On 2026-12-18, with 3.0.0 (37,948 notes), `onload` took 316, 158 and 134 ms, and the path walk held no long task. A whole-vault scan's batch is sized only up to its first `await`, so the misplaced-attachment scan, which awaits once per attachment reference, ran 200 notes per task through other plugins' attachment-path functions: 0.2-0.55 s. `StartupScanScheduler.schedule` now hands each batch a `yieldIfDue` that gives the main thread back once a time slice is spent, which the misplaced-attachment, syntax and HTML scans call between notes, and "Check the entire vault" yields every 50 ms rather than `loop`'s 100 ms. That build was measured by loading its `main.js` from memory into the running Obsidian, so nothing was written to the vault's synced plugin folder: the longest task with a frame of this plugin was 169 ms in the scans. The scans' remaining 0.3-1.7 s tasks are `Advanced Metadata Cache` running through `Map View`'s `structuredClone` polyfill. The check's remaining 0.5-0.7 s tasks hold under 10 ms of this plugin's synchronous code. The profiler shows one of them as native `(program)` time with no JavaScript stack, so they need a renderer trace to attribute. Under `Advanced Debug Mode`'s long stack traces, the per-note watchdog of `VaultChecker.runStep` (a timer and an abort listener) cost 1.2 s of a profiled check.

The outside batch line renames 500 notes with backlinks and rewrites every link to them straight on disk through Node's `fs`, so Obsidian learns of them from its file watcher: first with the plugin off (the reference), then back with the plugin on. Its first run, on 2026-12-18 on the benchmark vault, did not finish, and showed why. Obsidian took the 500 renames in with the plugin off (106.6 s until its metadata worker went idle, 44.3 s of long tasks, none over 103 ms), but then went on resolving links: its `metadataCache.linkResolverQueue` held 1,150,124 entries for 35,130 notes, every note about 33 times, and it worked through them at 210-340 a second with no long task, about an hour of Obsidian's own work for one direction of the batch. The plugin's startup scans wait for that queue as for any indexing, and its link engine stayed in a burst all that time, queuing every `resolve` event: 97,452 queued changes after 5 minutes, held in memory until the end, then walked in one task by `prepareChanges`. `LinkEngineComponent` now queues a `changed` or `resolved` change once per path while it waits, so the queue holds at most one of each per note. The drain rate with the plugin on (208-240 a second) and off (214-334) differed by less than the noise between samples. The line now waits for Obsidian's resolver queue too, which makes it about two hours, so it runs only with `SPEED_BUDGET_OUTSIDE_BATCH=1`. Its lower-bound estimate (2026-12-18, Node, busy machine): 2.3.0 asked one core backlink lookup per changed path, which for a 548-file batch was 17.6-20.1 s of synchronous work on a 37,750-note vault, against 17-25 ms for the one pass over the resolved links that replaced it.

The first run that let the queue drain, on 2026-12-19, came after the burst queue was deduplicated and the changes of one task were compared together. With the plugin off, the 500 renames took about 5,000 s until the resolver queue was empty (a drain of about 240 a second), with 73.9 s of long tasks in all. The longest of them was 174 ms for the first 3,092 s and 357 ms by the end, all of it Obsidian's own work. With the plugin on, renaming back, one task held the main thread for 82,536 ms at the start of the phase. The benchmark's evaluation answered nothing for 170 s, and 134 s of long tasks ran in that time. Afterwards the burst queued at most one change per path (36,291 at 626 s), with no further long task while Obsidian drained its queue. The run was stopped there. Two profiled runs of the forward batch with the plugin on did not show that task: one with the plugin loaded at startup (longest 285 ms) and one with it re-enabled just before the batch (longest 562 ms). In both, this plugin's own frames came to 0.4-0.6 s of a 240-300 s profile, and every long task was Obsidian's (the file explorer's sort and `getLinkpathDest`). So the 82.5 s task comes with the rename-back direction, and whose code it is remains open. The line still times its two halves in opposite directions (the reference forward, the plugin back), so they do different work. Obsidian's own long tasks were also larger with the plugin on: 126.9 s by 270 s of the forward batch, against 39.8 s by 279 s with it off (in the run of 2026-12-18 that did not finish).

Two runs on the same quiet machine, minutes apart, differ by up to 40% in wall time, which is why the time lines carry a 1.5 margin and the check is compared with a reference timed in the same run.

## Recheck triggers

Measured on 2026-12-19 on the benchmark vault in the bulk runner's idle window, once with the sources `88dd573` had for the files `d10a727` changed (before) and once with `d10a727` (after). The test `rechecks only what a plugin update or a run-mode change can change` times each change until the scans settle, and `judges one edited note without a main-thread task over budget of its own` times one edit with the plugin off and on.

| Change | Before | After |
| --- | --- | --- |
| Plugin update (the next start with a new manifest version) | 30.8 s, 37,751 notes read, longest task 120 ms | 26.6 s, 1 note read (the one `Consistent Attachments and Links`' check created earlier in the run), longest task 85 ms |
| `syntax` run mode set on demand | 285.5 s, every check restarted: 280.3 s of long tasks, longest 1,513 ms, heap peak 1,064 MB | 4 ms, no long task |
| `syntax` run mode set back to continuous | over 224 s, every check restarted (the test's time limit ended it) | 0.9 s, 0 notes read, no long task |
| `paths` run mode on demand, then continuous | not reached (the same restart) | 3 ms, then 2.0 s, no long task |
| One edited note | 54.7 s longest task, 104.8 s of long tasks; plugin off: none | 50.6-54.1 s longest task over three runs, 100.2-103.2 s of long tasks; plugin off: none |

The restart a links or master run-mode change still runs costs about ten times a plugin start (285.5 s against 25.9 s in the same run), and the freeze after one edited note predates `d10a727`; both are open defects.

### On the owner vault

Measured on 2026-12-19 inside the owner's running Obsidian (38,104 notes, 3.0.0 installed, window hidden, the bulk runner's idle window), with the `88dd573` bundle (before) and the `d10a727` bundle (after), each loaded from memory as the Speed budget section of `AGENTS.md` describes, so every write to the plugin folder (each run-mode change saves `data.json`) was dropped. A plugin update is the next enable with the version that `getPluginManifest` answers bumped in memory: `enablePlugin` reads `manifest.json` again, so bumping `app.plugins.manifests[id].version` alone does not reach the plugin there. A phase ends once nothing was pending for 5 s.

| Change | Before | After |
| --- | --- | --- |
| Plugin update | 97.6 s, 38,104 notes read, longest task 1,553 ms | 11.0 s, 0 notes read, longest task 1,447 ms |
| `syntax` run mode set on demand | 414.5 s, every check restarted: 404 s of long tasks, 162 over 200 ms, longest 7,981 ms, renderer heap peak 3.2 GB of 4.4 GB | 0 s, no long task |
| `syntax` run mode set back to continuous | not run (the same restart, and the heap peak above was already past the renderer's safe line) | 0.9 s, 0 notes read, longest task 66 ms |
| `paths` run mode on demand, then continuous | not run (the same restart) | 0 s with one 533 ms task, then 2.9 s with none |
| One edited note | not run: it would write to the owner's synced notes, and its freeze is open on its own | not run |

The longest tasks of a start, 1.0-1.6 s on both builds, are the vault's other plugins, as the Measurements paragraph above says; the before restart's 8 s tasks are this plugin's own restart. A first start of each bundle read every note once (19.7-27.1 s), because the kept syntax results were keyed by another version.

The HTML resolve-again was timed there too, though only 5 of the vault's notes hold an HTML resource tag: kept answers for 5,000 more notes (1,000 of them naming `common.png`) were handed to the loaded build's `HtmlCheckComponent`, and a create was passed to its `scheduleResolveAgain` with no file written. Before, any create resolved all 5,005 notes again, in one task of 77-280 ms. After, a create of `common.png` resolved its 1,000 notes in 12-17 ms, and a create of a file no note names resolved none, in 0-1 ms.

The outside batch of 500 changes was not timed before `d10a727`: that commit's only change on the file-event path is the HTML resolve-again, and the benchmark vault has no `Advanced Metadata Cache`, so a before run there would time the same code as an after run.

To time an older build against the same benchmark, check out that commit's version of the changed source files and their tests (`git checkout <commit> -- <files>`), `npm run build` (the benchmark loads `dist`), run, then `git checkout HEAD -- <files>` and build again. One test and the indexing wait run alone with `npx vitest run --project=integration-tests:desktop-performance --project=integration-tests:desktop-performance:* -t "waits for Obsidian|<test name>"`.
