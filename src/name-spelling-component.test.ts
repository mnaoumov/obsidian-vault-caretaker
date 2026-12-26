import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  Reference
} from 'obsidian';
import type { Mock } from 'vitest';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { NameSpellingScope } from './name-spelling-component.ts';
import type { LoadedSpellingDictionaries } from './spelling-dictionary-loader.ts';

import { HunspellDictionary } from './hunspell-dictionary.ts';
import { LinkEngine } from './link-engine.ts';
import { NameSpellingComponent } from './name-spelling-component.ts';
import { describeLocation } from './problem-filter.ts';
import { ProblemSeverity } from './problem-severity.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';

const DEFAULT_SCOPE: NameSpellingScope = {
  acceptedWords: [],
  excludePaths: [],
  includePaths: [],
  isDictionaryCheckEnabled: true,
  isEnabled: true,
  languages: ['en'],
  shouldCheckAttachments: false,
  treatAsAttachmentExtensions: ['.excalidraw.md']
};

interface Fixture {
  readonly app: AppOriginal;
  readonly clear: Mock<() => void>;
  readonly component: NameSpellingComponent;
  readonly engine: LinkEngine;
  readonly load: Mock<(codes: readonly string[]) => Promise<LoadedSpellingDictionaries>>;
  readonly notify: Mock<(message: string) => void>;
  readonly settings: FixtureSettings;
  readonly settle: () => Promise<void>;
}

interface FixtureParams {
  readonly isContinuous?: boolean;
  readonly paths: readonly string[];
  readonly scope?: Partial<NameSpellingScope>;
}

interface FixtureSettings {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A test changes the mode.
  isContinuous: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- A test changes the settings the component reads.
  scope: NameSpellingScope;
}

async function create(app: AppOriginal, path: string): Promise<void> {
  const folders = path.split('/').slice(0, -1);
  for (let depth = 1; depth <= folders.length; depth++) {
    const folderPath = folders.slice(0, depth).join('/');
    if (!app.vault.getFolderByPath(folderPath)) {
      await app.vault.createFolder(folderPath);
    }
  }
  await app.vault.create(path, '');
}

async function fixture(params: FixtureParams): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  for (const path of params.paths) {
    await create(app, path);
  }
  app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
    callback();
  });
  const settings: FixtureSettings = { isContinuous: params.isContinuous ?? true, scope: { ...DEFAULT_SCOPE, ...params.scope } };
  const engine = new LinkEngine({ app, getSeverity: (): ProblemSeverity => ProblemSeverity.Warning, isContinuous: (): boolean => settings.isContinuous, notify: vi.fn() });
  engine.initialize();
  const scheduler = new StartupScanScheduler({ app, waitForMetadataCache: noopAsync, yieldToEventLoop: noopAsync });
  const english = await HunspellDictionary.parse({ affixes: '', words: '0\nmeeting\nnotes\nplan\nfiles\nmy\nproject\ndrawing' });
  const load = vi.fn(async (codes: readonly string[]): Promise<LoadedSpellingDictionaries> => {
    await noopAsync();
    return { dictionaries: codes.map(() => english), failures: new Map() };
  });
  const clear = vi.fn<() => void>();
  const notify = vi.fn<(message: string) => void>();
  const component = new NameSpellingComponent({ app, engine, getScope: (): NameSpellingScope => settings.scope, loader: { clear, load }, notify, scheduler });
  async function settle(): Promise<void> {
    for (let index = 0; index < 50; index++) {
      await noopAsync();
    }
    await vi.waitFor(() => {
      expect(scheduler.pendingTaskCount).toBe(0);
    });
  }
  component.load();
  await settle();
  return { app, clear, component, engine, load, notify, settings, settle };
}

function getListedPaths(engine: LinkEngine): string[] {
  return [...engine.getNameSpellingPaths()].sort();
}

describe('NameSpellingComponent', () => {
  it('checks the names of notes and folders at layout ready, and not those of attachments', async () => {
    const { engine } = await fixture({ paths: ['Projet/Meating notes.md', 'Projet/Plna.png', 'Plan.md', 'Sketch.excalidraw.md'] });
    expect(getListedPaths(engine)).toEqual(['Projet', 'Projet/Meating notes.md']);
    const problem = ensureNonNullable(engine.getProblems('Projet/Meating notes.md')[0]);
    expect(problem.message).toBe('No chosen dictionary knows "Meating"');
    expect(problem.row.kind).toBe('spelling');
    expect(describeLocation(problem.row)).toBe('Name');
  });

  it('checks attachment names when asked to', async () => {
    const { engine } = await fixture({ paths: ['Plna.png', 'Plan.pdf', 'Plna.excalidraw.md'], scope: { shouldCheckAttachments: true } });
    expect(getListedPaths(engine)).toEqual(['Plna.excalidraw.md', 'Plna.png']);
    expect(engine.getProblems('Plna.excalidraw.md').map(({ nameSpelling }) => nameSpelling?.word)).toEqual(['Plna']);
  });

  it.each([['**/!!files'], ['!!files*(']])('checks the exclusion %s against folder names', async (pattern) => {
    const { engine } = await fixture({ paths: ['!!files/Plna.md'], scope: { excludePaths: [pattern] } });
    expect(getListedPaths(engine)).toEqual(pattern === '**/!!files' ? [] : ['!!files/Plna.md']);
  });

  it('skips a folder of an excluded name at the root and nested, with everything in it, and no other folder', async () => {
    const { engine } = await fixture({
      paths: ['!!files/Plna one.md', '!!files/Sub/Plna.md', 'Project/!!files/Plna.md', 'Project/!!filesX/Plna.md', 'My!!files/Plna.md', 'Project/Plna.md'],
      scope: { excludePaths: ['**/!!files'], shouldCheckAttachments: true }
    });
    expect(getListedPaths(engine)).toEqual(['My!!files/Plna.md', 'Project/!!filesX/Plna.md', 'Project/Plna.md']);
  });

  it('checks only included paths, an exclusion winning over an inclusion', async () => {
    const { engine } = await fixture({
      paths: ['Project/Plna.md', 'Project/!!files/Plna.md', 'Notes/Plna.md'],
      scope: { excludePaths: ['**/!!files'], includePaths: ['Project'] }
    });
    expect(getListedPaths(engine)).toEqual(['Project/Plna.md']);
  });

  it('never looks inside an excluded folder', async () => {
    const { app, component } = await fixture({ paths: ['!!files/Sub/Plna.md'], scope: { excludePaths: ['**/!!files'] } });
    const excluded = ensureNonNullable(app.vault.getFolderByPath('!!files'));
    const getChildren = vi.fn(() => []);
    Object.defineProperty(excluded, 'children', { get: getChildren });
    await component.checkTreeInSlices(app.vault.getRoot());
    expect(getChildren.mock.calls.length).toBeLessThanOrEqual(1);
    const nested = ensureNonNullable(app.vault.getFileByPath('!!files/Sub/Plna.md'));
    await expect(component.checkTreeInSlices(nested)).resolves.toBe(true);
  });

  it('follows creates, renames and deletes', async () => {
    const { app, engine } = await fixture({ paths: ['Project/Plan.md'] });
    await app.vault.create('Project/Plna.md', '');
    await app.vault.create('Project/Plna.png', '');
    expect(getListedPaths(engine)).toEqual(['Project/Plna.md']);
    await app.vault.rename(ensureNonNullable(app.vault.getFileByPath('Project/Plna.md')), 'Project/Meating.md');
    expect(getListedPaths(engine)).toEqual(['Project/Meating.md']);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Project/Meating.md')));
    expect(getListedPaths(engine)).toEqual([]);
  });

  it('on demand checks nothing until asked, then follows only the listed names', async () => {
    const { app, component, engine, load, settings, settle } = await fixture({ isContinuous: false, paths: ['Plna.md', 'Meating.md'] });
    expect(load).not.toHaveBeenCalled();
    component.refresh();
    await settle();
    expect(load).not.toHaveBeenCalled();
    await expect(component.checkTreeInSlices(ensureNonNullable(app.vault.getFileByPath('Plna.md')))).resolves.toBe(true);
    expect(getListedPaths(engine)).toEqual(['Plna.md']);
    await app.vault.create('Notse.md', '');
    await app.vault.rename(ensureNonNullable(app.vault.getFileByPath('Meating.md')), 'Meatings.md');
    expect(getListedPaths(engine)).toEqual(['Plna.md']);
    await app.vault.rename(ensureNonNullable(app.vault.getFileByPath('Plna.md')), 'Plnas.md');
    expect(getListedPaths(engine)).toEqual(['Plnas.md']);
    settings.scope = { ...settings.scope, acceptedWords: ['plnas'] };
    component.refresh();
    await settle();
    expect(getListedPaths(engine)).toEqual([]);
  });

  it('checks again after a settings change, and drops what is no longer checked', async () => {
    const { clear, component, engine, load, settings, settle } = await fixture({ paths: ['Old/Plna.md', 'Meating.md'] });
    settings.scope = { ...settings.scope, excludePaths: ['Old'] };
    component.refresh();
    await settle();
    expect(getListedPaths(engine)).toEqual(['Meating.md']);
    expect(load).toHaveBeenCalledTimes(1);
    settings.scope = { ...settings.scope, isDictionaryCheckEnabled: false };
    component.refresh();
    await settle();
    expect(load).toHaveBeenLastCalledWith([]);
    expect(getListedPaths(engine)).toEqual([]);
    settings.scope = { ...settings.scope, isEnabled: false };
    component.refresh();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(component.suggest('Plna')).toEqual([]);
  });

  it('reads no name while the check is off', async () => {
    const { app, component, engine, load } = await fixture({ paths: ['Plna.md'], scope: { isEnabled: false } });
    await app.vault.create('Meating.md', '');
    await expect(component.checkTreeInSlices(app.vault.getRoot())).resolves.toBe(true);
    expect(load).not.toHaveBeenCalled();
    expect(getListedPaths(engine)).toEqual([]);
  });

  it('checks against no dictionary while one is missing, says so once, and tries again once online', async () => {
    const { app, component, engine, load, notify, settle } = await fixture({ paths: ['Plna.md'], scope: { languages: ['en', 'fr'] } });
    const loaded = await load(['en']);
    load.mockResolvedValue({ dictionaries: loaded.dictionaries, failures: new Map([['French', 'offline.']]) });
    window.dispatchEvent(new Event('online'));
    await settle();
    expect(notify).not.toHaveBeenCalled();
    component.unload();

    const second = new NameSpellingComponent({
      app,
      engine,
      getScope: (): NameSpellingScope => ({ ...DEFAULT_SCOPE, languages: ['en', 'fr'] }),
      loader: { clear: vi.fn(), load },
      notify,
      scheduler: new StartupScanScheduler({ app, waitForMetadataCache: noopAsync, yieldToEventLoop: noopAsync })
    });
    second.load();
    await vi.waitFor(() => {
      expect(getListedPaths(engine)).toEqual([]);
    });
    await second.checkTreeInSlices(app.vault.getRoot());
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0]).toContain('The French spelling dictionary could not be loaded');
    load.mockResolvedValue(loaded);
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => {
      expect(getListedPaths(engine)).toEqual(['Plna.md']);
    });
  });

  it('stops a check that waits for a download, and one that walks', async () => {
    const { app, component, load, settings } = await fixture({ isContinuous: false, paths: ['Plna.md'] });
    load.mockReturnValueOnce(new Promise(noop));
    settings.scope = { ...settings.scope, languages: ['fr'] };
    const abortController = new AbortController();
    const check = component.checkTreeInSlices(app.vault.getRoot(), abortController.signal);
    abortController.abort();
    await expect(check).resolves.toBe(false);
    await expect(component.checkTreeInSlices(app.vault.getRoot(), abortController.signal)).resolves.toBe(false);
  });

  it('gives the main thread back between slices, and stops at the next one', async () => {
    const { app, component, engine } = await fixture({ isContinuous: false, paths: ['Plna.md', 'Meating.md', 'Notse.md'] });
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => {
      now += 60;
      return now;
    });
    const abortController = new AbortController();
    await expect(component.checkTreeInSlices(app.vault.getRoot(), abortController.signal)).resolves.toBe(true);
    expect(getListedPaths(engine)).toHaveLength(3);
    const setNameSpellings = vi.spyOn(engine, 'setNameSpellings').mockImplementation(() => {
      abortController.abort();
    });
    await expect(component.checkTreeInSlices(app.vault.getRoot(), abortController.signal)).resolves.toBe(false);
    expect(setNameSpellings).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it('drops a scan the next refresh or an unload overtakes', async () => {
    const { component, engine, settings, settle } = await fixture({ isContinuous: false, paths: ['Plna.md'] });
    settings.isContinuous = true;
    const setNameSpellings = vi.spyOn(engine, 'setNameSpellings');
    component.refresh();
    component.refresh();
    await settle();
    expect(setNameSpellings).toHaveBeenCalledTimes(1);
    component.refresh();
    component.unload();
    await settle();
    component.refresh();
    expect(setNameSpellings).toHaveBeenCalledTimes(1);
  });

  it('leaves a check of settings changed while it loaded to the scan that follows them', async () => {
    const { app, component, engine, load, settings, settle } = await fixture({ isContinuous: false, paths: ['Plna.md'] });
    const loaded = await load(['en']);
    load.mockImplementationOnce(async () => {
      await noopAsync();
      settings.scope = { ...settings.scope, acceptedWords: ['plna'] };
      component.refresh();
      return loaded;
    });
    await component.checkTreeInSlices(app.vault.getRoot());
    expect(getListedPaths(engine)).toEqual(['Plna.md']);
    settings.isContinuous = true;
    component.refresh();
    await settle();
    expect(getListedPaths(engine)).toEqual([]);
  });

  it('stops a scan the next refresh overtakes halfway, and skips a name that left the vault meanwhile', async () => {
    const { app, component, engine, settings, settle } = await fixture({ isContinuous: false, paths: ['Files/Plna.md', 'Files/Meating.md', 'Notse.md'] });
    settings.isContinuous = true;
    const { getAbstractFileByPath } = app.vault;
    vi.spyOn(app.vault, 'getAbstractFileByPath').mockImplementation((path) => path === 'Notse.md' ? null : getAbstractFileByPath.call(app.vault, path));
    let hasRefreshed = false;
    const { setNameSpellings } = engine;
    vi.spyOn(engine, 'setNameSpellings').mockImplementation((path, findings) => {
      setNameSpellings.call(engine, path, findings);
      if (hasRefreshed) {
        return;
      }

      hasRefreshed = true;
      component.refresh();
    });
    component.refresh();
    await settle();
    await vi.waitFor(() => {
      expect(getListedPaths(engine)).toEqual(['Files/Meating.md', 'Files/Plna.md']);
    });
  });

  it('names what is wrong with each kind of word', async () => {
    const { app, engine } = await fixture({ paths: ['Plan.md'] });
    engine.setNameSpellings('Plan.md', [
      { kind: 'accent', offsets: [0], replacements: ['Reunión'], word: 'Reunion' },
      { kind: 'mixed-script', offsets: [0], replacements: ['Plan'], word: 'Plan' }
    ]);
    expect(app.vault.getFileByPath('Plan.md')).not.toBeNull();
    expect(engine.getProblems('Plan.md').map((problem) => problem.message)).toEqual([
      '"Reunion" is written without its accents: Reunión',
      '"Plan" mixes Latin and Cyrillic letters that look alike'
    ]);
  });

  it('suggests the dictionaries\' closest words', async () => {
    const { component } = await fixture({ paths: ['Meating.md'] });
    expect(component.suggest('Meating')).toEqual(['Meeting']);
  });
});
