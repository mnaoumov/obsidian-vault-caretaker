/**
 * @file
 *
 * The speed budget of `docs/speed-budget.md`, measured on a generated vault of the owner vault's size and shape
 * (`scripts/speed-budget-global-setup.ts`), and failed when a line is exceeded.
 *
 * Every wait is a `pollInObsidian` from Node, never a wait inside one evaluation: the work being timed runs for
 * minutes on this vault. A probe installed once per phase on `window` samples what a single evaluation cannot see: the
 * longest main-thread task (a `longtask` observer), the heap peak (sampled every 50 ms), the notes read through
 * `vault.cachedRead`, and when the plugin last had a whole-vault scan pending (`Plugin.pendingScanCount`).
 *
 * The startup scans are timed by disabling and enabling the plugin, which runs them again exactly as an Obsidian start
 * does once indexing has ended: first with the kept syntax results deleted (the first start in a vault), then again
 * with them kept (any later start with no change).
 */

import type {
  FileSystemAdapter,
  TFile
} from 'obsidian';

import { pollInObsidian } from 'obsidian-integration-testing';
import {
  afterAll,
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

import {
  CONSISTENT_ATTACHMENTS_AND_LINKS_PLUGIN_ID,
  SPEED_BUDGET_NOTE_COUNT
} from '../scripts/helpers/speed-budget-vault.ts';
import {
  SPEED_BUDGET_CHECK_TO_CONSISTENT_ATTACHMENTS_AND_LINKS_RATIO,
  SPEED_BUDGET_COLD_SCAN_IN_MILLISECONDS,
  SPEED_BUDGET_HEAP_PEAK_IN_BYTES,
  SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS,
  SPEED_BUDGET_ONLOAD_IN_MILLISECONDS,
  SPEED_BUDGET_WARM_SCAN_IN_MILLISECONDS
} from '../scripts/helpers/speed-budget.ts';
import { SYNTAX_RESULT_STORE_ID } from './syntax-result-cache.ts';

const PLUGIN_ID = 'vault-caretaker';
const PROBE_KEY = '__vaultCaretakerSpeedBudgetProbe';
const SAMPLE_INTERVAL_IN_MILLISECONDS = 50;
const POLL_INTERVAL_IN_MILLISECONDS = 1000;
const STABLE_POLLS_REQUIRED = 3;
const PHASE_TIMEOUT_IN_MILLISECONDS = 540_000;
const TEST_TIMEOUT_IN_MILLISECONDS = 600_000;
// Before the run modes were split per group, each run-mode change restarted every check: 4-5 minutes on this vault.
const RECHECK_TEST_TIMEOUT_IN_MILLISECONDS = 3_600_000;
/*
After the outside batch Obsidian queues about 1.15 million link resolutions (every note about 33 times) and works
through them at 210-340 a second: about an hour per direction, measured on 2026-12-18. So a phase waits for that queue
too, and the line runs only when asked for, with `SPEED_BUDGET_OUTSIDE_BATCH=1`. Both halves take about 3 hours, longer
than a bulk session lives, so `SPEED_BUDGET_OUTSIDE_BATCH=plugin` runs the plugin-on half alone (about 90 minutes), held
to the budget only, to compare with the plugin-off reference of an earlier run.
*/
const OUTSIDE_BATCH_TEST_TIMEOUT_IN_MILLISECONDS = 18_000_000;
const OUTSIDE_BATCH_PHASE_TIMEOUT_IN_MILLISECONDS = 7_200_000;
const outsideBatchMode = process.env['SPEED_BUDGET_OUTSIDE_BATCH'];
const isOutsideBatchEnabled = outsideBatchMode === '1' || outsideBatchMode === 'plugin';
const isOutsideBatchReferenceSkipped = outsideBatchMode === 'plugin';
// How often a long phase logs what it still waits on.
const PROGRESS_LOG_INTERVAL_IN_MILLISECONDS = 15_000;

/**
How many notes the outside batch renames, with every link to them rewritten: the 548 files of the batch the owner saw
reported as broken links minutes later.
*/
const OUTSIDE_BATCH_SIZE = 500;
/*
The plugin-off reference renames the first set of notes and the plugin-on half the second, both forward, so both
halves time the same work. Until 2026-12-20 the plugin-on half renamed the reference's notes back, a different change.
*/
const OUTSIDE_BATCH_REFERENCE_SET = '0';
const OUTSIDE_BATCH_PLUGIN_SET = '1';
const OUTSIDE_BATCH_SUFFIX = '-renamed';
// The folders of the note that takes the most linked name, with the plugin off and on; each is deleted after its phase.
const NAMESAKE_REFERENCE_FOLDER = 'speed-budget-namesake-reference';
const NAMESAKE_FOLDER = 'speed-budget-namesake';

/**
Obsidian's queue of notes whose links it resolves again (`metadataCache.linkResolverQueue`), not in the typings.
*/
interface LinkResolverQueue {
  readonly items?: LinkResolverQueueItems;
}

interface LinkResolverQueueItems {
  readonly offset: number;
  readonly queue: readonly unknown[];
}

type PhaseKind =
  | 'check-reference'
  | 'check'
  | 'disable-reference'
  | 'disable'
  | 'edit-note'
  | 'enable-reference'
  | 'enable'
  | 'first-start'
  | 'namesake'
  | 'outside-rename'
  | 'plugin-update'
  | 'run-mode'
  | 'settle';

interface PhaseMeasurement {
  readonly durationInMilliseconds: number;
  readonly heapPeakInBytes: number;
  readonly longestTaskInMilliseconds: number;
  /**
  The main-thread time of every long task of the phase, the load of the plugin left out.
  */
  readonly longTaskTotalInMilliseconds: number;
  readonly onloadInMilliseconds: number;
  readonly readCount: number;
}

interface ProbeStatus extends PhaseMeasurement {
  readonly error: null | string;
  readonly isDone: boolean;
  readonly metadataTaskCount: number;
  readonly pendingLinkChangeCount: number;
  readonly pendingScanCount: number;
  readonly resolverQueueLength: number;
}

interface SpeedBudgetProbe {
  readonly done: boolean;
  readonly error: null | string;
  readonly heapPeakInBytes: number;
  readonly lastPendingAt: number;
  readonly longestTaskInMilliseconds: number;
  readonly longTaskTotalInMilliseconds: number;
  readonly onloadInMilliseconds: number;
  readonly readCount: number;
  readonly startedAt: number;
  readonly stop: () => void;
}

const measurements = new Map<string, number>();

/**
 * Installs a fresh probe, starts one phase inside Obsidian, then polls until the probe says the phase's work ended and
 * no scan is pending, for {@link STABLE_POLLS_REQUIRED} polls in a row.
 *
 * @param phaseKind - What the phase starts.
 * @param phaseArgument - What a `run-mode` phase sets, as `<group>=<mode>`, or the set of notes an `outside-rename`
 *   phase renames.
 * @returns The phase's measurement; its duration runs to the end of the work or to the last sample with a scan pending.
 */
async function measurePhase(phaseKind: PhaseKind, phaseArgument = ''): Promise<PhaseMeasurement> {
  // A marker line in the log, so a profiler attached from outside can start at a phase.
  console.warn(`Speed budget phase: ${phaseKind} ${phaseArgument}`);
  let stablePolls = 0;
  let lastProgressLogAt = Date.now();
  const isOutsideBatch = phaseKind === 'outside-rename';
  const status = await pollInObsidian({
    input: {
      batchSize: OUTSIDE_BATCH_SIZE,
      batchSuffix: OUTSIDE_BATCH_SUFFIX,
      phaseArgument,
      phaseKind,
      pluginId: PLUGIN_ID,
      probeKey: PROBE_KEY,
      referencePluginId: CONSISTENT_ATTACHMENTS_AND_LINKS_PLUGIN_ID,
      sampleIntervalInMilliseconds: SAMPLE_INTERVAL_IN_MILLISECONDS,
      syntaxResultStoreId: SYNTAX_RESULT_STORE_ID
    },
    intervalInMilliseconds: POLL_INTERVAL_IN_MILLISECONDS,
    poll({ app, pluginId, probeKey }): ProbeStatus {
      const probe = Reflect.get(window, probeKey) as SpeedBudgetProbe | undefined;
      if (!probe) {
        throw new Error('The speed budget probe is missing');
      }
      const plugin = app.plugins.getPlugin(pluginId) as null | Plugin;
      const pendingLinkChangeCount = plugin?.pendingLinkChangeCount ?? 0;
      // Obsidian's own queue of notes whose links it resolves again; not in the typings.
      const resolverItems = (Reflect.get(app.metadataCache, 'linkResolverQueue') as LinkResolverQueue | undefined)?.items;
      const resolverQueueLength = resolverItems ? resolverItems.queue.length - resolverItems.offset : 0;
      const end = probe.done ? Math.max(probe.lastPendingAt, probe.startedAt) : performance.now();
      return {
        durationInMilliseconds: end - probe.startedAt,
        error: probe.error,
        heapPeakInBytes: probe.heapPeakInBytes,
        isDone: probe.done,
        longestTaskInMilliseconds: probe.longestTaskInMilliseconds,
        longTaskTotalInMilliseconds: probe.longTaskTotalInMilliseconds,
        metadataTaskCount: app.metadataCache.inProgressTaskCount,
        onloadInMilliseconds: probe.onloadInMilliseconds,
        pendingLinkChangeCount,
        pendingScanCount: (plugin?.pendingScanCount ?? 0) + pendingLinkChangeCount + app.metadataCache.inProgressTaskCount + resolverQueueLength,
        readCount: probe.readCount,
        resolverQueueLength
      };
    },
    async start({ app, batchSize, batchSuffix, phaseArgument: argument, phaseKind: kind, pluginId, probeKey, referencePluginId, sampleIntervalInMilliseconds, syntaxResultStoreId }): Promise<void> {
      interface ComponentTree {
        readonly _children?: readonly ComponentTree[];
      }
      interface ConsistencyChecker {
        readonly checkConsistency: () => Promise<void>;
      }
      interface FileSystemPromises {
        readonly readFile: (path: string, encoding: 'utf-8') => Promise<string>;
        readonly rename: (oldPath: string, newPath: string) => Promise<void>;
        readonly writeFile: (path: string, text: string, encoding: 'utf-8') => Promise<void>;
      }
      interface FileSystemModule {
        readonly promises: FileSystemPromises;
      }
      interface HeapMemory {
        readonly usedJSHeapSize: number;
      }
      interface HeapPerformance {
        readonly memory?: HeapMemory;
      }
      const MAX_DELETE_ATTEMPTS = 50;
      const DELETE_RETRY_IN_MILLISECONDS = 100;
      const MAX_CHECKER_ATTEMPTS = 600;

      (Reflect.get(window, probeKey) as SpeedBudgetProbe | undefined)?.stop();

      function readHeap(): number {
        return (performance as HeapPerformance).memory?.usedJSHeapSize ?? 0;
      }

      const vault = app.vault;
      const ownCachedRead = Object.getOwnPropertyDescriptor(vault, 'cachedRead');
      const originalCachedRead = vault.cachedRead.bind(vault);
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          probe.addTask(entry.startTime, entry.duration);
        }
      });
      const sampler = window.setInterval(() => {
        probe.heapPeakInBytes = Math.max(probe.heapPeakInBytes, readHeap());
        const plugin = app.plugins.getPlugin(pluginId) as null | Plugin;
        const resolverItems = (Reflect.get(app.metadataCache, 'linkResolverQueue') as LinkResolverQueue | undefined)?.items;
        const resolverQueueLength = resolverItems ? resolverItems.queue.length - resolverItems.offset : 0;
        if ((plugin?.pendingScanCount ?? 0) + (plugin?.pendingLinkChangeCount ?? 0) + app.metadataCache.inProgressTaskCount + resolverQueueLength > 0) {
          probe.lastPendingAt = performance.now();
        }
      }, sampleIntervalInMilliseconds);
      // The poll reads the probe through the readonly interface; only this phase writes it.
      class MutableProbe implements SpeedBudgetProbe {
        public done = false;
        public error: null | string = null;
        public heapPeakInBytes = readHeap();
        public lastPendingAt = 0;
        public onloadInMilliseconds = 0;
        public readCount = 0;
        public startedAt = performance.now();
        // A task that starts while Obsidian loads the plugin is the load itself, which the onload line budgets.
        public get longestTaskInMilliseconds(): number {
          let longest = 0;
          for (const [startTime, duration] of this.tasks) {
            if (startTime >= this.loadStartedAt && startTime <= this.loadEndedAt) {
              continue;
            }
            longest = Math.max(longest, duration);
          }
          return longest;
        }

        public get longTaskTotalInMilliseconds(): number {
          let total = 0;
          for (const [startTime, duration] of this.tasks) {
            if (startTime < this.loadStartedAt || startTime > this.loadEndedAt) {
              total += duration;
            }
          }
          return total;
        }

        private loadEndedAt = -1;
        private loadStartedAt = -1;

        private readonly tasks: [startTime: number, duration: number][] = [];

        public addTask(startTime: number, duration: number): void {
          this.tasks.push([startTime, duration]);
        }

        public markLoad(startedAt: number, endedAt: number): void {
          this.loadStartedAt = startedAt;
          this.loadEndedAt = endedAt;
        }

        public restartClock(): void {
          this.startedAt = performance.now();
        }

        public stop(): void {
          observer.disconnect();
          window.clearInterval(sampler);
          if (ownCachedRead) {
            Object.defineProperty(vault, 'cachedRead', ownCachedRead);
          } else {
            Reflect.deleteProperty(vault, 'cachedRead');
          }
        }
      }
      const probe = new MutableProbe();
      observer.observe({ type: 'longtask' });
      Object.defineProperty(vault, 'cachedRead', {
        configurable: true,
        async value(file: TFile): Promise<string> {
          probe.readCount++;
          return originalCachedRead(file);
        },
        writable: true
      });
      Reflect.set(window, probeKey, probe);

      function finish(): void {
        probe.lastPendingAt = performance.now();
        probe.done = true;
      }

      function fail(error: unknown): void {
        probe.error = String(error);
        probe.done = true;
      }

      async function enable(id: string): Promise<void> {
        const enabledAt = performance.now();
        if (!await app.plugins.enablePlugin(id)) {
          throw new Error(`Obsidian did not enable ${id}`);
        }
        const enabledEndAt = performance.now();
        probe.onloadInMilliseconds = enabledEndAt - enabledAt;
        probe.markLoad(enabledAt, enabledEndAt);
        finish();
      }

      async function deleteKeptSyntaxResults(): Promise<void> {
        // The store closes asynchronously when the plugin unloads; a deletion it blocks is retried.
        const name = `obsidian-lib:${JSON.stringify([app.appId, pluginId, syntaxResultStoreId])}`;
        for (let attempt = 0; attempt <= MAX_DELETE_ATTEMPTS; attempt++) {
          const isDeleted = await new Promise<boolean>((resolve, reject) => {
            const request = indexedDB.deleteDatabase(name);
            request.addEventListener('success', () => {
              resolve(true);
            });
            request.addEventListener('error', () => {
              reject(request.error ?? new Error('deleteDatabase failed'));
            });
            request.addEventListener('blocked', () => {
              resolve(false);
            });
          });
          if (isDeleted) {
            return;
          }
          await new Promise((resolve) => {
            window.setTimeout(resolve, DELETE_RETRY_IN_MILLISECONDS);
          });
        }
        throw new Error('The kept syntax results stayed open');
      }

      function searchConsistencyChecker(): ConsistencyChecker | null {
        const root = app.plugins.getPlugin(referencePluginId) as ComponentTree | null;
        const queue = [...(root?._children ?? [])];
        let component = queue.shift();
        while (component) {
          if (typeof (component as Partial<ConsistencyChecker>).checkConsistency === 'function') {
            return component as ComponentTree & ConsistencyChecker;
          }
          queue.push(...(component._children ?? []));
          component = queue.shift();
        }
        return null;
      }

      async function findConsistencyChecker(): Promise<ConsistencyChecker> {
        // Its checker is built when its feature surface loads, after `enablePlugin` returns.
        for (let attempt = 0; attempt <= MAX_CHECKER_ATTEMPTS; attempt++) {
          const checker = searchConsistencyChecker();
          if (checker) {
            return checker;
          }
          await new Promise((resolve) => {
            window.setTimeout(resolve, DELETE_RETRY_IN_MILLISECONDS);
          });
        }
        const root = app.plugins.getPlugin(referencePluginId) as ComponentTree | null;
        throw new Error(`${referencePluginId} has no consistency checker (loaded: ${String(Boolean(root))}, enabled: ${String(app.plugins.enabledPlugins.has(referencePluginId))}, children: ${String(root?._children?.length ?? 0)})`);
      }

      /**
      Renames notes and rewrites every link to them straight on disk, as a script or a sync outside Obsidian does, so
      Obsidian learns of them from its file watcher. The notes with backlinks are listed once, in path order, and set
      `setIndex` is the `setIndex`-th run of `batchSize` of them, so two sets never share a note.
      */
      async function renameFromOutside(setIndex: number): Promise<void> {
        const candidatesKey = `${probeKey}:outsideCandidates`;
        const renamedKey = `${probeKey}:outsideRenamed`;
        let candidates = Reflect.get(window, candidatesKey) as [target: string, sources: string[]][] | undefined;
        if (!candidates) {
          const sources = new Map<string, string[]>();
          for (const [source, destinations] of Object.entries(app.metadataCache.resolvedLinks)) {
            for (const destination of Object.keys(destinations)) {
              if (!destination.startsWith('big/') || !destination.endsWith('.md')) {
                continue;
              }
              const list = sources.get(destination) ?? [];
              list.push(source);
              sources.set(destination, list);
            }
          }
          candidates = [...sources].sort(([a], [b]) => a.localeCompare(b));
          Reflect.set(window, candidatesKey, candidates);
        }
        const batch = new Map(candidates.slice(setIndex * batchSize, (setIndex + 1) * batchSize));
        if (batch.size < batchSize) {
          throw new Error(`Only ${String(batch.size)} notes with backlinks are left for set ${String(setIndex)}`);
        }
        // The notes an earlier set renamed: a source among them is read at its new path.
        const renamedPaths = (Reflect.get(window, renamedKey) as Set<string> | undefined) ?? new Set<string>();
        Reflect.set(window, renamedKey, renamedPaths);
        const fsPromises = (window.require('node:fs') as FileSystemModule).promises;
        const adapter = app.vault.adapter as FileSystemAdapter;
        function renamed(path: string): string {
          return `${path.slice(0, -'.md'.length)}${batchSuffix}.md`;
        }
        // A prose note links to another as `(../<path below big/>)`.
        function linkOf(path: string): string {
          return `(../${path.slice('big/'.length)})`;
        }
        const rewrites = new Map<string, [from: string, to: string][]>();
        for (const target of batch.keys()) {
          await fsPromises.rename(adapter.getFullPath(target), adapter.getFullPath(renamed(target)));
          renamedPaths.add(target);
        }
        for (const [target, linkSources] of batch) {
          for (const source of linkSources) {
            const sourcePath = renamedPaths.has(source) ? renamed(source) : source;
            const list = rewrites.get(sourcePath) ?? [];
            list.push([linkOf(target), linkOf(renamed(target))]);
            rewrites.set(sourcePath, list);
          }
        }
        for (const [sourcePath, pairs] of rewrites) {
          const fullPath = adapter.getFullPath(sourcePath);
          let text = await fsPromises.readFile(fullPath, 'utf-8');
          for (const [from, to] of pairs) {
            text = text.split(from).join(to);
          }
          await fsPromises.writeFile(fullPath, text, 'utf-8');
        }
      }

      // Sets one group's run mode from `<group>=<mode>`, as the settings tab saves it.
      async function setRunMode(assignment: string): Promise<void> {
        const [group = '', mode = ''] = assignment.split('=', 2);
        await (app.plugins.getPlugin(pluginId) as Plugin).settingsComponent?.editAndSave((settings) => {
          const modes: Record<string, string> = { ...settings.checkRunModes };
          // A group set back to continuous is dropped.
          if (mode === 'Continuous') {
            Reflect.deleteProperty(modes, group);
          } else {
            modes[group] = mode;
          }
          // The enum's values; the callback runs inside Obsidian, where nothing can be imported.
          Object.assign(settings, { checkRunModes: modes });
        });
      }

      /*
      `create:<folder>` makes a note that takes the name the most notes link to, in a folder of its own: Obsidian
      resolves every note with a link ending in that name again, and until 2026-12-21 the plugin judged them all at the
      create as well. `delete:<folder>` deletes that folder and its note.
      */
      async function toggleNamesake(namesakeArgument: string): Promise<void> {
        const [action, folderPath = ''] = namesakeArgument.split(':', 2);
        if (action === 'delete') {
          const folder = app.vault.getFolderByPath(folderPath);
          if (!folder) {
            throw new Error(`The speed budget made no folder ${folderPath}`);
          }
          await app.vault.delete(folder, true);
          return;
        }
        const counts = new Map<string, number>();
        for (const destinations of Object.values(app.metadataCache.resolvedLinks)) {
          for (const destination of Object.keys(destinations)) {
            if (!destination.endsWith('.md')) {
              continue;
            }
            const name = destination.slice(destination.lastIndexOf('/') + 1).toLowerCase();
            counts.set(name, (counts.get(name) ?? 0) + 1);
          }
        }
        const [name] = [...counts].sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b))[0] ?? [];
        if (!name) {
          throw new Error('The generated vault has no linked note');
        }
        await app.vault.createFolder(folderPath);
        await app.vault.create(`${folderPath}/${name}`, 'Created by the speed budget.\n');
      }

      try {
        switch (kind) {
          case 'check': {
            (app.plugins.getPlugin(pluginId) as Plugin).runCheck({ kind: 'vault', path: '' }).then(finish).catch(fail);
            break;
          }
          case 'check-reference': {
            const checker = await findConsistencyChecker();
            probe.restartClock();
            checker.checkConsistency().then(finish).catch(fail);
            break;
          }
          case 'disable': {
            await app.plugins.disablePlugin(pluginId);
            finish();
            break;
          }
          case 'disable-reference': {
            await app.plugins.disablePlugin(referencePluginId);
            finish();
            break;
          }
          case 'edit-note': {
            // One note edited as a user edits it: the change every continuous check follows.
            const note = app.vault.getMarkdownFiles().filter((file) => file.path.startsWith('big/')).sort((a, b) => a.path.localeCompare(b.path))[0];
            if (!note) {
              throw new Error('The generated vault has no note to edit');
            }
            await app.vault.process(note, (text) => `${text}\nEdited by the speed budget.\n`);
            finish();
            break;
          }
          case 'enable': {
            await enable(pluginId);
            break;
          }
          case 'enable-reference': {
            await enable(referencePluginId);
            break;
          }
          case 'first-start': {
            await app.plugins.disablePlugin(pluginId);
            await deleteKeptSyntaxResults();
            probe.restartClock();
            await enable(pluginId);
            break;
          }
          case 'namesake': {
            await toggleNamesake(argument);
            finish();
            break;
          }
          case 'outside-rename': {
            await renameFromOutside(Number(argument));
            finish();
            break;
          }
          case 'plugin-update': {
            // A plugin update that leaves the syntax checks alone: the next start with a new manifest version.
            await app.plugins.disablePlugin(pluginId);
            const manifest = app.plugins.manifests[pluginId];
            if (!manifest) {
              throw new Error(`${pluginId} has no manifest`);
            }
            manifest.version = `${manifest.version}-speed-budget-update`;
            probe.restartClock();
            await enable(pluginId);
            break;
          }
          case 'run-mode': {
            await setRunMode(argument);
            finish();
            break;
          }
          case 'settle': {
            finish();
            break;
          }
          default: {
            throw new Error(`Unknown phase ${String(kind)}`);
          }
        }
      } catch (error) {
        fail(error);
      }
    },
    timeoutInMilliseconds: isOutsideBatch ? OUTSIDE_BATCH_PHASE_TIMEOUT_IN_MILLISECONDS : PHASE_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: `the ${phaseKind} phase to end`,
    until(result) {
      if (result.error) {
        return true;
      }
      stablePolls = result.isDone && result.pendingScanCount === 0 ? stablePolls + 1 : 0;
      if (Date.now() - lastProgressLogAt >= PROGRESS_LOG_INTERVAL_IN_MILLISECONDS) {
        lastProgressLogAt = Date.now();
        console.warn(
          `Speed budget phase ${phaseKind}: ${String(Math.round(result.durationInMilliseconds / 1000))} s, done ${String(result.isDone)}, pending ${String(result.pendingScanCount)} (link changes ${String(result.pendingLinkChangeCount)}, metadata tasks ${String(result.metadataTaskCount)}, link resolutions ${String(result.resolverQueueLength)}), long tasks ${String(Math.round(result.longTaskTotalInMilliseconds))} ms, longest ${String(Math.round(result.longestTaskInMilliseconds))} ms`
        );
      }
      return stablePolls >= STABLE_POLLS_REQUIRED;
    }
  });
  if (status.error) {
    throw new Error(status.error);
  }
  return status;
}

function record(name: string, value: number): void {
  measurements.set(name, Math.round(value));
}

function recordPhase(name: string, phase: PhaseMeasurement): void {
  record(`${name}: time (ms)`, phase.durationInMilliseconds);
  record(`${name}: notes read`, phase.readCount);
  record(`${name}: heap peak (MB)`, phase.heapPeakInBytes / 1024 / 1024);
  record(`${name}: longest task (ms)`, phase.longestTaskInMilliseconds);
  record(`${name}: long tasks in all (ms)`, phase.longTaskTotalInMilliseconds);
}

async function waitForIndexing(): Promise<void> {
  let stablePolls = 0;
  await pollInObsidian({
    input: { noteCount: SPEED_BUDGET_NOTE_COUNT },
    intervalInMilliseconds: POLL_INTERVAL_IN_MILLISECONDS,
    poll({ app, noteCount }) {
      return app.vault.getMarkdownFiles().length >= noteCount && app.metadataCache.inProgressTaskCount === 0;
    },
    timeoutInMilliseconds: PHASE_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: 'Obsidian to index the generated vault',
    until(isSettled) {
      stablePolls = isSettled ? stablePolls + 1 : 0;
      return stablePolls >= STABLE_POLLS_REQUIRED;
    }
  });
}

describe('Speed budget on an owner-sized vault', () => {
  afterAll(() => {
    const lines = [...measurements].map(([name, value]) => `${name}: ${String(value)}`);
    // A warning, the one console level the suite may print, so the measurements show in every reporter.
    console.warn(['Speed budget measurements:', ...lines].join('\n'));
  });

  it('waits for Obsidian to index the vault and for the startup scans of the app start to end', async () => {
    await waitForIndexing();
    await measurePhase('settle');
  }, TEST_TIMEOUT_IN_MILLISECONDS);

  it('runs the startup scans of a first start within budget, reading every note once', async () => {
    const phase = await measurePhase('first-start');
    recordPhase('First start scans', phase);
    record('First start: onload (ms)', phase.onloadInMilliseconds);
    expect(phase.readCount).toBeGreaterThanOrEqual(SPEED_BUDGET_NOTE_COUNT);
    expect(phase.onloadInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_ONLOAD_IN_MILLISECONDS);
    expect(phase.durationInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_COLD_SCAN_IN_MILLISECONDS);
    expect(phase.heapPeakInBytes).toBeLessThanOrEqual(SPEED_BUDGET_HEAP_PEAK_IN_BYTES);
    expect(phase.longestTaskInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS);
  }, TEST_TIMEOUT_IN_MILLISECONDS);

  it('runs the startup scans of a later start with no change within budget, reading no note', async () => {
    await measurePhase('disable');
    const phase = await measurePhase('enable');
    recordPhase('Later start scans', phase);
    record('Later start: onload (ms)', phase.onloadInMilliseconds);
    expect(phase.readCount).toBe(0);
    expect(phase.onloadInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_ONLOAD_IN_MILLISECONDS);
    expect(phase.durationInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_WARM_SCAN_IN_MILLISECONDS);
    expect(phase.heapPeakInBytes).toBeLessThanOrEqual(SPEED_BUDGET_HEAP_PEAK_IN_BYTES);
    expect(phase.longestTaskInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS);
  }, TEST_TIMEOUT_IN_MILLISECONDS);

  it('checks the entire vault no slower than Consistent Attachments and Links checks it', async () => {
    const check = await measurePhase('check');
    recordPhase('Check the entire vault', check);

    /*
    The reference runs with this plugin off. With it on, the reference's time ran until this plugin had followed the
    report note the reference writes, so it timed this plugin too: 40.5-62.1 s with a 19-23 s longest task before an
    edited note stopped judging every note sharing a name with its links (2026-12-20), and 1.1 s after, which read as a
    broken reference.
    */
    await measurePhase('disable');
    await measurePhase('enable-reference');
    await waitForIndexing();
    const reference = await measurePhase('check-reference');
    recordPhase('Consistent Attachments and Links check', reference);
    await measurePhase('disable-reference');
    await measurePhase('enable');

    expect(check.durationInMilliseconds).toBeLessThanOrEqual(reference.durationInMilliseconds * SPEED_BUDGET_CHECK_TO_CONSISTENT_ATTACHMENTS_AND_LINKS_RATIO);
    expect(check.heapPeakInBytes).toBeLessThanOrEqual(SPEED_BUDGET_HEAP_PEAK_IN_BYTES);
    expect(check.longestTaskInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS);
  }, TEST_TIMEOUT_IN_MILLISECONDS);

  it('rechecks only what a plugin update or a run-mode change can change', async () => {
    const update = await measurePhase('plugin-update');
    recordPhase('Plugin update scans', update);
    for (const group of ['syntax', 'paths']) {
      recordPhase(`Run mode: ${group} on demand`, await measurePhase('run-mode', `${group}=OnDemand`));
      recordPhase(`Run mode: ${group} continuous`, await measurePhase('run-mode', `${group}=Continuous`));
    }
    /*
    The kept syntax results are keyed by the syntax-check version, so an update that leaves the checks alone reads no note
    but one created after the kept results were written; the report `Consistent Attachments and Links`' check writes is
    read when this plugin is enabled again after that check, so the update usually reads none.
    */
    expect(update.readCount).toBeLessThanOrEqual(1);
  }, RECHECK_TEST_TIMEOUT_IN_MILLISECONDS);

  it('restarts every check after a links run-mode change no slower than a later start', async () => {
    /*
    A links change still restarts every check. Until 2026-12-20 the misplaced-attachment check followed the restarted
    link snapshot batch by batch, then scanned again: 285 s on this vault, against 26 s for a start.
    */
    const onDemand = await measurePhase('run-mode', 'links=OnDemand');
    recordPhase('Run mode: links on demand', onDemand);
    const continuous = await measurePhase('run-mode', 'links=Continuous');
    recordPhase('Run mode: links continuous', continuous);
    for (const phase of [onDemand, continuous]) {
      expect(phase.durationInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_WARM_SCAN_IN_MILLISECONDS);
      expect(phase.heapPeakInBytes).toBeLessThanOrEqual(SPEED_BUDGET_HEAP_PEAK_IN_BYTES);
      expect(phase.longestTaskInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS);
    }
  }, RECHECK_TEST_TIMEOUT_IN_MILLISECONDS);

  it('judges one edited note without a main-thread task over budget of its own', async () => {
    // The reference: Obsidian alone takes the edit in, with the plugin off.
    await measurePhase('disable');
    const reference = await measurePhase('edit-note');
    recordPhase('One edited note, plugin off', reference);
    await measurePhase('enable');
    const edit = await measurePhase('edit-note');
    recordPhase('One edited note', edit);
    // The first edit after the startup scans and a later one cost alike.
    const secondEdit = await measurePhase('edit-note');
    recordPhase('One edited note, second edit', secondEdit);
    const budget = Math.max(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS, reference.longestTaskInMilliseconds);
    expect(edit.longestTaskInMilliseconds).toBeLessThanOrEqual(budget);
    expect(secondEdit.longestTaskInMilliseconds).toBeLessThanOrEqual(budget);
  }, TEST_TIMEOUT_IN_MILLISECONDS);

  it('judges a new note taking a name many notes link to without a main-thread task over budget of its own', async () => {
    // The reference: Obsidian alone takes the note in and resolves the notes linking to its name again, with the plugin off.
    await measurePhase('disable');
    const reference = await measurePhase('namesake', `create:${NAMESAKE_REFERENCE_FOLDER}`);
    recordPhase('New namesake note, plugin off', reference);
    const referenceDeletion = await measurePhase('namesake', `delete:${NAMESAKE_REFERENCE_FOLDER}`);
    recordPhase('Namesake note deleted, plugin off', referenceDeletion);
    await measurePhase('enable');
    const creation = await measurePhase('namesake', `create:${NAMESAKE_FOLDER}`);
    recordPhase('New namesake note', creation);
    const deletion = await measurePhase('namesake', `delete:${NAMESAKE_FOLDER}`);
    recordPhase('Namesake note deleted', deletion);
    expect(creation.longestTaskInMilliseconds).toBeLessThanOrEqual(Math.max(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS, reference.longestTaskInMilliseconds));
    expect(deletion.longestTaskInMilliseconds).toBeLessThanOrEqual(Math.max(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS, referenceDeletion.longestTaskInMilliseconds));
  }, RECHECK_TEST_TIMEOUT_IN_MILLISECONDS);

  it.runIf(isOutsideBatchEnabled)('judges a batch of 500 renames made outside Obsidian without a main-thread task over budget of its own', async () => {
    // The reference: Obsidian alone takes the batch in, with the plugin off.
    await measurePhase('disable');
    const reference = isOutsideBatchReferenceSkipped ? null : await measurePhase('outside-rename', OUTSIDE_BATCH_REFERENCE_SET);
    if (reference) {
      recordPhase('Outside batch, plugin off', reference);
    }
    await measurePhase('enable');
    const batch = await measurePhase('outside-rename', OUTSIDE_BATCH_PLUGIN_SET);
    recordPhase('Outside batch, plugin on', batch);
    if (reference) {
      record('Outside batch: plugin long tasks (ms)', batch.longTaskTotalInMilliseconds - reference.longTaskTotalInMilliseconds);
    }
    // Obsidian's own indexing of the batch can hold the thread longer than the budget; the plugin must add no longer task.
    expect(batch.longestTaskInMilliseconds).toBeLessThanOrEqual(Math.max(SPEED_BUDGET_LONGEST_TASK_IN_MILLISECONDS, reference?.longestTaskInMilliseconds ?? 0));
    expect(batch.heapPeakInBytes).toBeLessThanOrEqual(SPEED_BUDGET_HEAP_PEAK_IN_BYTES);
  }, OUTSIDE_BATCH_TEST_TIMEOUT_IN_MILLISECONDS);
});
