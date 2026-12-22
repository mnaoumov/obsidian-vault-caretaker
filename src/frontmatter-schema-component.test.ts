import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  CachedMetadata,
  Reference
} from 'obsidian';

import { FILE_SYSTEM_TIMEOUT_MESSAGE } from '@mnaoumov/obsidian-lib/file-system-timeout';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  FrontmatterSchemaComponent,
  TIMED_OUT_SCHEMA_RELOAD_DELAY_IN_MILLISECONDS
} from './frontmatter-schema-component.ts';
import { LinkEngine } from './link-engine.ts';
import { describeLocation } from './problem-filter.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';

const SCHEMA_PATH = 'Meta/note.schema.yaml';
const TITLE_SCHEMA = 'type: object\nrequired: [title]\nproperties:\n  title:\n    type: string\n';

interface Fixture {
  readonly app: AppOriginal;
  readonly component: FrontmatterSchemaComponent;
  readonly engine: LinkEngine;
  readonly frontmatterByPath: Map<string, Record<string, unknown>>;
  readonly settings: FixtureSettings;
}

/* eslint-disable typescript-dev-toolkit/readonly-interface-members -- A test changes the settings the component reads. */
interface FixtureSettings {
  continuous: boolean;
  enabled: boolean;
  lines: string[];
}
/* eslint-enable typescript-dev-toolkit/readonly-interface-members -- Only the settings above are mutable. */

async function fixture(lines: string[] = [SCHEMA_PATH]): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  await app.vault.createFolder('Meta');
  await app.vault.create(SCHEMA_PATH, TITLE_SCHEMA);
  await app.vault.create('Titled.md', '');
  await app.vault.create('Untitled.md', '');
  const frontmatterByPath = new Map<string, Record<string, unknown>>([['Titled.md', { title: 'Titled' }]]);
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => {
    const frontmatter = frontmatterByPath.get(file.path);
    return frontmatter ? { frontmatter } satisfies CachedMetadata : {};
  });
  app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
    callback();
  });
  const settings: FixtureSettings = { continuous: true, enabled: true, lines };
  const engine = new LinkEngine({ app, isContinuous: (): boolean => settings.continuous, notify: vi.fn() });
  engine.initialize();
  const scheduler = new StartupScanScheduler({ app, waitForMetadataCache: (): Promise<void> => noopAsync(), yieldToEventLoop: (): Promise<void> => noopAsync() });
  const component = new FrontmatterSchemaComponent({ app, engine, getSchemaLines: (): readonly string[] => settings.lines, isEnabled: (): boolean => settings.enabled, scheduler });
  component.load();
  // A check waits for the schemas the layout-ready scan is loading.
  await component.check('Titled.md');
  await vi.waitFor(() => {
    expect(scheduler.pendingTaskCount).toBe(0);
  });
  await settle();
  return { app, component, engine, frontmatterByPath, settings };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 10; index++) {
    await noopAsync();
  }
}

describe('FrontmatterSchemaComponent', () => {
  it('reports a note with no title at layout ready, and passes one with a title', async () => {
    const { engine } = await fixture();
    expect(engine.getProblems('Titled.md')).toEqual([]);
    const [problem] = engine.getProblems('Untitled.md');
    expect(problem?.row.kind).toBe('schema');
    expect(problem?.row.key).toBe('title');
    expect(problem?.row.position).toBeNull();
    expect(problem?.schemaViolation?.schemaPath).toBe(SCHEMA_PATH);
  });

  it('judges a note again on its metadata change', async () => {
    const { app, engine, frontmatterByPath } = await fixture();
    frontmatterByPath.set('Untitled.md', { title: 5 });
    app.metadataCache.trigger('changed', ensureNonNullable(app.vault.getFileByPath('Untitled.md')), '', {});
    await vi.waitFor(() => {
      expect(engine.getProblems('Untitled.md').map((problem) => problem.schemaViolation?.keyword)).toEqual(['type']);
    });
    frontmatterByPath.set('Untitled.md', { title: 'Now titled' });
    app.metadataCache.trigger('changed', ensureNonNullable(app.vault.getFileByPath('Untitled.md')), '', {});
    await vi.waitFor(() => {
      expect(engine.getProblems('Untitled.md')).toEqual([]);
    });
  });

  it('holds only the notes a pattern covers to its schema', async () => {
    const { engine } = await fixture(['Other/**: Meta/note.schema.yaml']);
    expect(engine.getAllProblems()).toEqual([]);
  });

  it('lists a schema that cannot be used on its file, and checks no note against it', async () => {
    const { engine } = await fixture(['Meta/missing.schema.yaml']);
    const problems = engine.getAllProblems();
    expect(problems).toHaveLength(1);
    expect(problems[0]?.row.sourcePath).toBe('Meta/missing.schema.yaml');
    expect(problems[0]?.message).toContain('does not exist');
  });

  it('loads the schemas again when a schema file changes', async () => {
    const { app, engine } = await fixture();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const schemaFile = ensureNonNullable(app.vault.getFileByPath(SCHEMA_PATH));
      await app.vault.modify(schemaFile, 'type: object\n');
      await vi.runAllTimersAsync();
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => {
      expect(engine.getAllProblems()).toEqual([]);
    });
  });

  it('loads the schemas again when a schema file is renamed away', async () => {
    const { app, engine } = await fixture();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await app.vault.rename(ensureNonNullable(app.vault.getFileByPath(SCHEMA_PATH)), 'Meta/renamed.yaml');
      await vi.runAllTimersAsync();
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(() => {
      expect(engine.getProblems(SCHEMA_PATH)[0]?.message).toContain('does not exist');
    });
    expect(engine.getProblems('Untitled.md')).toEqual([]);
  });

  it('judges nothing while the check is off, and drops what it listed', async () => {
    const { component, engine, settings } = await fixture();
    settings.enabled = false;
    component.refresh();
    expect(engine.getAllProblems()).toEqual([]);
  });

  it('on demand, judges only a note it is asked to check', async () => {
    const { component, engine, settings } = await fixture([]);
    settings.continuous = false;
    settings.lines = [SCHEMA_PATH];
    component.refresh();
    await settle();
    expect(engine.getAllProblems()).toEqual([]);
    await component.check('Untitled.md');
    expect(engine.getProblems('Untitled.md')).toHaveLength(1);
  });

  it('names the property, or the properties for a schema failure, as the location', async () => {
    const { engine } = await fixture([SCHEMA_PATH, 'Meta/missing.yaml']);
    expect(describeLocation(ensureNonNullable(engine.getProblems('Untitled.md')[0]).row)).toBe('Property title');
    expect(describeLocation(ensureNonNullable(engine.getProblems('Meta/missing.yaml')[0]).row)).toBe('Properties');
  });

  it('on demand, judges again the paths that listed a problem when the schemas load again', async () => {
    const { app, component, engine, settings } = await fixture([SCHEMA_PATH, 'Meta/missing.yaml']);
    settings.continuous = false;
    await app.vault.create('Gone.md', '');
    engine.setSchemaViolations('Gone.md', [{ key: null, keyword: 'required', message: 'x', schemaPath: SCHEMA_PATH }]);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Gone.md')));
    component.refresh();
    component.refresh();
    await settle();
    await vi.waitFor(() => {
      expect(engine.getAllProblems().map((problem) => problem.row.sourcePath).sort()).toEqual(['Meta/missing.yaml', 'Untitled.md']);
    });
  });

  it('lists a schema that does not parse, and one whose absolute reference cannot be followed', async () => {
    const { app, component, engine, settings } = await fixture();
    await app.vault.create('Meta/broken.yaml', 'a: [');
    await app.vault.create('Meta/remote.json', '{"properties": {"title": {"$ref": "https://example.com/title.json"}}}');
    settings.lines = ['Meta/broken.yaml', 'Meta/remote.json'];
    component.refresh();
    await vi.waitFor(() => {
      expect(engine.getProblems('Meta/remote.json')[0]?.message).toContain('Unresolved $ref');
    });
    expect(engine.getProblems('Meta/broken.yaml')[0]?.message).toContain('does not parse as JSON or YAML');
  });

  it('reads each referenced file once, through a cycle and across schemas that share it', async () => {
    const { app, component, engine, settings } = await fixture();
    await app.vault.create('Meta/a.yaml', 'properties:\n  title:\n    $ref: shared.yaml\n');
    await app.vault.create('Meta/b.yaml', 'properties:\n  title:\n    $ref: shared.yaml\n');
    await app.vault.create('Meta/shared.yaml', 'type: string\n$defs:\n  back:\n    $ref: a.yaml\n');
    const read = vi.spyOn(app.vault, 'cachedRead');
    settings.lines = ['Meta/a.yaml', 'Meta/b.yaml'];
    component.refresh();
    await vi.waitFor(() => {
      expect(engine.getProblems('Titled.md')).toEqual([]);
      expect(read).toHaveBeenCalledTimes(3);
    });
  });

  it('loads the schemas again a minute after the vault was too busy to read one, and lists nothing meanwhile', async () => {
    const { app, component, engine } = await fixture();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const read = vi.spyOn(app.vault, 'cachedRead').mockRejectedValue(new Error(FILE_SYSTEM_TIMEOUT_MESSAGE));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      component.refresh();
      const check = component.check('Untitled.md');
      await vi.advanceTimersByTimeAsync(TIMED_OUT_SCHEMA_RELOAD_DELAY_IN_MILLISECONDS / 2);
      await check;
      expect(engine.getAllProblems()).toEqual([]);
      read.mockRestore();
      await vi.advanceTimersByTimeAsync(TIMED_OUT_SCHEMA_RELOAD_DELAY_IN_MILLISECONDS);
      await component.check('Untitled.md');
      expect(engine.getProblems('Untitled.md')).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('plans no other load when it is unloaded while the vault is too busy', async () => {
    const { app, component } = await fixture();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const read = vi.spyOn(app.vault, 'cachedRead').mockRejectedValue(new Error(FILE_SYSTEM_TIMEOUT_MESSAGE));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      component.refresh();
      const check = component.check('Untitled.md');
      component.unload();
      await vi.advanceTimersByTimeAsync(TIMED_OUT_SCHEMA_RELOAD_DELAY_IN_MILLISECONDS / 2);
      await check;
      const readCount = read.mock.calls.length;
      await vi.advanceTimersByTimeAsync(TIMED_OUT_SCHEMA_RELOAD_DELAY_IN_MILLISECONDS);
      expect(read).toHaveBeenCalledTimes(readCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops judging once unloaded, whenever the unload comes', async () => {
    const { app, component, engine, settings } = await fixture([]);
    settings.continuous = false;
    settings.lines = [SCHEMA_PATH];
    component.refresh();
    // Loads the schemas, so the schema file is followed.
    await component.check('Titled.md');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await app.vault.modify(ensureNonNullable(app.vault.getFileByPath(SCHEMA_PATH)), TITLE_SCHEMA);
      const pending = component.check('Untitled.md');
      component.unload();
      await pending;
    } finally {
      vi.useRealTimers();
    }
    await component.check('Untitled.md');
    expect(engine.getAllProblems()).toEqual([]);
  });

  it('makes a scheduler of its own when none is given', () => {
    const app = App.createConfigured__().asOriginalType__();
    const engine = new LinkEngine({ app, notify: vi.fn() });
    expect(new FrontmatterSchemaComponent({ app, engine, getSchemaLines: (): readonly string[] => [], isEnabled: (): boolean => true })).toBeInstanceOf(FrontmatterSchemaComponent);
  });
});
