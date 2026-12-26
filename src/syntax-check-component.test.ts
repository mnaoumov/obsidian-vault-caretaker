import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  CachedMetadata,
  Reference,
  TFile
} from 'obsidian';

import { FILE_SYSTEM_TIMEOUT_MESSAGE } from '@mnaoumov/obsidian-lib/file-system-timeout';
import { ResourceLockComponent } from '@mnaoumov/obsidian-lib/resource-lock';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { PathRepairScope } from './problem-fixes.ts';
import type { SyntaxResultStoreCommitParams } from './syntax-result-cache.ts';

import { AutoRepairComponent } from './auto-repair-component.ts';
import { LinkEngine } from './link-engine.ts';
import { ProblemFixes } from './problem-fixes.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';
import {
  SyntaxCheckComponent,
  TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS
} from './syntax-check-component.ts';
import { findSyntaxIssues } from './syntax-checks.ts';
import { SyntaxResultCache } from './syntax-result-cache.ts';

interface BusyScanFixture {
  readonly busyPaths: Set<string>;
  readonly component: SyntaxCheckComponent;
  readonly engine: LinkEngine;
  readonly file: TFile;
  readonly original: ReturnType<App['asOriginalType__']>;
  readonly second: TFile;
}

interface FixesFixture {
  readonly app: App;
  readonly fixes: ProblemFixes;
  readonly notify: ReturnType<typeof vi.fn>;
  readonly problem: LinkProblem;
}

interface Fixture {
  readonly app: App;
  readonly engine: LinkEngine;
  readonly file: TFile;
}

interface ScanInternals {
  readonly scan: (generation: number) => Promise<void>;
  readonly scanGeneration: number;
}

const SWALLOWED = '---\ntitle: "Unclosed\ntags: [a]\n---\n';

async function fixture(): Promise<Fixture> {
  const mock = App.createConfigured__();
  const app = mock.asOriginalType__();
  const file = await app.vault.create('Note.md', SWALLOWED);
  vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({} satisfies CachedMetadata);
  app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  const engine = new LinkEngine({ app, notify: vi.fn() });
  engine.initialize();
  return { app: mock, engine, file };
}

describe('LinkEngine syntax problems', () => {
  it('publishes syntax problems as rows of the syntax kind, once per distinct result', async () => {
    const { engine, file } = await fixture();
    const changed = vi.fn();
    engine.onChanged(changed);
    engine.setSyntaxIssues(file.path, findSyntaxIssues(SWALLOWED));
    engine.setSyntaxIssues(file.path, findSyntaxIssues(SWALLOWED));
    expect(changed).toHaveBeenCalledTimes(1);
    const [problem] = engine.getProblems(file.path);
    expect(problem?.row.kind).toBe('syntax');
    expect(problem?.row.position?.start.line).toBe(1);
    expect(engine.getAllProblems()).toHaveLength(1);
    engine.setSyntaxIssues(file.path, []);
    expect(engine.getProblems(file.path)).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('ignores a path with no file, and follows a rename and a delete', async () => {
    const { app, engine, file } = await fixture();
    engine.setSyntaxIssues('Missing.md', findSyntaxIssues(SWALLOWED));
    expect(engine.getAllProblems()).toEqual([]);
    engine.setSyntaxIssues(file.path, findSyntaxIssues(SWALLOWED));
    const original = app.asOriginalType__();
    await original.vault.rename(file, 'Moved.md');
    engine.update({ kind: 'rename', oldPath: 'Note.md', path: 'Moved.md' });
    expect(engine.getProblems('Note.md')).toEqual([]);
    expect(engine.getProblems('Moved.md')[0]?.row.sourcePath).toBe('Moved.md');
    const moved = ensureNonNullable(original.vault.getFileByPath('Moved.md'));
    await original.fileManager.trashFile(moved);
    engine.update({ kind: 'delete', path: 'Moved.md' });
    expect(engine.getAllProblems()).toEqual([]);
  });
});

describe('SyntaxCheckComponent', () => {
  it('scans every note at layout ready, then checks the text of each metadata change', async () => {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    let ready: (() => void) | undefined;
    vi.spyOn(original.workspace, 'onLayoutReady').mockImplementation((callback) => {
      ready = callback;
    });
    const component = new SyntaxCheckComponent({ app: original, engine });
    component.load();
    ensureNonNullable(ready)();
    await vi.waitFor(() => {
      expect(engine.getProblems(file.path)).toHaveLength(1);
    });
    original.metadataCache.trigger('changed', file, '---\ntitle: "Closed"\n---\n', {});
    expect(engine.getProblems(file.path)).toEqual([]);
    component.unload();
  });

  it('judges only the changed note on a metadata change, reading no note and leaving the others alone', async () => {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    const other = await original.vault.create('Other.md', 'a `b\n');
    let ready: (() => void) | undefined;
    vi.spyOn(original.workspace, 'onLayoutReady').mockImplementation((callback) => {
      ready = callback;
    });
    const component = new SyntaxCheckComponent({ app: original, engine });
    component.load();
    ensureNonNullable(ready)();
    await vi.waitFor(() => {
      expect(engine.getProblems(other.path)).toHaveLength(1);
    });
    const read = vi.spyOn(original.vault, 'cachedRead');
    const setSyntaxIssues = vi.spyOn(engine, 'setSyntaxIssues');
    original.metadataCache.trigger('changed', file, '---\ntitle: "Closed"\n---\n', {});
    expect(setSyntaxIssues.mock.calls.map(([path]) => path)).toEqual([file.path]);
    expect(read).not.toHaveBeenCalled();
    expect(engine.getProblems(other.path)).toHaveLength(1);
    component.unload();
  });

  it('reads only the notes changed since the kept results, prunes deleted ones, and keeps the new results', async () => {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    const clean = await original.vault.create('Clean.md', 'clean');
    const records = new Map<string, unknown>();
    const store = {
      close: vi.fn(),
      commit: ({ entries, removedKeys = [] }: SyntaxResultStoreCommitParams): Promise<void> => {
        for (const [key, value] of entries) {
          records.set(key, value);
        }
        for (const key of removedKeys) {
          records.delete(key);
        }
        return noopAsync();
      },
      entries: (): Promise<[string, unknown][]> => Promise.resolve([...records])
    };
    async function runScan(): Promise<string[]> {
      const reads: string[] = [];
      const read = vi.spyOn(original.vault, 'cachedRead').mockImplementation((note) => {
        reads.push(note.path);
        return Promise.resolve(note.path === file.path ? SWALLOWED : 'clean');
      });
      let ready: (() => void) | undefined;
      const layout = vi.spyOn(original.workspace, 'onLayoutReady').mockImplementation((callback) => {
        ready = callback;
      });
      const scheduler = new StartupScanScheduler({ app: original, waitForMetadataCache: (): Promise<void> => noopAsync() });
      vi.spyOn(scheduler, 'schedule');
      const component = new SyntaxCheckComponent({ app: original, engine, openResultCache: (): Promise<null | SyntaxResultCache> => SyntaxResultCache.load(store, '1.0.0'), scheduler });
      component.load();
      ensureNonNullable(ready)();
      await vi.waitFor(() => {
        expect(vi.mocked(scheduler.schedule)).toHaveBeenCalledOnce();
      });
      expect(await ensureNonNullable(vi.mocked(scheduler.schedule).mock.results[0]).value).toBe(true);
      // The prune and the last flush run after the walk.
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0);
      });
      expect(engine.getProblems(file.path)).toHaveLength(1);
      expect(records.has(clean.path)).toBe(true);
      expect(records.has('Deleted.md')).toBe(false);
      component.unload();
      read.mockRestore();
      layout.mockRestore();
      return reads.sort();
    }
    expect(await runScan()).toEqual([clean.path, file.path]);
    records.set('Deleted.md', records.get(clean.path));
    engine.setSyntaxIssues(file.path, []);
    // Nothing changed, so the second start reads nothing and still lists the kept problem.
    expect(await runScan()).toEqual([]);
    await original.vault.modify(clean, 'still clean');
    expect(await runScan()).toEqual([clean.path]);
    // Each unload flushes and closes the store after the scan.
    await vi.waitFor(() => {
      expect(store.close).toHaveBeenCalledTimes(3);
    });
  });

  it('checks on demand from the kept results, reading and keeping only changed notes, until they are forgotten', async () => {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    const clean = await original.vault.create('Clean.md', 'clean');
    const records = new Map<string, unknown>();
    const commits: SyntaxResultStoreCommitParams[] = [];
    const store = {
      close: vi.fn(),
      commit: (params: SyntaxResultStoreCommitParams): Promise<void> => {
        commits.push(params);
        for (const [key, value] of params.entries) {
          records.set(key, value);
        }
        for (const key of params.removedKeys ?? []) {
          records.delete(key);
        }
        return noopAsync();
      },
      entries: (): Promise<[string, unknown][]> => Promise.resolve([...records])
    };
    vi.spyOn(original.workspace, 'onLayoutReady').mockImplementation(noop);
    const reads: string[] = [];
    vi.spyOn(original.vault, 'cachedRead').mockImplementation((note) => {
      reads.push(note.path);
      return Promise.resolve(note.path === file.path ? SWALLOWED : 'clean');
    });
    const component = new SyntaxCheckComponent({ app: original, engine, openResultCache: (): Promise<null | SyntaxResultCache> => SyntaxResultCache.load(store, '1.0.0') });
    component.load();
    async function runChecks(): Promise<string[]> {
      reads.length = 0;
      await component.check(file);
      await component.check(clean);
      await component.flushResults();
      return [...reads];
    }
    expect(await runChecks()).toEqual([file.path, clean.path]);
    expect(commits).toHaveLength(1);
    expect(records.size).toBe(2);
    engine.setSyntaxIssues(file.path, []);
    // Nothing changed, so the check reads nothing, writes nothing, and still lists the kept problem.
    expect(await runChecks()).toEqual([]);
    expect(commits).toHaveLength(1);
    expect(engine.getProblems(file.path)).toHaveLength(1);
    await original.vault.modify(clean, 'still clean');
    expect(await runChecks()).toEqual([clean.path]);
    await component.forgetResults();
    expect(records.size).toBe(0);
    expect(await runChecks()).toEqual([file.path, clean.path]);
    component.unload();
    await vi.waitFor(() => {
      expect(store.close).toHaveBeenCalledOnce();
    });
  });

  it('checks without kept results when none can be kept, and writes nothing before the first check', async () => {
    const { app, engine, file } = await fixture();
    const component = new SyntaxCheckComponent({ app: app.asOriginalType__(), engine });
    await component.flushResults();
    // A component that never loaded judges nothing.
    await component.check(file);
    expect(engine.getProblems(file.path)).toEqual([]);
    component.load();
    await component.forgetResults();
    await component.check(file);
    expect(engine.getProblems(file.path)).toHaveLength(1);
    component.unload();
  });

  it('drops a check whose read finishes after the plugin unloaded', async () => {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    let finishRead: (() => void) | undefined;
    vi.spyOn(original.vault, 'cachedRead').mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        finishRead = resolve;
      });
      return SWALLOWED;
    });
    const component = new SyntaxCheckComponent({ app: original, engine });
    component.load();
    const check = component.check(file);
    await vi.waitFor(() => {
      expect(finishRead).toBeDefined();
    });
    component.unload();
    ensureNonNullable(finishRead)();
    await check;
    expect(engine.getProblems(file.path)).toEqual([]);
  });

  it('reads every note when the kept results cannot be opened', async () => {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    let ready: (() => void) | undefined;
    vi.spyOn(original.workspace, 'onLayoutReady').mockImplementation((callback) => {
      ready = callback;
    });
    const component = new SyntaxCheckComponent({ app: original, engine, openResultCache: (): Promise<null | SyntaxResultCache> => Promise.reject(new Error('No IndexedDB')) });
    component.load();
    ensureNonNullable(ready)();
    await vi.waitFor(() => {
      expect(engine.getProblems(file.path)).toHaveLength(1);
    });
    expect(warn).toHaveBeenCalledOnce();
    component.unload();
  });

  it('drops a check that finishes after the plugin unloaded', async () => {
    const { app, engine, file } = await fixture();
    const component = new SyntaxCheckComponent({ app: app.asOriginalType__(), engine });
    component.load();
    const check = component.check(file);
    component.unload();
    await check;
    expect(engine.getProblems(file.path)).toEqual([]);
  });

  it('keeps a change published during the scan over the stale read, and stops when unloaded', async () => {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    const second = await original.vault.create('Second.md', SWALLOWED);
    const third = await original.vault.create('Third.md', SWALLOWED);
    let ready: (() => void) | undefined;
    vi.spyOn(original.workspace, 'onLayoutReady').mockImplementation((callback) => {
      ready = callback;
    });
    const reads: (() => void)[] = [];
    vi.spyOn(original.vault, 'cachedRead').mockImplementation(async () => {
      await new Promise<void>((resolve) => {
        reads.push(resolve);
      });
      return SWALLOWED;
    });
    const component = new SyntaxCheckComponent({ app: original, engine });
    component.load();
    ensureNonNullable(ready)();
    await vi.waitFor(() => {
      expect(reads).toHaveLength(1);
    });
    // The first note changes while its read is in flight; the second changes before its turn.
    original.metadataCache.trigger('changed', file, 'clean', {});
    original.metadataCache.trigger('changed', second, 'clean', {});
    ensureNonNullable(reads[0])();
    await vi.waitFor(() => {
      expect(reads).toHaveLength(2);
    });
    component.unload();
    ensureNonNullable(reads[1])();
    await new Promise((resolve) => {
      window.setTimeout(resolve, 0);
    });
    expect(engine.getProblems(third.path)).toEqual([]);
    expect(engine.getProblems(file.path)).toEqual([]);
    expect(engine.getProblems(second.path)).toEqual([]);
    expect(reads).toHaveLength(2);
  });
});

describe('SyntaxCheckComponent in a vault too busy to read', () => {
  // Every retry of one read fits in this, and it is well under the delay before the note is scanned again.
  const RETRIES_IN_MILLISECONDS = TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS / 2;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(noop);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function busyScanFixture(): Promise<BusyScanFixture> {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    const second = await original.vault.create('Second.md', SWALLOWED);
    const busyPaths = new Set([file.path]);
    vi.spyOn(original.workspace, 'onLayoutReady').mockImplementation((callback) => {
      callback();
    });
    vi.spyOn(original.vault, 'cachedRead').mockImplementation((note) => busyPaths.has(note.path) ? Promise.reject(new Error(FILE_SYSTEM_TIMEOUT_MESSAGE)) : Promise.resolve(SWALLOWED));
    const scheduler = new StartupScanScheduler({ app: original, waitForMetadataCache: noopAsync, yieldToEventLoop: noopAsync });
    const component = new SyntaxCheckComponent({ app: original, engine, scheduler });
    component.load();
    await vi.advanceTimersByTimeAsync(RETRIES_IN_MILLISECONDS);
    return { busyPaths, component, engine, file, original, second };
  }

  it('scans the other notes, and the one it could not read a minute later', async () => {
    const { busyPaths, component, engine, file, second } = await busyScanFixture();
    expect(engine.getProblems(second.path)).toHaveLength(1);
    expect(engine.getProblems(file.path)).toEqual([]);
    busyPaths.clear();
    await vi.advanceTimersByTimeAsync(TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS);
    expect(engine.getProblems(file.path)).toHaveLength(1);
    component.unload();
  });

  it('skips a note deleted meanwhile', async () => {
    const { busyPaths, component, engine, file, original } = await busyScanFixture();
    busyPaths.clear();
    await original.vault.delete(file);
    await vi.advanceTimersByTimeAsync(TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS);
    expect(engine.getProblems(file.path)).toEqual([]);
    component.unload();
  });

  it('forgets the note when a new scan starts, which reads it anyway', async () => {
    const { component, engine, file, original } = await busyScanFixture();
    const read = vi.mocked(original.vault.cachedRead);
    read.mockResolvedValue(SWALLOWED);
    component.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(engine.getProblems(file.path)).toHaveLength(1);
    read.mockClear();
    await vi.advanceTimersByTimeAsync(TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS);
    expect(read).not.toHaveBeenCalled();
    component.unload();
  });

  it('reads nothing more once unloaded, while waiting or while retrying', async () => {
    const { component, original } = await busyScanFixture();
    component.refresh();
    await vi.advanceTimersByTimeAsync(0);
    component.unload();
    await vi.advanceTimersByTimeAsync(RETRIES_IN_MILLISECONDS);
    const read = vi.mocked(original.vault.cachedRead);
    read.mockClear();
    await vi.advanceTimersByTimeAsync(TIMED_OUT_NOTES_DELAY_IN_MILLISECONDS);
    expect(read).not.toHaveBeenCalled();
  });

  it('ends the scan on any other failure', async () => {
    const { component, engine, original } = await busyScanFixture();
    vi.mocked(original.vault.cachedRead).mockRejectedValue(new Error('No permission'));
    const setSyntaxIssues = vi.spyOn(engine, 'setSyntaxIssues');
    const { scanGeneration } = castTo<ScanInternals>(component);
    await expect(castTo<ScanInternals>(component).scan(scanGeneration)).rejects.toThrow('No permission');
    expect(setSyntaxIssues).not.toHaveBeenCalled();
    component.unload();
  });
});

describe('ProblemFixes syntax fix', () => {
  async function fixesFixture(): Promise<FixesFixture> {
    const { app, engine, file } = await fixture();
    const original = app.asOriginalType__();
    engine.setSyntaxIssues(file.path, findSyntaxIssues(SWALLOWED));
    const notify = vi.fn();
    const repairs = new AutoRepairComponent({ app: original, engine, isEnabled: (): boolean => false, notify, resourceLockComponent: new ResourceLockComponent(original, 'vault-caretaker') });
    const fixes = new ProblemFixes({ addAcceptedWord: vi.fn(), addExternalUrlIgnorePattern: vi.fn(), app: original, getNameSuggestions: (): readonly string[] => [], getPathRepairScope: noPathRules, getProblems: (): readonly LinkProblem[] => engine.getAllProblems(), normalizeUnicodeName: vi.fn(), notify, repairs });
    return { app, fixes, notify, problem: ensureNonNullable(engine.getProblems(file.path)[0]) };
  }

  it('closes the quote with undo, and offers only that fix', async () => {
    const { app, fixes, notify, problem } = await fixesFixture();
    const original = app.asOriginalType__();
    const actions = await fixes.getFixes(problem);
    expect(actions.map((action) => action.label)).toEqual(['Close the quote at the end of line 2']);
    await ensureNonNullable(actions[0]).run();
    const file = ensureNonNullable(original.vault.getFileByPath('Note.md'));
    expect(await original.vault.read(file)).toBe('---\ntitle: "Unclosed"\ntags: [a]\n---\n');
    const undo = ensureNonNullable(notify.mock.calls[0])[1] as () => Promise<void>;
    await undo();
    expect(await original.vault.read(file)).toBe(SWALLOWED);
  });

  it('refuses a fix whose note changed since the problem was found', async () => {
    const { app, fixes, problem } = await fixesFixture();
    const original = app.asOriginalType__();
    const actions = await fixes.getFixes(problem);
    await original.vault.modify(ensureNonNullable(original.vault.getFileByPath('Note.md')), '---\ntitle: "Fixed by hand"\n---\n');
    await expect(ensureNonNullable(actions[0]).run()).rejects.toThrow('The note changed');
  });

  it('refuses a fix whose note was deleted', async () => {
    const { app, fixes, problem } = await fixesFixture();
    const original = app.asOriginalType__();
    const actions = await fixes.getFixes(problem);
    await original.fileManager.trashFile(ensureNonNullable(original.vault.getFileByPath('Note.md')));
    await expect(ensureNonNullable(actions[0]).run()).rejects.toThrow('The note changed');
  });

  it('offers nothing for a problem without a fix', async () => {
    const { engine, file } = await fixture();
    engine.setSyntaxIssues(file.path, findSyntaxIssues('a `b\n'));
    const original = engine.getProblems(file.path)[0];
    const fixes = new ProblemFixes({ addAcceptedWord: vi.fn(), addExternalUrlIgnorePattern: vi.fn(), app: castTo(null), getNameSuggestions: (): readonly string[] => [], getPathRepairScope: noPathRules, getProblems: (): readonly LinkProblem[] => [], normalizeUnicodeName: vi.fn(), notify: vi.fn(), repairs: castTo(null) });
    expect(await fixes.getFixes(ensureNonNullable(original))).toEqual([]);
  });
});

function noPathRules(): PathRepairScope {
  return { forbiddenCharacterReplacement: '-', maxVaultRootPathLength: 0, platforms: [], shouldNormalizeUnicodeNames: false };
}
