import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  CachedMetadata,
  Component,
  Editor,
  MarkdownFileInfo,
  PluginManifest,
  Reference,
  TAbstractFile
} from 'obsidian';

import { EditorState } from '@codemirror/state';
import { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import { PathCompatibilityViolationType } from '@mnaoumov/obsidian-lib/path-compatibility';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { getDataAdapterEx } from '@obsidian-typings/obsidian-public-latest/implementations';
import { MarkdownView } from 'obsidian';
import {
  App,
  Plugin as PluginHost
} from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { CheckScope } from './check-scope.ts';
import type { ProblemFixesConstructorParams } from './problem-fixes.ts';

import { VAULT_SCOPE } from './check-scope.ts';
import {
  CheckFileCommandHandler,
  CheckFileInEditorCommandHandler,
  CheckFolderCommandHandler,
  CheckSelectedFolderCommandHandler,
  CheckVaultCommandHandler,
  CheckVaultForErrorsCommandHandler,
  StopCheckCommandHandler
} from './command-handlers/check-command-handlers.ts';
import {
  CommunityPluginComponent,
  getCommunityPluginsConfigPath
} from './community-plugin-component.ts';
import { FrontmatterSchemaComponent } from './frontmatter-schema-component.ts';
import { HtmlCheckComponent } from './html-check-component.ts';
import { LinkEngine } from './link-engine.ts';
import { MisplacedAttachmentComponent } from './misplaced-attachment-component.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import { NameSpellingComponent } from './name-spelling-component.ts';
import { PathCompatibilityComponent } from './path-compatibility-component.ts';
import { CheckMode } from './plugin-settings.ts';
import { Plugin } from './plugin.ts';
import {
  PROBLEM_CHECKS,
  ProblemSeverity
} from './problem-severity.ts';
import { ProblemsView } from './problems-view.ts';
import { downloadText } from './spelling-dictionary-loader.ts';
import { SyntaxCheckComponent } from './syntax-check-component.ts';
import {
  UnicodeNameNormalizer,
  UnicodeNormalizationOutcome
} from './unicode-name-normalizer.ts';

const { getAttachmentPlacement, selectItem } = vi.hoisted(() => ({
  getAttachmentPlacement: vi.fn<(params: PlacementCall) => Promise<PlacementResult>>(),
  selectItem: vi.fn<(params: SelectItemCall) => Promise<unknown>>()
}));
vi.mock('@mnaoumov/obsidian-lib/modals/select-item', () => ({ selectItem }));
const { webTransport } = vi.hoisted(() => ({ webTransport: vi.fn<() => Promise<unknown>>() }));
vi.mock('./desktop-http-transport.ts', () => ({ createDesktopHttpTransport: (): unknown => webTransport }));
vi.mock('./request-url-transport.ts', () => ({ createRequestUrlTransport: (): unknown => webTransport }));
vi.mock('./spelling-dictionary-loader.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./spelling-dictionary-loader.ts')>()),
  downloadText: vi.fn()
}));
vi.mock('./misplaced-attachment.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./misplaced-attachment.ts')>()),
  getAttachmentPlacement
}));

interface AbortOwner {
  readonly abortSignalComponent: Component;
}

interface Fixture {
  readonly app: AppOriginal;
  readonly caches: Map<string, CachedMetadata>;
  readonly plugin: Plugin;
}

interface PlacementCall {
  readonly attachmentFile: PlacementCallFile;
  readonly notePath: string;
}

interface PlacementCallFile {
  readonly path: string;
}

interface PlacementResult {
  readonly isInProperFolder: boolean;
  readonly properAttachmentFolderPath: string;
}

interface RepairOwner {
  readonly params: ProblemFixesConstructorParams;
}

interface SelectItemCall {
  readonly items: readonly TAbstractFile[];
  readonly itemTextFunction: (item: TAbstractFile) => string;
}

const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.15.1', name: 'Vault Caretaker', version: '0.0.0' };
const TIMEOUT_IN_MILLISECONDS = 60_000;
const SETTLE_TURNS = 5;
const UNCLOSED = '---\ntitle: "Unclosed\ntags: [a]\n---\n';

const ON_DEMAND_DATA = { checkMode: CheckMode.OnDemand, pathCompatibilityPlatforms: ['Windows'] };

async function fixture(data: object = ON_DEMAND_DATA): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  // Obsidian's adapter keeps each name as stored on disk here; the mock has no such index.
  Object.assign(app.vault.adapter, { files: {} });
  const caches = new Map<string, CachedMetadata>();
  await app.vault.createFolder('Folder');
  await app.vault.create('Folder/Broken.md', '[[Missing]]');
  await app.vault.create('Folder/Syntax.md', UNCLOSED);
  await app.vault.create('Folder/Bad:name.md', '');
  await app.vault.create('Other.md', '[[Absent]]');
  caches.set('Folder/Broken.md', linkCache('Missing'));
  caches.set('Other.md', linkCache('Absent'));
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => caches.get(file.path) ?? {});
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(path) ?? app.vault.getFileByPath(`${path}.md`));
  app.metadataCache.getBacklinksForFile = vi.fn((): CustomArrayDict<Reference> => castTo({ keys: () => [] }));
  vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
    callback();
  });
  app.plugins.enabledPlugins.add('gone');
  const plugin = new Plugin(app, manifest);
  vi.spyOn(plugin, 'loadData').mockResolvedValue(data);
  vi.spyOn(plugin, 'saveData').mockResolvedValue();
  await plugin.onload();
  await settle();
  return { app, caches, plugin };
}

function kinds(plugin: Plugin, path: string): string[] {
  return (plugin.linkEngine?.getAllProblems() ?? []).filter((problem) => problem.row.sourcePath === path).map((problem) => problem.row.kind);
}

function linkCache(link: string): CachedMetadata {
  return { links: [{ link, original: `[[${link}]]`, position: { end: { col: 5, line: 0, offset: 5 }, start: { col: 0, line: 0, offset: 0 } } }] };
}

async function settle(): Promise<void> {
  for (let index = 0; index < SETTLE_TURNS; index++) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
  }
}

/**
Waits until the link engine has compared every event the test has fired so far, such as the `changed` of a `vault.modify`.

One compared after a check has listed its note makes the note judged again on its own, which a test that counts the work
of the check would count too. A slow machine is enough for that.
*/
async function waitForLinkChanges(plugin: Plugin): Promise<void> {
  await vi.waitFor(() => {
    expect(plugin.pendingLinkChangeCount).toBe(0);
  });
}

describe('On-demand mode', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it('checks nothing until asked, then the scope alone', async () => {
    const { app, plugin } = await fixture();
    expect(plugin.linkEngine?.getAllProblems() ?? []).toEqual([]);
    expect(plugin.lastCheck).toBeNull();
    await plugin.runCheck({ kind: 'file', path: 'Folder/Broken.md' });
    expect((plugin.linkEngine?.getAllProblems() ?? []).map((problem) => problem.row.sourcePath)).toEqual(['Folder/Broken.md']);
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual(['syntax']);
    expect(kinds(plugin, 'Folder/Bad:name.md')).toContain('path');
    expect(kinds(plugin, 'Other.md')).toEqual([]);
    await plugin.runCheck(VAULT_SCOPE);
    expect(kinds(plugin, 'Other.md')).toEqual(['link']);
    expect(kinds(plugin, getCommunityPluginsConfigPath(app))).toEqual(['community-plugin']);
    expect(plugin.lastCheck).toMatchObject({ noteCount: 4, scope: VAULT_SCOPE });
    await plugin.runCheck({ kind: 'file', path: 'Gone.md' });
    expect(plugin.lastCheck?.noteCount).toBe(0);
    plugin.unload();
  });

  it('follows only the listed problems afterwards, without a notice or a backlink scan', async () => {
    const { app, caches, plugin } = await fixture();
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    const broken = ensureNonNullable(app.vault.getFileByPath('Folder/Broken.md'));
    const other = ensureNonNullable(app.vault.getFileByPath('Other.md'));
    const syntax = ensureNonNullable(app.vault.getFileByPath('Folder/Syntax.md'));
    app.metadataCache.trigger('changed', other, UNCLOSED, {});
    expect(kinds(plugin, 'Other.md')).toEqual([]);
    caches.set(broken.path, {});
    app.metadataCache.trigger('changed', broken, '', {});
    // The changes of one task are compared together once it ends.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(kinds(plugin, broken.path)).toEqual([]);
    app.metadataCache.trigger('changed', syntax, 'Fixed', {});
    expect(kinds(plugin, syntax.path)).toEqual([]);
    const bad = ensureNonNullable(app.vault.getFileByPath('Folder/Bad:name.md'));
    await app.vault.rename(bad, 'Folder/Worse?.md');
    expect(kinds(plugin, 'Folder/Worse?.md')).toContain('path');
    await app.vault.rename(other, 'Other?.md');
    await app.vault.create('New?.md', '');
    expect(kinds(plugin, 'Other?.md')).toEqual([]);
    expect(kinds(plugin, 'New?.md')).toEqual([]);
    app.plugins.trigger('changed');
    expect(kinds(plugin, getCommunityPluginsConfigPath(app))).toEqual([]);
    expect(app.metadataCache.getBacklinksForFile).not.toHaveBeenCalled();
    await app.fileManager.trashFile(broken);
    app.metadataCache.trigger('resolved');
    expect(plugin.linkEngine?.getRows(broken.path)).toEqual([]);
    expect(notice).not.toHaveBeenCalled();
    plugin.unload();
  });

  it('re-checks only listed names when a path rule changes, and every name again after a switch to continuous', async () => {
    const { app, plugin } = await fixture();
    const settings = ensureNonNullable(plugin.settingsComponent);
    const root = await app.vault.create('Root?.md', '');
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    plugin.linkEngine?.setPathViolations('Other.md', [{ platform: null, type: PathCompatibilityViolationType.UnicodeNotNormalized }]);
    const getAbstractFileByPath = app.vault.getAbstractFileByPath.bind(app.vault);
    const spy = vi.spyOn(app.vault, 'getAbstractFileByPath').mockImplementation((path) => path === 'Other.md' ? null : getAbstractFileByPath(path));
    await settings.editAndSave((value) => {
      value.maxVaultRootPathLength = 30;
    });
    spy.mockRestore();
    expect(kinds(plugin, 'Folder/Bad:name.md')).toContain('path');
    expect(kinds(plugin, 'Other.md')).toEqual([]);
    expect(kinds(plugin, root.path)).toEqual([]);
    await settings.editAndSave((value) => {
      value.checkMode = CheckMode.Continuous;
    });
    await settle();
    expect(plugin.lastCheck).toBeNull();
    expect(kinds(plugin, root.path)).toContain('path');
    expect(kinds(plugin, 'Other.md')).toContain('link');
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual(['syntax']);
    await settings.editAndSave((value) => {
      value.checkMode = CheckMode.OnDemand;
    });
    await settle();
    expect(plugin.linkEngine?.getAllProblems() ?? []).toEqual([]);
    plugin.unload();
  });

  it('stops a vault scan that is still running when the mode changes', async () => {
    const { app, plugin } = await fixture();
    const settings = ensureNonNullable(plugin.settingsComponent);
    let finishRead: (content: string) => void = noop;
    vi.spyOn(app.vault, 'cachedRead').mockReturnValue(
      new Promise<string>((resolve) => {
        finishRead = resolve;
      })
    );
    await settings.editAndSave((value) => {
      value.checkMode = CheckMode.Continuous;
    });
    await settings.editAndSave((value) => {
      value.checkMode = CheckMode.OnDemand;
    });
    finishRead(UNCLOSED);
    await settle();
    expect(plugin.linkEngine?.getAllProblems() ?? []).toEqual([]);
    plugin.unload();
  });

  it('refuses a second check, and reports no check when the plugin unloads under one', async () => {
    const { app, plugin } = await fixture();
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    const first = plugin.runCheck(VAULT_SCOPE);
    await plugin.runCheck(VAULT_SCOPE);
    expect(notice).toHaveBeenCalledWith('A check is already running.');
    await first;
    const last = plugin.lastCheck;
    vi.spyOn(app.vault, 'cachedRead').mockImplementation(async () => {
      // A plugin unload unloads this component, which aborts the check.
      castTo<AbortOwner>(plugin).abortSignalComponent.unload();
      await noopAsync();
      return '';
    });
    await plugin.runCheck(VAULT_SCOPE);
    expect(plugin.lastCheck).toBe(last);
  });

  it('saves the open notes of the scope first', async () => {
    const { app, plugin } = await fixture();
    const leaf = app.workspace.getLeaf(false);
    const inside = new MarkdownView(leaf);
    const outside = new MarkdownView(leaf);
    inside.file = app.vault.getFileByPath('Folder/Broken.md');
    outside.file = app.vault.getFileByPath('Other.md');
    const saveInside = vi.spyOn(inside, 'save').mockResolvedValue();
    const saveOutside = vi.spyOn(outside, 'save').mockResolvedValue();
    const getLeavesOfType = app.workspace.getLeavesOfType.bind(app.workspace);
    vi.spyOn(app.workspace, 'getLeavesOfType').mockImplementation((type) => type === 'markdown' ? castTo([{ view: inside }, { view: outside }, { view: {} }]) : getLeavesOfType(type));
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(saveInside).toHaveBeenCalledOnce();
    expect(saveOutside).not.toHaveBeenCalled();
    plugin.unload();
  });

  it('keeps an attachment another note owns out of the report without judging that note', async () => {
    const { app, caches, plugin } = await fixture({ checkMode: CheckMode.OnDemand, externalAttachmentLinkMode: ExternalAttachmentLinkMode.ReportUnowned });
    const settings = ensureNonNullable(plugin.settingsComponent);
    await app.vault.create('Image.png', '');
    caches.set('Folder/Broken.md', linkCache('Image.png'));
    let owner = 'Other.md';
    getAttachmentPlacement.mockImplementation(({ notePath }) => Promise.resolve({ isInProperFolder: notePath === owner, properAttachmentFolderPath: 'Assets' }));
    app.metadataCache.resolvedLinks = { 'Folder/Broken.md': { 'Image.png': 1 }, 'Folder/Syntax.md': { 'Image.png': 1 }, 'Other.md': { 'Image.png': 1 } };
    await plugin.runCheck({ kind: 'file', path: 'Folder/Broken.md' });
    expect(kinds(plugin, 'Folder/Broken.md')).toEqual([]);
    expect(kinds(plugin, 'Other.md')).toEqual([]);
    owner = 'Nobody.md';
    await plugin.runCheck({ kind: 'file', path: 'Folder/Broken.md' });
    expect(kinds(plugin, 'Folder/Broken.md')).toEqual(['misplaced-attachment']);
    // The note is listed, so an edit of it is judged by itself.
    owner = 'Folder/Broken.md';
    app.metadataCache.trigger('changed', ensureNonNullable(app.vault.getFileByPath('Folder/Broken.md')), '', {});
    // Published within the throttle after the check's own publish.
    await vi.waitFor(() => {
      expect(kinds(plugin, 'Folder/Broken.md')).toEqual([]);
    });
    owner = 'Nobody.md';
    await settings.editAndSave((value) => {
      value.externalAttachmentLinkMode = ExternalAttachmentLinkMode.Report;
    });
    await settle();
    expect(kinds(plugin, 'Folder/Broken.md')).toEqual(['misplaced-attachment']);
    await settings.editAndSave((value) => {
      value.externalAttachmentLinkMode = ExternalAttachmentLinkMode.Ignore;
    });
    await plugin.runCheck({ kind: 'file', path: 'Folder/Broken.md' });
    expect(kinds(plugin, 'Folder/Broken.md')).toEqual([]);
    plugin.unload();
  });

  it('judges a listed note again when it changes behind a running check', async () => {
    const { app, caches, plugin } = await fixture({ checkMode: CheckMode.OnDemand, pathCompatibilityPlatforms: [] });
    await app.vault.create('Image.png', '');
    const broken = ensureNonNullable(app.vault.getFileByPath('Folder/Broken.md'));
    getAttachmentPlacement.mockResolvedValue({ isInProperFolder: false, properAttachmentFolderPath: 'Assets' });
    await plugin.runCheck({ kind: 'file', path: broken.path });
    const cachedRead = app.vault.cachedRead.bind(app.vault);
    vi.spyOn(app.vault, 'cachedRead').mockImplementation(async (file) => {
      if (file.path === 'Folder/Syntax.md') {
        caches.set(broken.path, { links: [...(linkCache('Image.png').links ?? []), ...(linkCache('Missing').links ?? [])] });
        app.metadataCache.trigger('changed', broken, '', {});
      }
      return await cachedRead(file);
    });
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    // Published within the throttle after the check's own publish.
    await vi.waitFor(() => {
      expect(kinds(plugin, broken.path)).toContain('misplaced-attachment');
    });
    plugin.unload();
  });
});

describe('Misplaced attachments on demand', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it.each([true, false])('passes the accept-subfolders setting %s to the placement judge', async (shouldAcceptAttachmentSubfolders) => {
    const { app, caches, plugin } = await fixture({ checkMode: CheckMode.OnDemand, pathCompatibilityPlatforms: [], shouldAcceptAttachmentSubfolders });
    await app.vault.create('Image.png', '');
    caches.set('Folder/Broken.md', linkCache('Image.png'));
    getAttachmentPlacement.mockClear();
    getAttachmentPlacement.mockResolvedValue({ isInProperFolder: true, properAttachmentFolderPath: 'Assets' });
    await plugin.runCheck({ kind: 'file', path: 'Folder/Broken.md' });
    expect(getAttachmentPlacement).toHaveBeenCalledWith(expect.objectContaining({ shouldAcceptSubfolders: shouldAcceptAttachmentSubfolders }));
    expect(castTo<RepairOwner>(plugin.problemFixes).params.shouldAcceptAttachmentSubfolders?.()).toBe(shouldAcceptAttachmentSubfolders);
    plugin.unload();
  });

  it('leaves a note that lists nothing alone when a listed one with the same attachment changes', async () => {
    const { app, caches, plugin } = await fixture({ checkMode: CheckMode.OnDemand, externalAttachmentLinkMode: ExternalAttachmentLinkMode.ReportUnowned });
    await app.vault.create('Image.png', '');
    caches.set('Folder/Broken.md', { links: [...(linkCache('Image.png').links ?? []), ...(linkCache('Missing').links ?? [])] });
    caches.set('Folder/Syntax.md', linkCache('Image.png'));
    await app.vault.modify(ensureNonNullable(app.vault.getFileByPath('Folder/Syntax.md')), '');
    getAttachmentPlacement.mockImplementation(({ notePath }) => Promise.resolve({ isInProperFolder: notePath === 'Other.md', properAttachmentFolderPath: 'Assets' }));
    app.metadataCache.resolvedLinks = { 'Other.md': { 'Image.png': 1 } };
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    app.metadataCache.trigger('changed', ensureNonNullable(app.vault.getFileByPath('Folder/Broken.md')), '', {});
    await settle();
    expect(kinds(plugin, 'Folder/Broken.md')).toEqual(['link']);
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual([]);
    plugin.unload();
  });

  it('finds the owners of every attachment from one pass over the resolved links per check', async () => {
    const { app, caches, plugin } = await fixture({ checkMode: CheckMode.OnDemand, externalAttachmentLinkMode: ExternalAttachmentLinkMode.ReportUnowned });
    await app.vault.create('A.png', '');
    await app.vault.create('B.png', '');
    const links = [...(linkCache('A.png').links ?? []), ...(linkCache('B.png').links ?? [])];
    caches.set('Folder/Broken.md', { links });
    caches.set('Folder/Syntax.md', { links });
    await app.vault.modify(ensureNonNullable(app.vault.getFileByPath('Folder/Syntax.md')), '');
    await waitForLinkChanges(plugin);
    getAttachmentPlacement.mockImplementation(({ attachmentFile, notePath }) => Promise.resolve({ isInProperFolder: notePath === 'Other.md' && attachmentFile.path === 'A.png', properAttachmentFolderPath: 'Assets' }));
    // No note links B.png in the resolved links, so its lookup finds nobody.
    const resolvedLinks = { 'Folder/Broken.md': { 'A.png': 1 }, 'Folder/Syntax.md': { 'A.png': 1 }, 'Other.md': { 'A.png': 1 } };
    let readCount = 0;
    Object.defineProperty(app.metadataCache, 'resolvedLinks', {
      configurable: true,
      get: () => {
        readCount++;
        return resolvedLinks;
      }
    });
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(readCount).toBe(1);
    expect(app.metadataCache.getBacklinksForFile).not.toHaveBeenCalled();
    // A.png is homed by Other.md; B.png has no home, so both notes list it.
    const misplaced = (plugin.linkEngine?.getAllProblems() ?? []).filter((problem) => problem.row.kind === 'misplaced-attachment').map((problem) => `${problem.row.sourcePath} ${problem.row.link}`);
    expect(misplaced.sort()).toEqual(['Folder/Broken.md B.png', 'Folder/Syntax.md B.png']);
    // The next check reads them afresh.
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(readCount).toBe(2);
    // A note's links resolving again during a check makes the next lookup read them afresh too.
    let shouldResolve = true;
    getAttachmentPlacement.mockImplementation(({ attachmentFile, notePath }) => {
      if (shouldResolve && notePath === 'Other.md') {
        shouldResolve = false;
        app.metadataCache.trigger('resolve', ensureNonNullable(app.vault.getFileByPath('Other.md')));
      }
      return Promise.resolve({ isInProperFolder: notePath === 'Other.md' && attachmentFile.path === 'A.png', properAttachmentFolderPath: 'Assets' });
    });
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(readCount).toBe(4);
    plugin.unload();
  });

  it('keeps the later of two judgments of one note', async () => {
    const { app, caches, plugin } = await fixture({ checkMode: CheckMode.OnDemand, pathCompatibilityPlatforms: [] });
    await app.vault.create('Image.png', '');
    caches.set('Other.md', linkCache('Image.png'));
    getAttachmentPlacement.mockResolvedValue({ isInProperFolder: false, properAttachmentFolderPath: 'Assets' });
    const engine = ensureNonNullable(plugin.linkEngine);
    engine.checkLinks(['Other.md']);
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report });
    component.load();
    component.beginCheck();
    await Promise.all([component.check('Other.md'), component.check('Other.md')]);
    component.endCheck(['Other.md']);
    expect(kinds(plugin, 'Other.md')).toEqual(['misplaced-attachment']);
    component.unload();
    plugin.unload();
  });
});

describe('Checked scope in the Problems view', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  function getView(app: AppOriginal): ProblemsView {
    const view = app.workspace.getLeavesOfType('vault-caretaker-problems')[0]?.view;
    if (!(view instanceof ProblemsView)) {
      throw new TypeError('Not the Problems view');
    }
    return view;
  }

  it('says that nothing was checked, offers the check, narrows the list to the scope and back', async () => {
    const { app, plugin } = await fixture();
    PluginHost.fromOriginalType2__(plugin).commands__.get('open-problems')?.callback?.();
    await settle();
    const view = getView(app);
    expect(view.contentEl.textContent).toContain('none has run yet');
    expect(view.contentEl.textContent).toContain('Nothing has been checked yet.');
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-check-vault')).click();
    await vi.waitFor(() => {
      expect(view.contentEl.textContent).toContain('Last check: the entire vault, 4 note(s)');
    });
    expect(view.contentEl.textContent).toContain('Other.md');
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(view.contentEl.textContent).toContain('Showing only Folder.');
    expect(view.contentEl.textContent).not.toContain('Other.md');
    expect(view.getShown().scope).toEqual({ kind: 'folder', path: 'Folder' });
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-show-all')).click();
    expect(view.contentEl.textContent).toContain('Other.md');
    plugin.unload();
  });

  it('counts a note that left the vault during the check in the status', async () => {
    const { app, plugin } = await fixture();
    const cachedRead = app.vault.cachedRead.bind(app.vault);
    vi.spyOn(app.vault, 'cachedRead').mockImplementation(async (file) => {
      if (file.path !== 'Other.md') {
        return cachedRead(file);
      }
      await app.vault.delete(file);
      throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
    });
    await plugin.runCheck(VAULT_SCOPE);
    expect(plugin.lastCheck?.changedNotePaths).toEqual(['Other.md']);
    expect(getView(app).contentEl.textContent).toContain('Last check: the entire vault, 4 note(s) (1 changed during the check)');
    plugin.unload();
  });

  it('opens from the vault command', async () => {
    const { app, plugin } = await fixture();
    PluginHost.fromOriginalType2__(plugin).commands__.get('check-vault')?.checkCallback?.(false);
    await vi.waitFor(() => {
      expect(getView(app).contentEl.textContent).toContain('Last check: the entire vault');
    });
    plugin.unload();
  });

  it('accepts a scope before it is opened', async () => {
    const { app, plugin } = await fixture();
    const view = new ProblemsView(app.workspace.getLeaf(false), plugin);
    view.setScope(VAULT_SCOPE);
    expect(view.getShown().problems).toEqual([]);
    plugin.unload();
  });

  it('exports what the view shows, or every problem when it is closed, and says why an export failed', async () => {
    const { app, plugin } = await fixture();
    app.vault.setConfig('newLinkFormat', 'absolute');
    const open = vi.spyOn(app.workspace, 'openLinkText').mockResolvedValue();
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    plugin.linkEngine?.checkLinks(['Other.md']);
    PluginHost.fromOriginalType2__(plugin).commands__.get('export-problems')?.checkCallback?.(false);
    await settle();
    const report = ensureNonNullable(app.vault.getFileByPath('problems-report.md'));
    expect(await app.vault.read(report)).toContain('Absent');
    expect(open).toHaveBeenCalledWith('problems-report.md', '', true);
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    ensureNonNullable(getView(app).contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-export')).click();
    await settle();
    expect(await app.vault.read(report)).not.toContain('Absent');
    await app.vault.modify(report, 'Mine now');
    await plugin.exportProblems();
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('was not replaced'));
    plugin.unload();
  });

  it('exports an empty report when there is no engine', async () => {
    const { app, plugin } = await fixture();
    vi.spyOn(app.workspace, 'openLinkText').mockResolvedValue();
    plugin.linkEngine?.checkLinks(['Other.md']);
    plugin.linkEngine = null;
    await plugin.exportProblems();
    const report = ensureNonNullable(app.vault.getFileByPath('problems-report.md'));
    expect(await app.vault.read(report)).not.toContain('Absent');
    plugin.unload();
  });

  it('does nothing before the plugin has loaded', async () => {
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    await plugin.runCheck(VAULT_SCOPE);
    expect(plugin.lastCheck).toBeNull();
    expect(plugin.pluginSettings.checkMode).toBe(CheckMode.Continuous);
  });
});

describe('Check commands', () => {
  /**
   The menu hooks and executions are protected; the library calls them from its menu events.
   */
  type ProtectedMembers = Readonly<Record<string, (...$arguments: readonly unknown[]) => unknown>>;

  it('run the scope of the note, folder, editor, choice or vault', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const folder = await app.vault.createFolder('Folder');
    const file = await app.vault.create('Folder/Note.md', '');
    const runCheck = vi.fn((_scope: CheckScope) => noopAsync());
    await castTo<ProtectedMembers>(new CheckFileCommandHandler(runCheck))['executeFile']?.(file);
    await castTo<ProtectedMembers>(new CheckFolderCommandHandler(runCheck))['executeFolder']?.(folder);
    const editor = castTo<ProtectedMembers>(new CheckFileInEditorCommandHandler(runCheck));
    await editor['executeEditor']?.(castTo<Editor>({}), castTo<MarkdownFileInfo>({ file }));
    await editor['executeEditor']?.(castTo<Editor>({}), castTo<MarkdownFileInfo>({ file: null }));
    const choice = castTo<ProtectedMembers>(new CheckSelectedFolderCommandHandler(app, runCheck));
    selectItem.mockImplementationOnce(({ items, itemTextFunction }) => {
      expect(items.map((item) => itemTextFunction(item))).toEqual(['/', 'Folder']);
      return Promise.resolve(items[0]);
    });
    await choice['execute']?.();
    selectItem.mockResolvedValueOnce(null);
    await choice['execute']?.();
    await castTo<ProtectedMembers>(new CheckVaultCommandHandler(runCheck))['execute']?.();
    const runErrorCheck = vi.fn(noopAsync);
    await castTo<ProtectedMembers>(new CheckVaultForErrorsCommandHandler(runErrorCheck))['execute']?.();
    expect(runErrorCheck).toHaveBeenCalledOnce();
    expect(runCheck.mock.calls.map(([scope]) => scope)).toEqual([
      { kind: 'file', path: 'Folder/Note.md' },
      { kind: 'folder', path: 'Folder' },
      { kind: 'file', path: 'Folder/Note.md' },
      VAULT_SCOPE,
      VAULT_SCOPE
    ]);
  });

  it('offer no stop before the checker exists', () => {
    const stop = castTo<ProtectedMembers>(new StopCheckCommandHandler(() => null));
    expect(stop['canExecute']?.()).toBe(false);
    stop['execute']?.();
  });

  it('appear in the single-item and editor menus, and not for several items at once', () => {
    const runCheck = vi.fn((_scope: CheckScope) => noopAsync());
    const file = castTo<ProtectedMembers>(new CheckFileCommandHandler(runCheck));
    const folder = castTo<ProtectedMembers>(new CheckFolderCommandHandler(runCheck));
    const editor = castTo<ProtectedMembers>(new CheckFileInEditorCommandHandler(runCheck));
    expect([file['shouldAddToFileMenu']?.(), file['shouldAddToFilesMenu']?.(), folder['shouldAddToFolderMenu']?.(), folder['shouldAddToFoldersMenu']?.()]).toEqual([true, false, true, false]);
    expect([editor['shouldAddToEditorMenu']?.(), editor['shouldAddToCommandPalette']?.()]).toEqual([true, false]);
    expect([editor['canExecuteEditor']?.({}, { file: null }), editor['canExecuteEditor']?.({}, { file: {} })]).toEqual([false, true]);
  });
});

describe('Continuous mode', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it.each([CheckMode.Continuous, CheckMode.OnDemand])('offers a path fix that follows the settings, and reads the repair switch, in %s mode', async (checkMode) => {
    const { plugin } = await fixture({ checkMode, forbiddenCharacterReplacement: '_', isAutoRepairEnabled: checkMode === CheckMode.OnDemand, pathCompatibilityPlatforms: ['Windows'] });
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    const problem = ensureNonNullable((plugin.linkEngine?.getAllProblems() ?? []).find((item) => item.row.kind === 'path'));
    const fixes = await ensureNonNullable(plugin.problemFixes).getFixes(problem);
    expect(fixes.map((fix) => fix.label)).toEqual(['Rename to Bad_name.md']);
    castTo<RepairOwner>(plugin.problemFixes).params.repairs.observe('Other.md', EditorState.create({ doc: 'a' }).update({ changes: { from: 0, insert: 'b' } }));
    expect(plugin.pluginSettings.isAutoRepairEnabled).toBe(checkMode === CheckMode.OnDemand);
    plugin.unload();
  });

  it('reports a name stored in another Unicode form, and stores it in NFC through the path check', async () => {
    const { app, plugin } = await fixture({ checkMode: CheckMode.OnDemand, pathCompatibilityPlatforms: [] });
    // `й` composed; the disk holds it decomposed.
    await app.vault.create('й.md', '');
    getDataAdapterEx(app).files['й.md'] = { realpath: 'й.md'.normalize('NFD'), type: 'file' };
    await plugin.runCheck({ kind: 'file', path: 'й.md' });
    const problem = ensureNonNullable((plugin.linkEngine?.getAllProblems() ?? []).find((item) => item.row.kind === 'path'));
    const [fix] = await ensureNonNullable(plugin.problemFixes).getFixes(problem);
    const normalize = vi.spyOn(UnicodeNameNormalizer.prototype, 'normalize').mockResolvedValue(UnicodeNormalizationOutcome.Normalized);
    await ensureNonNullable(fix).run();
    expect(normalize).toHaveBeenCalled();
    normalize.mockRestore();
    plugin.unload();
  });

  it('re-checks a scope on demand without claiming that anything just broke', async () => {
    const { plugin } = await fixture({ pathCompatibilityPlatforms: [] });
    expect(kinds(plugin, 'Other.md')).toEqual(['link']);
    await plugin.runCheck({ kind: 'file', path: 'Other.md' });
    await settle();
    expect((plugin.linkEngine?.getAllProblems() ?? []).filter((problem) => problem.status === 'new')).toEqual([]);
    expect(kinds(plugin, 'Folder/Broken.md')).toEqual(['link']);
    plugin.unload();
  });
});

describe('Web address check', () => {
  it('runs with a check command only when turned on, and follows the ignore list', async () => {
    const { app, plugin } = await fixture();
    await app.vault.create('Web.md', 'See https://example.com/gone');
    webTransport.mockResolvedValue({ location: null, status: 404 });
    await plugin.runCheck({ kind: 'file', path: 'Web.md' });
    expect(webTransport).not.toHaveBeenCalled();
    const settings = ensureNonNullable(plugin.settingsComponent);
    await settings.editAndSave((value) => {
      value.isExternalUrlCheckEnabled = true;
    });
    await plugin.runCheck({ kind: 'file', path: 'Web.md' });
    expect(kinds(plugin, 'Web.md')).toEqual(['external-url']);
    expect(plugin.getExternalUrlCheckSettings().options.timeoutInMilliseconds).toBe(10_000);
    const problem = ensureNonNullable((plugin.linkEngine?.getAllProblems() ?? []).find((candidate) => candidate.row.kind === 'external-url'));
    const fixes = await ensureNonNullable(plugin.problemFixes).getFixes(problem);
    await ensureNonNullable(fixes.find((fix) => fix.label.startsWith('Ignore every address on example.com'))).run();
    await plugin.addExternalUrlIgnorePattern('example.com');
    expect(settings.settings.externalUrlIgnorePatterns).toEqual(['example.com']);
    await settle();
    expect(kinds(plugin, 'Web.md')).toEqual([]);
    plugin.unload();
  });

  it('checks the spelling of names once it is on, downloading each dictionary once, and accepts a word', async () => {
    vi.mocked(downloadText).mockImplementation((url) => Promise.resolve(url.endsWith('.aff') ? 'TRY abdeglnorsy' : '6\nfolder\nbroken\nother\nsyntax\nbad\nmother'));
    const showNotice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    const { plugin } = await fixture({ ...ON_DEMAND_DATA, pathCompatibilityPlatforms: [], spellingLanguages: ['en'] });
    await plugin.runCheck(VAULT_SCOPE);
    expect(downloadText).not.toHaveBeenCalled();
    const settings = ensureNonNullable(plugin.settingsComponent);
    await settings.editAndSave((value) => {
      value.checkSeverities = { 'misspelled-name': ProblemSeverity.Warning };
    });
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(downloadText).toHaveBeenCalledTimes(2);
    expect(showNotice).toHaveBeenCalledWith('Downloading the English (US) spelling dictionary.');
    expect(kinds(plugin, 'Folder/Bad:name.md')).toEqual(['spelling']);
    expect(kinds(plugin, 'Folder')).toEqual([]);
    const problem = ensureNonNullable((plugin.linkEngine?.getAllProblems() ?? []).find((candidate) => candidate.row.kind === 'spelling'));
    const fixes = await ensureNonNullable(plugin.problemFixes).getFixes(problem);
    expect(fixes.map((fix) => fix.label)).toEqual(['Add name to accepted words']);
    await ensureNonNullable(fixes[0]).run();
    await plugin.addAcceptedWord('name');
    expect(settings.settings.acceptedWords).toEqual(['name']);
    await vi.waitFor(() => {
      expect(kinds(plugin, 'Folder/Bad:name.md')).toEqual([]);
    });
    vi.mocked(downloadText).mockRejectedValue(new Error('Offline.'));
    vi.spyOn(console, 'warn').mockImplementation(noop);
    await settings.editAndSave((value) => {
      value.spellingLanguages = ['fr'];
    });
    await plugin.runCheck({ kind: 'folder', path: 'Folder' });
    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('The French spelling dictionary could not be loaded'));
    plugin.unload();
  });

  it('keeps the last check when the plugin unloads while the sites are asked', async () => {
    const { app, plugin } = await fixture({ ...ON_DEMAND_DATA, isExternalUrlCheckEnabled: true });
    await app.vault.create('Web.md', 'See https://example.com/slow');
    await plugin.runCheck(VAULT_SCOPE);
    const last = plugin.lastCheck;
    webTransport.mockImplementation(async () => {
      castTo<AbortOwner>(plugin).abortSignalComponent.unload();
      await noopAsync();
      return { location: null, status: 200 };
    });
    await ensureNonNullable(plugin.settingsComponent).editAndSave((value) => {
      value.externalUrlCacheHours = 0;
    });
    await plugin.runCheck(VAULT_SCOPE);
    expect(plugin.lastCheck).toBe(last);
  });
});

describe('Run mode per check group', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it('leaves a group set to on demand for a check command, while the others follow every change', async () => {
    const { app, plugin } = await fixture({ checkMode: CheckMode.Continuous, checkRunModes: { syntax: CheckMode.OnDemand }, pathCompatibilityPlatforms: ['Windows'] });
    expect(kinds(plugin, 'Other.md')).toEqual(['link']);
    expect(kinds(plugin, 'Folder/Bad:name.md')).toContain('path');
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual([]);
    const other = ensureNonNullable(app.vault.getFileByPath('Other.md'));
    app.metadataCache.trigger('changed', other, UNCLOSED, {});
    expect(kinds(plugin, 'Other.md')).toEqual(['link']);
    await plugin.runCheck({ kind: 'file', path: 'Folder/Syntax.md' });
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual(['syntax']);
    const settings = ensureNonNullable(plugin.settingsComponent);
    await settings.editAndSave((value) => {
      value.checkRunModes = {};
    });
    await settle();
    // Only the syntax pass restarted: the record of the last check stays, and so do the problems it found.
    expect(plugin.lastCheck).not.toBeNull();
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual(['syntax']);
    app.metadataCache.trigger('changed', other, UNCLOSED, {});
    expect(kinds(plugin, 'Other.md')).toEqual(['link', 'syntax']);
    plugin.unload();
  });

  it('restarts only the pass of the group whose run mode changed, keeping the other problems', async () => {
    const { plugin } = await fixture({ checkMode: CheckMode.Continuous, pathCompatibilityPlatforms: ['Windows'] });
    const refreshes = {
      'community-plugins': vi.spyOn(CommunityPluginComponent.prototype, 'refresh'),
      'html': vi.spyOn(HtmlCheckComponent.prototype, 'refreshAll'),
      'misplaced-attachments': vi.spyOn(MisplacedAttachmentComponent.prototype, 'refresh'),
      'paths': vi.spyOn(PathCompatibilityComponent.prototype, 'refresh'),
      'schema': vi.spyOn(FrontmatterSchemaComponent.prototype, 'refresh'),
      'spelling': vi.spyOn(NameSpellingComponent.prototype, 'refresh'),
      'syntax': vi.spyOn(SyntaxCheckComponent.prototype, 'refresh')
    };
    const reset = vi.spyOn(LinkEngine.prototype, 'reset');
    const settings = ensureNonNullable(plugin.settingsComponent);
    for (const group of Object.keys(refreshes) as (keyof typeof refreshes)[]) {
      for (const refresh of Object.values(refreshes)) {
        refresh.mockClear();
      }
      await settings.editAndSave((value) => {
        value.checkRunModes = { [group]: CheckMode.OnDemand };
      });
      await settings.editAndSave((value) => {
        value.checkRunModes = {};
      });
      await settle();
      for (const [name, refresh] of Object.entries(refreshes)) {
        expect(refresh, name).toHaveBeenCalledTimes(name === group ? 2 : 0);
      }
      expect(kinds(plugin, 'Other.md')).toEqual(['link']);
    }
    expect(reset).not.toHaveBeenCalled();
    for (const refresh of [...Object.values(refreshes), reset]) {
      refresh.mockRestore();
    }
    plugin.unload();
  });

  it('judges each attachment reference once when a links mode change restarts every check, as at start', async () => {
    const { app, caches, plugin } = await fixture({ checkMode: CheckMode.Continuous, checkRunModes: { links: CheckMode.OnDemand }, pathCompatibilityPlatforms: [] });
    await app.vault.create('Image.png', '');
    caches.set('Other.md', linkCache('Image.png'));
    getAttachmentPlacement.mockClear();
    getAttachmentPlacement.mockResolvedValue({ isInProperFolder: false, properAttachmentFolderPath: 'Assets' });
    const settings = ensureNonNullable(plugin.settingsComponent);
    await settings.editAndSave((value) => {
      value.checkRunModes = {};
    });
    await vi.waitFor(() => {
      expect(kinds(plugin, 'Other.md')).toEqual(['misplaced-attachment']);
    });
    await settle();
    expect(plugin.pendingScanCount).toBe(0);
    expect(getAttachmentPlacement.mock.calls.filter(([call]) => call.notePath === 'Other.md')).toHaveLength(1);
    plugin.unload();
  });

  it('loads the frontmatter schemas again when their setting changes, and only then', async () => {
    const { plugin } = await fixture({ checkMode: CheckMode.Continuous });
    const refresh = vi.spyOn(FrontmatterSchemaComponent.prototype, 'refresh');
    const settings = ensureNonNullable(plugin.settingsComponent);
    await settings.editAndSave((value) => {
      value.frontmatterSchemas = ['Meta/note.schema.yaml'];
    });
    await settings.editAndSave((value) => {
      value.reportPath = 'Other report.md';
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    refresh.mockRestore();
    plugin.unload();
  });

  it('reads a saved group mode that is not one of the listed ones as unset', async () => {
    const { plugin } = await fixture({ checkMode: CheckMode.Continuous, checkRunModes: { syntax: 'Sometimes' } });
    expect(plugin.pluginSettings.checkRunModes).toEqual({});
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual(['syntax']);
    plugin.unload();
  });
});

describe('Stop check', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it('is offered only while a check runs, and stops it', async () => {
    const { plugin } = await fixture();
    const stopCommand = PluginHost.fromOriginalType2__(plugin).commands__.get('stop-check');
    expect(stopCommand?.checkCallback?.(true)).toBe(false);
    const syntaxCheck = vi.spyOn(SyntaxCheckComponent.prototype, 'check').mockReturnValue(new Promise<void>(noop));
    const pendingCheck = plugin.runCheck(VAULT_SCOPE);
    await vi.waitFor(() => {
      expect(stopCommand?.checkCallback?.(true)).toBe(true);
    });
    stopCommand?.checkCallback?.(false);
    await pendingCheck;
    expect(stopCommand?.checkCallback?.(true)).toBe(false);
    expect(plugin.lastCheck).toBeNull();
    syntaxCheck.mockRestore();
    plugin.unload();
  });
});

describe('Forget kept syntax results', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it.each([
    { data: ON_DEMAND_DATA, expected: 'the next check reads every note', mode: 'on demand' },
    { data: { checkMode: CheckMode.Continuous }, expected: 'every note is read again now', mode: 'continuously' }
  ])('drops the kept results from its command when checking $mode, and says when every note is read again', async ({ data, expected }) => {
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    const forgetResults = vi.spyOn(SyntaxCheckComponent.prototype, 'forgetResults');
    const refresh = vi.spyOn(SyntaxCheckComponent.prototype, 'refresh');
    const { plugin } = await fixture(data);
    refresh.mockClear();
    PluginHost.fromOriginalType2__(plugin).commands__.get('forget-kept-syntax-results')?.checkCallback?.(false);
    await settle();
    expect(forgetResults).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
    expect(notice).toHaveBeenCalledWith(expect.stringContaining(expected));
    plugin.unload();
    notice.mockRestore();
    forgetResults.mockRestore();
    refresh.mockRestore();
  });
});

describe('Error check', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  const ALL_WARNINGS = Object.fromEntries(PROBLEM_CHECKS.map((check) => [check, ProblemSeverity.Warning]));

  it('runs from its command', async () => {
    const { plugin } = await fixture();
    const runErrorCheck = vi.spyOn(plugin, 'runErrorCheck').mockResolvedValue();
    PluginHost.fromOriginalType2__(plugin).commands__.get('check-vault-for-errors')?.checkCallback?.(false);
    await settle();
    expect(runErrorCheck).toHaveBeenCalledOnce();
    plugin.unload();
  });

  it('stops at the first note that lists an error, and opens the Problems view on it', async () => {
    const { plugin } = await fixture();
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    await plugin.runErrorCheck();
    expect(plugin.lastCheck?.firstError?.row.sourcePath).toBe('Folder/Broken.md');
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual([]);
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('First error, in Folder/Broken.md: '));
    plugin.unload();
  });

  it('goes on past notes with no error to the names, and skips the web addresses', async () => {
    const { plugin } = await fixture({ ...ON_DEMAND_DATA, checkSeverities: { ...ALL_WARNINGS, 'incompatible-path': ProblemSeverity.Error }, isExternalUrlCheckEnabled: true });
    await plugin.runErrorCheck();
    expect(plugin.lastCheck?.firstError?.pathViolation).toBeDefined();
    expect(kinds(plugin, 'Folder/Syntax.md')).toEqual(['syntax']);
    expect(webTransport).not.toHaveBeenCalled();
    plugin.unload();
  });

  it('says so when no problem is an error, and does nothing while another check runs', async () => {
    const { plugin } = await fixture({ ...ON_DEMAND_DATA, checkSeverities: ALL_WARNINGS });
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    await plugin.runErrorCheck();
    expect(plugin.lastCheck).toMatchObject({ firstError: null, scope: VAULT_SCOPE });
    expect(notice).toHaveBeenCalledWith('No errors found.');
    const first = plugin.runCheck(VAULT_SCOPE);
    await plugin.runErrorCheck();
    expect(notice).toHaveBeenCalledWith('A check is already running.');
    await first;
    plugin.unload();
  });

  it('finds an error a misplaced attachment reports once the notes are published', async () => {
    const { app, caches, plugin } = await fixture({ ...ON_DEMAND_DATA, checkSeverities: { ...ALL_WARNINGS, 'misplaced-attachment': ProblemSeverity.Error } });
    await app.vault.create('Image.png', '');
    caches.set('Other.md', linkCache('Image.png'));
    getAttachmentPlacement.mockResolvedValue({ isInProperFolder: false, properAttachmentFolderPath: 'Attachments' });
    await plugin.runErrorCheck();
    expect(plugin.lastCheck?.firstError?.misplacedAttachment).toBeDefined();
    plugin.unload();
  });
});
