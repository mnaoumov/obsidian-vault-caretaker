import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  CachedMetadata,
  PluginManifest,
  Reference,
  TFile
} from 'obsidian';

import { publishPluginApi } from '@mnaoumov/obsidian-lib/plugin/plugin-api';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  Component,
  Plugin
} from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  AdvancedMetadataCacheHtmlApi,
  HtmlDiagnostic,
  HtmlRange
} from './advanced-metadata-cache.ts';

import { ADVANCED_METADATA_CACHE_PLUGIN_ID } from './advanced-metadata-cache.ts';
import { AutoRepairComponent } from './auto-repair-component.ts';
import { FrontmatterSchemaComponent } from './frontmatter-schema-component.ts';
import { HtmlCheckComponent } from './html-check-component.ts';
import { LinkEngineComponent } from './link-engine-component.ts';
import { LinkEngine } from './link-engine.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';
import { SyntaxCheckComponent } from './syntax-check-component.ts';
import { SyntaxResultCache } from './syntax-result-cache.ts';

const NOTE_COUNT = 50;
const SCHEMA_PATH = 'note.schema.json';
const BROKEN_NOTE = 'An `unclosed code span\n';

type Answer = HtmlDiagnostic[] | null;

interface Fixture {
  readonly app: AppOriginal;
  readonly engine: LinkEngine;
  readonly files: readonly TFile[];
  readonly html: HtmlCheckComponent;
  readonly isRepairEnabled: ReturnType<typeof vi.fn<() => boolean>>;
  readonly links: LinkEngineComponent;
  /**
  Ends Obsidian's indexing.
  */
  readonly openGate: () => void;
  readonly query: ReturnType<typeof vi.fn<(path: string) => Promise<Answer>>>;
}

/**
 Stands in for the provider plugin, which only keys the published record.
 */
class ProviderPlugin extends Plugin {}

const components: Component[] = [];
const gateOpeners: (() => void)[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const component of components.splice(0)) {
    component.unload();
  }
  // A scan left waiting would keep the test's asynchronous work pending.
  for (const openGate of gateOpeners.splice(0)) {
    openGate();
  }
});

/**
Every check that follows metadata changes, loaded while Obsidian still indexes the vault. The first note has a kept
syntax result with no issue, of the text it had before.
*/
async function fixture(answer: (path: string) => Promise<Answer>): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  const files: TFile[] = [];
  for (let index = 0; index < NOTE_COUNT; index++) {
    files.push(await app.vault.create(`Note ${String(index)}.md`, 'Text\n'));
  }
  await app.vault.create(SCHEMA_PATH, '{"required":["title"]}');
  vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({ links: [{ link: 'Missing', original: '[[Missing]]', position: { end: { col: 11, line: 0, offset: 11 }, start: { col: 0, line: 0, offset: 0 } } }] } satisfies CachedMetadata);
  app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
    callback();
  });
  const engine = new LinkEngine({ app, notify: noop });
  let openGate = noop;
  const gate = new Promise<void>((resolve) => {
    openGate = resolve;
  });
  gateOpeners.push(openGate);
  const scheduler = new StartupScanScheduler({ app, waitForMetadataCache: (): Promise<void> => gate, yieldToEventLoop: (): Promise<void> => noopAsync() });
  const resultCache = await SyntaxResultCache.load({ close: noop, commit: noopAsync, entries: (): Promise<[string, unknown][]> => Promise.resolve([]) }, '1');
  resultCache.set(ensureNonNullable(files[0]), []);
  const query = vi.fn(answer);
  const isRepairEnabled = vi.fn(() => true);

  const provider = new Component();
  load(provider);
  publishPluginApi<AdvancedMetadataCacheHtmlApi>({
    api: { getHtmlDiagnosticsSafe: query, getHtmlRangesSafe: (): Promise<HtmlRange[]> => Promise.resolve([]) },
    apiVersion: '1.15.0',
    component: provider,
    plugin: new ProviderPlugin(app, castTo<PluginManifest>({ id: ADVANCED_METADATA_CACHE_PLUGIN_ID }))
  });
  const setSchemaViolations = vi.spyOn(engine, 'setSchemaViolations');
  const links = new LinkEngineComponent({ app, engine, scheduler });
  load(links);
  load(new SyntaxCheckComponent({ app, engine, openResultCache: (): Promise<SyntaxResultCache> => Promise.resolve(resultCache), scheduler }));
  load(new FrontmatterSchemaComponent({ app, engine, getSchemaLines: (): readonly string[] => [SCHEMA_PATH], isEnabled: (): boolean => true, scheduler }));
  const html = new HtmlCheckComponent({ app, engine, onStatusChanged: noop, scheduler });
  load(html);
  load(new AutoRepairComponent({ app, engine, isEnabled: isRepairEnabled, notify: noop, resourceLockComponent: castTo({}) }));
  // The schemas load at once and list what is wrong with the schema file; only the scans wait for the indexing.
  await vi.waitFor(() => {
    expect(setSchemaViolations).toHaveBeenCalledExactlyOnceWith(SCHEMA_PATH, []);
  });
  setSchemaViolations.mockRestore();
  return { app, engine, files, html, isRepairEnabled, links, openGate, query };
}

function indexEveryNote(app: AppOriginal, files: readonly TFile[]): void {
  for (const file of files) {
    app.metadataCache.trigger('changed', file, BROKEN_NOTE, {});
    app.metadataCache.trigger('resolve', file);
  }
  app.metadataCache.trigger('resolved');
}

function load(component: Component): void {
  components.push(component);
  component.load();
}

async function nextTask(): Promise<void> {
  await new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

describe('A burst of metadata changes', () => {
  it('starts no check and no timer before the metadata cache is ready, and the scans then judge every note', async () => {
    const { app, engine, files, isRepairEnabled, links, openGate, query } = await fixture(() => Promise.resolve([]));
    // Changed since its result was kept, before the scan starts.
    await app.vault.modify(ensureNonNullable(files[0]), BROKEN_NOTE);
    const cachedRead = vi.spyOn(app.vault, 'cachedRead');
    const setSchemaViolations = vi.spyOn(engine, 'setSchemaViolations');
    const setSyntaxIssues = vi.spyOn(engine, 'setSyntaxIssues');
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    indexEveryNote(app, files);
    expect(setTimeoutSpy).not.toHaveBeenCalled();
    setTimeoutSpy.mockRestore();
    await nextTask();
    expect(links.pendingChangeCount).toBe(0);
    for (const work of [cachedRead, isRepairEnabled, query, setSchemaViolations, setSyntaxIssues]) {
      expect(work).not.toHaveBeenCalled();
    }

    openGate();
    await vi.waitFor(() => {
      expect(query).toHaveBeenCalledTimes(NOTE_COUNT);
    });
    expect(engine.getProblems(ensureNonNullable(files[0]).path).map((problem) => problem.row.kind)).toEqual(['link', 'syntax', 'schema']);
    expect(engine.getProblems(ensureNonNullable(files[1]).path).map((problem) => problem.row.kind)).toEqual(['link', 'schema']);
    // Once the scans started, a change is followed again.
    app.metadataCache.trigger('changed', ensureNonNullable(files[1]), BROKEN_NOTE, {});
    expect(engine.getProblems(ensureNonNullable(files[1]).path).map((problem) => problem.row.kind)).toEqual(['link', 'syntax', 'schema']);
  });

  it('asks about HTML again, in one pass per attempt, for the notes the provider had no answer for at the scan', async () => {
    let lateAnswer: Answer = null;
    const { app, files, html, openGate, query } = await fixture((path) => Promise.resolve(path === 'Note 0.md' || path === 'Note 1.md' ? lateAnswer : []));
    // The second note was not changed, so nothing says its answer is on the way.
    indexEveryNote(app, files.filter((file) => file.path !== 'Note 1.md'));
    vi.useFakeTimers();
    openGate();
    await vi.advanceTimersByTimeAsync(0);
    expect(query).toHaveBeenCalledTimes(NOTE_COUNT);
    expect(html.statusMessage).toContain('HTML is not checked in 2 note(s)');
    await vi.advanceTimersByTimeAsync(250);
    expect(query).toHaveBeenCalledTimes(NOTE_COUNT + 1);
    expect(html.statusMessage).toContain('HTML is not checked in 2 note(s)');
    lateAnswer = [];
    await vi.advanceTimersByTimeAsync(500);
    expect(query).toHaveBeenCalledTimes(NOTE_COUNT + 2);
    expect(html.statusMessage).toContain('HTML is not checked in 1 note(s)');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(query).toHaveBeenCalledTimes(NOTE_COUNT + 2);
  });

  it.each([
    { delay: 0, extraQueryCount: 0, when: 'mid-wait' },
    { delay: 250, extraQueryCount: 1, when: 'mid-query' }
  ])('stops asking about HTML again when unloaded $when', async ({ delay, extraQueryCount }) => {
    let release: ((answer: Answer) => void) | undefined;
    let hasScanned = false;
    const { app, files, html, openGate, query } = await fixture((path) => {
      if (path !== 'Note 0.md') {
        return Promise.resolve([]);
      }
      if (!hasScanned) {
        hasScanned = true;
        return Promise.resolve(null);
      }
      return new Promise((resolve) => {
        release = resolve;
      });
    });
    indexEveryNote(app, files);
    vi.useFakeTimers();
    openGate();
    await vi.advanceTimersByTimeAsync(delay);
    html.unload();
    release?.([]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(query).toHaveBeenCalledTimes(NOTE_COUNT + extraQueryCount);
    expect(html.statusMessage).toContain('HTML is not checked in 1 note(s)');
  });
});
