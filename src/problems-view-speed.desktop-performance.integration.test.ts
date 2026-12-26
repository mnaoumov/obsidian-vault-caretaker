/**
 * @file
 *
 * How long the Problems view holds the main thread on an owner-sized vault (`scripts/speed-budget-global-setup.ts`)
 * while a scan publishes tens of thousands of problems, while it opens over them, and while "Check the entire vault"
 * runs. Fails when one block of the view's own code passes `SPEED_BUDGET_PROBLEMS_VIEW_BLOCK_IN_MILLISECONDS`.
 *
 * The view's own blocks are timed by wrapping its methods, since a long task also holds the check, Obsidian's indexing
 * and the layout. The long tasks are printed beside them.
 */

import type { View } from 'obsidian';

import { pollInObsidian } from 'obsidian-integration-testing';
import {
  afterAll,
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';
import type { ProblemsView } from './problems-view.ts';

import { SPEED_BUDGET_NOTE_COUNT } from '../scripts/helpers/speed-budget-vault.ts';
import { SPEED_BUDGET_PROBLEMS_VIEW_BLOCK_IN_MILLISECONDS } from '../scripts/helpers/speed-budget.ts';

const PROBE_KEY = '__vaultCaretakerProblemsViewProbe';
const POLL_INTERVAL_IN_MILLISECONDS = 1000;
const STABLE_POLLS_REQUIRED = 4;
// Under a shared processor cap the indexing of the vault and the startup scans took over nine minutes.
const SETUP_TIMEOUT_IN_MILLISECONDS = 1_500_000;
const PHASE_TIMEOUT_IN_MILLISECONDS = 540_000;
const TEST_TIMEOUT_IN_MILLISECONDS = 600_000;
const LINK_NOTE_COUNT = 300;
const LINKS_PER_NOTE = 10;

type PhaseKind = 'check' | 'clean-up' | 'create-links' | 'open' | 'refresh' | 'scan';

interface ViewMeasurement {
  /**
  How many blocks of the view's own code ran.
  */
  readonly blockCount: number;
  readonly durationInMilliseconds: number;
  readonly error: null | string;
  readonly isBusy: boolean;
  /**
  The most processor time one block took on the main thread. Unlike the elapsed time, it leaves out the pauses of a
  machine whose processors are shared or capped, during which the code does nothing.
  */
  readonly longestBlockCpuInMilliseconds: number;
  readonly longestBlockInMilliseconds: number;
  /**
  The steps the longest block ran, outer ones included, with their times.
  */
  readonly longestBlockSteps: string;
  readonly longestTaskInMilliseconds: number;
  readonly problemCount: number;
  readonly summary: string;
  readonly totalBlockInMilliseconds: number;
}

interface ViewProbe {
  readonly addBlock: (startedAt: number, cpuInMilliseconds: number, steps: readonly string[]) => void;
  readonly blocks: readonly number[];
  readonly error: null | string;
  readonly isDone: boolean;
  readonly lastBlockAt: number;
  readonly longestBlockCpu: number;
  readonly longestBlockSteps: string;
  readonly startedAt: number;
  readonly stop: () => void;
  readonly tasks: readonly number[];
}

const report: string[] = [];

async function measureView(phaseKind: PhaseKind): Promise<ViewMeasurement> {
  let stablePolls = 0;
  const measurement = await pollInObsidian({
    input: { linkNoteCount: LINK_NOTE_COUNT, linksPerNote: LINKS_PER_NOTE, phaseKind, probeKey: PROBE_KEY },
    intervalInMilliseconds: POLL_INTERVAL_IN_MILLISECONDS,
    poll({ app, probeKey }): ViewMeasurement {
      const probe = Reflect.get(window, probeKey) as ViewProbe;
      const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
      const summary = app.workspace.getLeavesOfType('vault-caretaker-problems')[0]?.view.containerEl.querySelector('.vault-caretaker-summary')?.textContent ?? '';
      return {
        blockCount: probe.blocks.length,
        durationInMilliseconds: probe.lastBlockAt - probe.startedAt,
        error: probe.error,
        isBusy: !probe.isDone || plugin.pendingScanCount + plugin.pendingLinkChangeCount + app.metadataCache.inProgressTaskCount > 0,
        longestBlockCpuInMilliseconds: probe.longestBlockCpu,
        longestBlockInMilliseconds: Math.max(0, ...probe.blocks),
        longestBlockSteps: probe.longestBlockSteps,
        longestTaskInMilliseconds: Math.max(0, ...probe.tasks),
        problemCount: (plugin.linkEngine?.getAllProblems() ?? []).length,
        summary,
        totalBlockInMilliseconds: probe.blocks.reduce((total, block) => total + block, 0)
      };
    },
    start({ app, linkNoteCount, linksPerNote, phaseKind: kind, probeKey }): void {
      const VIEW_TYPE = 'vault-caretaker-problems';
      const SCAN_BATCH_SIZE = 200;
      const REFRESH_COUNT = 5;
      const REFRESH_PAUSE_IN_MILLISECONDS = 1500;
      // The names the view runs its work under, in this version and in earlier ones.
      const VIEW_METHODS = ['classifyBlock', 'classifyWhenNeeded', 'continueUpdate', 'draw', 'drawGroups', 'drawHeader', 'getShownGroups', 'render', 'renderBlock', 'renderChange', 'scheduleRender'];
      const LIST_METHODS = ['getMissingPaths', 'markChanged', 'reset', 'update'];
      const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
      const engine = plugin.linkEngine;
      if (!engine) {
        throw new Error('The plugin has no link engine');
      }
      (Reflect.get(window, probeKey) as undefined | ViewProbe)?.stop();
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          probe.tasks.push(entry.duration);
        }
      });
      // The poll reads the probe through the readonly interface; only this phase writes it.
      class MutableProbe implements ViewProbe {
        public readonly blocks: number[] = [];
        public error: null | string = null;
        public isDone = false;
        public lastBlockAt = performance.now();
        public longestBlockCpu = 0;
        public longestBlockSteps = '';
        public startedAt = performance.now();
        public readonly tasks: number[] = [];
        private longestBlockIndex = 0;

        public addBlock(startedAt: number, cpuInMilliseconds: number, steps: readonly string[]): void {
          this.longestBlockCpu = Math.max(this.longestBlockCpu, cpuInMilliseconds);
          this.lastBlockAt = performance.now();
          if (this.lastBlockAt - startedAt > Math.max(0, ...this.blocks.slice(this.longestBlockIndex, this.longestBlockIndex + 1))) {
            this.longestBlockIndex = this.blocks.length;
            this.longestBlockSteps = steps.join(', ');
          }
          this.blocks.push(this.lastBlockAt - startedAt);
        }

        public restartClock(): void {
          this.startedAt = performance.now();
        }

        public stop(): void {
          observer.disconnect();
        }
      }
      const probe = new MutableProbe();
      Reflect.set(window, probeKey, probe);

      const nesting = { cpuAtStart: 0, depth: 0, steps: new Array<string>() };
      function readThreadCpu(): number {
        const MICROSECONDS_IN_MILLISECOND = 1000;
        const { system, user } = window.process.threadCpuUsage();
        return (system + user) / MICROSECONDS_IN_MILLISECOND;
      }

      function wrap(view: ProblemsView): void {
        wrapMethods(view, VIEW_METHODS);
        const list: unknown = Reflect.get(view, 'problemList');
        if (typeof list === 'object' && list !== null) {
          wrapMethods(list, LIST_METHODS);
        }
      }

      function wrapMethods(target: object, names: readonly string[]): void {
        for (const name of names) {
          const original: unknown = Reflect.get(target, name);
          if (typeof original !== 'function') {
            continue;
          }
          Reflect.set(target, name, (...arguments_: unknown[]): unknown => {
            const startedAt = performance.now();
            if (nesting.depth === 0) {
              nesting.cpuAtStart = readThreadCpu();
            }
            nesting.depth++;
            try {
              return Reflect.apply(original, target, arguments_) as unknown;
            } finally {
              nesting.depth--;
              nesting.steps.push(`${name} ${(performance.now() - startedAt).toFixed(1)}`);
              if (nesting.depth === 0) {
                // The probe of the phase running now, not of the one that wrapped the view.
                (Reflect.get(window, probeKey) as ViewProbe).addBlock(startedAt, readThreadCpu() - nesting.cpuAtStart, nesting.steps);
                nesting.steps = [];
              }
            }
          });
        }
      }

      async function pause(milliseconds: number): Promise<void> {
        await new Promise((resolve) => {
          window.setTimeout(resolve, milliseconds);
        });
      }

      function closeView(): void {
        for (const leaf of app.workspace.getLeavesOfType(VIEW_TYPE)) {
          leaf.detach();
        }
      }

      async function openView(): Promise<ProblemsView> {
        const openLeaf = app.workspace.getLeavesOfType(VIEW_TYPE)[0];
        if (openLeaf) {
          await app.workspace.revealLeaf(openLeaf);
          return openLeaf.view as ProblemsView;
        }
        // Wraps the view between its construction and its opening, so the first render is timed too.
        const { viewByType } = app.viewRegistry;
        const createView = viewByType[VIEW_TYPE];
        if (!createView) {
          throw new Error('The Problems view is not registered');
        }
        viewByType[VIEW_TYPE] = (viewLeaf): View => {
          const view = createView(viewLeaf);
          wrap(view as ProblemsView);
          return view;
        };
        const leaf = app.workspace.getLeaf(true);
        try {
          await leaf.setViewState({ active: true, type: VIEW_TYPE });
          await app.workspace.revealLeaf(leaf);
        } finally {
          viewByType[VIEW_TYPE] = createView;
        }
        return leaf.view as ProblemsView;
      }

      // Two syntax problems per note, as the syntax scan would list them.
      async function publishScan(): Promise<void> {
        const position = { end: { col: 1, line: 0, offset: 1 }, start: { col: 0, line: 0, offset: 0 } };
        const paths = app.vault.getMarkdownFiles().map((file) => file.path);
        for (let start = 0; start < paths.length; start += SCAN_BATCH_SIZE) {
          for (const path of paths.slice(start, start + SCAN_BATCH_SIZE)) {
            engine?.setSyntaxIssues(path, [
              { code: 'unclosed-code-span', fix: null, message: 'Benchmark: the code span is not closed', position },
              { code: 'unclosed-comment', fix: null, message: 'Benchmark: the comment is not closed', position }
            ]);
          }
          await pause(0);
        }
      }

      // The other benchmark of this project measures the same vault.
      async function cleanUp(): Promise<void> {
        closeView();
        await plugin.settingsComponent?.editAndSave((settings) => {
          settings.ignoredPaths = [];
        });
        const folder = app.vault.getFolderByPath('speed-budget-links');
        if (folder) {
          await app.vault.delete(folder, true);
        }
      }

      async function createLinks(): Promise<void> {
        closeView();
        await plugin.settingsComponent?.editAndSave((settings) => {
          settings.ignoredPaths = ['Archive', 'Templates/**', '*.excalidraw.md', '**/draft-?.md', String.raw`/consistency-report\.md$/`, String.raw`/.+\.tldraw\.md$/`, String.raw`/^logs\/\d{4}/`, 'Inbox/old'];
        });
        await app.vault.createFolder('speed-budget-links');
        for (let index = 0; index < linkNoteCount; index++) {
          const links = Array.from({ length: linksPerNote }, (_, link) => `[[Planned topic ${String(index)}-${String(link)}]]`);
          await app.vault.create(`speed-budget-links/Links ${String(index)}.md`, `${links.join('\n')}\n`);
        }
      }

      async function run(): Promise<void> {
        switch (kind) {
          case 'check': {
            await openView();
            // The check starts from a list as long as the vault, whatever ran before.
            await publishScan();
            await plugin.runCheck({ kind: 'vault', path: '' });
            break;
          }
          case 'clean-up': {
            await cleanUp();
            break;
          }
          case 'create-links': {
            await createLinks();
            break;
          }
          case 'open': {
            closeView();
            // Obsidian puts an empty tab in the place of the last closed one in a later task.
            await pause(REFRESH_PAUSE_IN_MILLISECONDS);
            probe.restartClock();
            await openView();
            break;
          }
          case 'refresh': {
            const view = await openView();
            for (let count = 0; count < REFRESH_COUNT; count++) {
              view.refresh();
              await pause(REFRESH_PAUSE_IN_MILLISECONDS);
            }
            break;
          }
          case 'scan': {
            await openView();
            await publishScan();
            break;
          }
          default: {
            throw new Error(`Unknown phase ${String(kind)}`);
          }
        }
      }

      observer.observe({ type: 'longtask' });
      run().catch((error: unknown) => {
        probe.error = String(error);
      }).finally(() => {
        probe.isDone = true;
      });
    },
    timeoutInMilliseconds: PHASE_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: `the ${phaseKind} phase to end`,
    until(result) {
      stablePolls = result.isBusy ? 0 : stablePolls + 1;
      return result.error !== null || stablePolls >= STABLE_POLLS_REQUIRED;
    }
  });
  if (measurement.error !== null) {
    throw new Error(measurement.error);
  }
  report.push(
    `${phaseKind}: longest block of the view ${measurement.longestBlockCpuInMilliseconds.toFixed(1)} ms of processor time, elapsed ${measurement.longestBlockInMilliseconds.toFixed(1)} ms (${measurement.longestBlockSteps}), ${String(measurement.blockCount)} block(s), ${measurement.totalBlockInMilliseconds.toFixed(0)} ms in all, last after ${measurement.durationInMilliseconds.toFixed(0)} ms; longest task ${measurement.longestTaskInMilliseconds.toFixed(0)} ms; ${String(measurement.problemCount)} problem(s); view says "${measurement.summary}"`
  );
  return measurement;
}

describe('Problems view on an owner-sized vault', () => {
  afterAll(() => {
    console.warn(['Problems view measurements:', ...report].join('\n'));
  });

  it('waits for the startup scans, then for the notes with missing links', async () => {
    let stablePolls = 0;
    await pollInObsidian({
      input: { noteCount: SPEED_BUDGET_NOTE_COUNT },
      intervalInMilliseconds: POLL_INTERVAL_IN_MILLISECONDS,
      poll({ app, noteCount }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as null | Plugin;
        return app.vault.getMarkdownFiles().length >= noteCount && app.metadataCache.inProgressTaskCount === 0 && plugin?.pendingScanCount === 0;
      },
      timeoutInMilliseconds: SETUP_TIMEOUT_IN_MILLISECONDS,
      timeoutMessage: 'the startup scans to end',
      until(isSettled) {
        stablePolls = isSettled ? stablePolls + 1 : 0;
        return stablePolls >= STABLE_POLLS_REQUIRED;
      }
    });
    const { problemCount } = await measureView('create-links');
    expect(problemCount).toBeGreaterThanOrEqual(LINK_NOTE_COUNT * LINKS_PER_NOTE);
  }, SETUP_TIMEOUT_IN_MILLISECONDS + TEST_TIMEOUT_IN_MILLISECONDS);

  it.each<PhaseKind>(['scan', 'refresh', 'open', 'check'])('holds the main thread for no long block of its own: %s', async (phaseKind) => {
    const measurement = await measureView(phaseKind);
    // Every problem is shown at the end: nothing here matches an ignored path.
    expect(measurement.summary).toContain(`${String(measurement.problemCount)} problem(s)`);
    expect(measurement.longestBlockCpuInMilliseconds).toBeLessThanOrEqual(SPEED_BUDGET_PROBLEMS_VIEW_BLOCK_IN_MILLISECONDS);
  }, TEST_TIMEOUT_IN_MILLISECONDS);

  it('removes its notes', async () => {
    const { problemCount } = await measureView('clean-up');
    expect(problemCount).toBeLessThan(LINK_NOTE_COUNT * LINKS_PER_NOTE);
  }, TEST_TIMEOUT_IN_MILLISECONDS);
});
