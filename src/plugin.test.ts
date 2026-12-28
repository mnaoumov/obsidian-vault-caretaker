import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  CachedMetadata,
  Notice,
  PluginManifest,
  Reference
} from 'obsidian';

import { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import { LocalDataStore } from '@mnaoumov/obsidian-lib/data-stores/local-data-store';
import {
  PATH_COMPATIBILITY_PLATFORMS,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { Plugin as ObsidianPlugin } from 'obsidian';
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

import type { IncompatiblePathReviewParams } from './incompatible-path-fixer.ts';
import type { LinkProblem } from './link-model.ts';
import type { SyntaxResultCache } from './syntax-result-cache.ts';

import { BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS } from './broken-link-notice-component.ts';
import { CheckMode } from './plugin-settings.ts';
import { Plugin } from './plugin.ts';
import { SYNTAX_RESULT_STORE_ID } from './syntax-result-cache.ts';

const reviewModal = vi.hoisted(() => ({
  answer: (_params: IncompatiblePathReviewParams): Promise<null | ReadonlySet<string>> => Promise.resolve(null)
}));

vi.mock('./incompatible-path-review-modal.ts', () => ({
  showIncompatiblePathReviewModal: (params: IncompatiblePathReviewParams): Promise<null | ReadonlySet<string>> => reviewModal.answer(params)
}));

interface SyntaxResultCacheOpener {
  readonly openSyntaxResultCache: () => Promise<SyntaxResultCache>;
}

describe('VaultCaretaker', () => {
  it('keeps the syntax results in this vault\'s own store, and closes the store when it cannot be read', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '1.2.3' };
    const plugin = new Plugin(app, manifest);
    const close = vi.fn();
    const entries = vi.fn<() => Promise<[string, unknown][]>>().mockResolvedValue([]);
    const open = vi.spyOn(LocalDataStore, 'open').mockResolvedValue(castTo<LocalDataStore>({ close, commit: vi.fn(), entries }));
    const opener = castTo<SyntaxResultCacheOpener>(plugin);
    const cache = await opener.openSyntaxResultCache();
    expect(open).toHaveBeenCalledWith({ pluginId: 'vault-caretaker', storeId: SYNTAX_RESULT_STORE_ID, vaultId: app.appId });
    cache.close();
    expect(close).toHaveBeenCalledOnce();
    entries.mockRejectedValueOnce(new Error('The store is closed'));
    await expect(opener.openSyntaxResultCache()).rejects.toThrow('The store is closed');
    expect(close).toHaveBeenCalledTimes(2);
    open.mockRestore();
  });

  it('loads ignore settings, opens a registered sidebar from command and ribbon, and tolerates no available leaf', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '0.0.0' };
    const plugin = new Plugin(app, manifest);
    expect(plugin.linkEngine?.getAllProblems() ?? []).toEqual([]);
    expect(plugin.pendingScanCount).toBe(0);
    expect(plugin.pendingLinkChangeCount).toBe(0);
    vi.spyOn(plugin, 'loadData').mockResolvedValue({ ignoredPaths: ['Folder/**'] });
    const ribbon = vi.spyOn(plugin, 'addRibbonIcon');
    await plugin.onload();
    expect(plugin.pendingScanCount).toBeGreaterThanOrEqual(0);
    expect(plugin.pendingLinkChangeCount).toBe(0);
    expect(plugin.pluginSettings.ignoredPaths).toEqual(['Folder/**']);
    expect(plugin.linkEngine?.getAllProblems() ?? []).toEqual([]);
    const command = ensureNonNullable(PluginHost.fromOriginalType2__(plugin).commands__.get('open-problems'));
    command.callback?.();
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
    expect(app.workspace.getLeavesOfType('vault-caretaker-problems')).toHaveLength(1);
    ensureNonNullable(ribbon.mock.calls[0])[2](new MouseEvent('click'));
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
    expect(app.workspace.getLeavesOfType('vault-caretaker-problems')).toHaveLength(1);
    vi.spyOn(app.workspace, 'getLeavesOfType').mockReturnValue([]);
    vi.spyOn(app.workspace, 'getRightLeaf').mockReturnValue(null);
    command.callback?.();
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
    await app.vault.create('New.md', '');
    await app.vault.create('Source.md', '[[Old]]');
    const position = { end: { col: 7, line: 0, offset: 7 }, start: { col: 0, line: 0, offset: 0 } };
    const problem: LinkProblem = { cause: { kind: 'rename', oldPath: 'Old.md', path: 'New.md' }, message: 'Missing', row: { id: 'old', key: null, kind: 'link', link: 'Old', position, sourcePath: 'Source.md', target: null, targetPath: null }, status: 'new' };
    const fixes = await plugin.problemFixes?.getFixes(problem);
    expect(fixes?.some((fix) => fix.label.startsWith('Use New.md'))).toBe(true);
    // A problem the disk contradicts offers nothing, and its note is judged again.
    const checkLinks = vi.spyOn(ensureNonNullable(plugin.linkEngine), 'checkLinks');
    expect(await plugin.problemFixes?.getFixes({ ...problem, row: { ...problem.row, link: 'Other' } })).toEqual([]);
    expect(checkLinks).toHaveBeenCalledWith(['Source.md']);
    expect(await plugin.problemFixes?.getFixes({ ...problem, row: { ...problem.row, sourcePath: 'Gone.md' } })).toEqual([]);
    expect(checkLinks).toHaveBeenCalledOnce();
    plugin.unload();
  });
  it('imports the settings of Vault Problems when it has none of its own, and says so', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const legacyFolder = `${app.vault.configDir}/plugins/vault-problems`;
    await app.vault.adapter.mkdir(legacyFolder);
    await app.vault.adapter.write(`${legacyFolder}/data.json`, JSON.stringify({ ignoredPaths: ['Imported/**'] }));
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '0.0.0' };
    const plugin = new Plugin(app, manifest);
    vi.spyOn(plugin, 'loadData').mockResolvedValue(undefined);
    vi.spyOn(plugin, 'saveData').mockResolvedValue();
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    await plugin.onload();
    expect(plugin.pluginSettings.ignoredPaths).toEqual(['Imported/**']);
    // A fragment is emptied into the notice, so its text is read from the notice that shows it.
    const texts = notice.mock.results.map((result) => castTo<Notice>(result.value).messageEl.textContent);
    expect(texts.some((text) => text.includes(`Imported the settings of Vault Problems from ${legacyFolder}/data.json. That plugin can now be uninstalled.`))).toBe(true);
    notice.mockRestore();
    plugin.unload();
  });

  it('imports the settings of Consistent Attachments and Links only when its command runs', async () => {
    const mockApp = App.createConfigured__();
    const app = mockApp.asOriginalType__();
    const sourceFolder = `${app.vault.configDir}/plugins/consistent-attachments-and-links`;
    await app.vault.adapter.mkdir(sourceFolder);
    await app.vault.adapter.write(`${sourceFolder}/data.json`, JSON.stringify({ consistencyReportFile: 'Reports/consistency.md' }));
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '0.0.0' };
    const plugin = new Plugin(app, manifest);
    vi.spyOn(plugin, 'loadData').mockResolvedValue({});
    vi.spyOn(plugin, 'saveData').mockResolvedValue();
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    function getTexts(): string[] {
      return notice.mock.results.map((result) => castTo<Notice>(result.value).messageEl.textContent);
    }
    await plugin.onload();
    mockApp.workspace.setLayoutReady__();
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
    expect(getTexts().filter((text) => text.includes('Consistent Attachments and Links'))).toEqual([]);
    expect(plugin.pluginSettings.reportPath).toBe('problems-report.md');

    PluginHost.fromOriginalType2__(plugin).commands__.get('import-consistent-attachments-and-links-settings')?.checkCallback?.(false);
    await vi.waitFor(() => {
      expect(getTexts().some((text) => text.includes('Imported 1 setting(s) from Consistent Attachments and Links.'))).toBe(true);
    });
    expect(plugin.pluginSettings.reportPath).toBe('Reports/consistency.md');
    notice.mockRestore();
    plugin.unload();
  });

  it.each([
    { checkMode: CheckMode.Continuous, expectedNoticeCount: 1 },
    { checkMode: CheckMode.OnDemand, expectedNoticeCount: 0 }
  ])('starts $expectedNoticeCount indexing notice(s) when the check mode is $checkMode', async ({ checkMode, expectedNoticeCount }) => {
    const showNoticeAfterDelay = vi.spyOn(PluginNoticeComponent.prototype, 'showNoticeAfterDelay');
    const app = App.createConfigured__();
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '0.0.0' };
    const plugin = new Plugin(app.asOriginalType__(), manifest);
    vi.spyOn(plugin, 'loadData').mockResolvedValue({ checkMode });
    await plugin.onload();
    app.workspace.setLayoutReady__();
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
    expect(showNoticeAfterDelay).toHaveBeenCalledTimes(expectedNoticeCount);
    showNoticeAfterDelay.mockRestore();
    plugin.unload();
  });

  it('extends the Obsidian Plugin class', () => {
    expect(Plugin.prototype).toBeInstanceOf(ObsidianPlugin);
  });

  // The plugin's own `onload` runs here, so this proves that the base class registers the commands for this repository.
  it('registers the Report a bug, Request a feature and Start a discussion commands', async () => {
    const manifest: PluginManifest = {
      author: 'test',
      description: 'test',
      id: 'test-plugin',
      minAppVersion: '0.0.0',
      name: 'Test Plugin',
      version: '0.0.0'
    };
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    await plugin.onload();
    expect(PluginHost.fromOriginalType2__(plugin).commands__.has('report-bug')).toBe(true);
    expect(PluginHost.fromOriginalType2__(plugin).commands__.has('request-feature')).toBe(true);
    expect(PluginHost.fromOriginalType2__(plugin).commands__.has('start-discussion')).toBe(true);
    expect(PluginHost.fromOriginalType2__(plugin).commands__.has('sample')).toBe(false);
    expect(PluginHost.fromOriginalType2__(plugin).commands__.has('sample-editor')).toBe(false);
    plugin.unload();
  });

  it('fixes incompatible paths after the review, keeps a path for good, and commits bulk fixes through one runner', async () => {
    const app = App.createConfigured__().asOriginalType__();
    // Obsidian's adapter keeps each name as stored on disk here; the mock has no such index.
    Object.assign(app.vault.adapter, { files: {} });
    await app.vault.create('a?b.md', '');
    await app.vault.create('N.md', 'a');
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '0.0.0' };
    const plugin = new Plugin(app, manifest);
    vi.spyOn(plugin, 'loadData').mockResolvedValue({ pathCompatibilityPlatforms: [PathCompatibilityPlatform.Windows] });
    vi.spyOn(plugin, 'saveData').mockResolvedValue();
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    await plugin.onload();
    expect(PluginHost.fromOriginalType2__(plugin).commands__.has('fix-incompatible-paths')).toBe(true);

    reviewModal.answer = async (params): Promise<null | ReadonlySet<string>> => {
      await params.keepPath('a?b.md');
      await params.keepPath('a?b.md');
      return null;
    };
    const command = ensureNonNullable(PluginHost.fromOriginalType2__(plugin).commands__.get('fix-incompatible-paths'));
    command.callback?.();
    command.checkCallback?.(false);
    await vi.waitFor(() => {
      expect(plugin.pluginSettings.pathCompatibilityExcludePaths).toEqual([String.raw`a\?b.md`]);
    });

    await plugin.settingsComponent?.editAndSave((settings) => {
      settings.pathCompatibilityExcludePaths = [];
    });
    reviewModal.answer = (params): Promise<ReadonlySet<string>> => Promise.resolve(new Set(params.entries.map((entry) => entry.path)));
    await plugin.fixIncompatiblePaths();
    expect(app.vault.getFileByPath('a-b.md')).not.toBeNull();
    expect(notice).toHaveBeenCalledWith('Repaired 1 incompatible path(s).');

    reviewModal.answer = (): Promise<null> => Promise.reject(new Error('Review failed'));
    await app.vault.create('c?d.md', '');
    await plugin.fixIncompatiblePaths();
    expect(notice).toHaveBeenCalledWith('Error: Review failed');

    await plugin.problemFixes?.applyPlan({ edits: [{ after: 'b', before: 'a', path: 'N.md' }], fixes: [{ label: 'Fix', problem: castTo({}) }], moves: [], normalizations: [], pluginRemovals: [], renames: [] });
    expect(await app.vault.read(ensureNonNullable(app.vault.getFileByPath('N.md')))).toBe('b');
    plugin.unload();
  });

  it('resolves the path rules and judges notes with a listed ending as attachments', async () => {
    const app = App.createConfigured__().asOriginalType__();
    // Obsidian's adapter keeps each name as stored on disk here; the mock has no such index.
    Object.assign(app.vault.adapter, { files: {} });
    await app.vault.createFolder('Elsewhere');
    const drawing = await app.vault.create('Elsewhere/Drawing.md', '');
    const note = await app.vault.create('Note.md', '');
    const cache: CachedMetadata = { embeds: [{ link: 'Elsewhere/Drawing', original: '![[Elsewhere/Drawing]]', position: { end: { col: 22, line: 0, offset: 22 }, start: { col: 0, line: 0, offset: 0 } } }] };
    vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => file === note ? cache : {});
    vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation(() => drawing);
    app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '0.0.0' };
    const plugin = new Plugin(app, manifest);
    const remembered = 9999;
    vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
      callback();
    });
    vi.spyOn(plugin, 'loadData').mockResolvedValue({ pathCompatibilityPlatforms: [PathCompatibilityPlatform.Windows], rememberedWindowsVaultRootPathLength: remembered, treatAsAttachmentExtensions: ['.md'] });
    vi.spyOn(plugin, 'saveData').mockResolvedValue();
    await plugin.onload();
    plugin.linkEngine?.initialize();
    plugin.linkEngine?.update({ kind: 'changed', path: note.path });
    await vi.waitFor(() => {
      expect((plugin.linkEngine?.getAllProblems() ?? []).map((problem) => problem.misplacedAttachment?.attachmentPath)).toContain('Elsewhere/Drawing.md');
    });
    expect(plugin.pluginSettings.rememberedWindowsVaultRootPathLength).toBe(remembered);
    expect(plugin.getPathRepairScope().maxVaultRootPathLength).toBe(remembered);
    const settingsComponent = ensureNonNullable(plugin.settingsComponent);
    await settingsComponent.setProperty('pathCompatibilityPlatforms', [PathCompatibilityPlatform.Linux]);
    expect(plugin.getPathRepairScope().maxVaultRootPathLength).toBeLessThan(remembered);
    await settingsComponent.setProperty('shouldCheckEveryPlatform', true);
    expect(plugin.getPathRepairScope().platforms).toHaveLength(PATH_COMPATIBILITY_PLATFORMS.length);
    expect(plugin.getPathRepairScope().maxVaultRootPathLength).toBe(remembered);
    const typedLength = 50;
    await settingsComponent.setProperty('maxVaultRootPathLength', typedLength);
    expect(plugin.getPathRepairScope().maxVaultRootPathLength).toBe(typedLength);
    plugin.unload();
  });

  it('shows a plugin-owned notice naming newly broken links', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const source = await app.vault.create('Source.md', '---\nrelated: "[[Target]]"\n---\n');
    const target = await app.vault.create('Target.md', '');
    const cache: CachedMetadata = { frontmatterLinks: [{ key: 'related', link: 'Target', original: '[[Target]]' }] };
    vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => file === source ? cache : {});
    vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation(() => app.vault.getFileByPath(target.path));
    app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
    const manifest: PluginManifest = {
      author: 'test',
      description: 'test',
      id: 'test-plugin',
      minAppVersion: '0.0.0',
      name: 'Test Plugin',
      version: '0.0.0'
    };
    const plugin = new Plugin(app, manifest);
    await plugin.onload();
    const notice = vi.spyOn(PluginNoticeComponent.prototype, 'showNotice');
    plugin.linkEngine?.initialize();
    await app.fileManager.trashFile(target);
    vi.useFakeTimers();
    try {
      plugin.linkEngine?.update({ kind: 'delete', path: target.path });
      // The notice waits for the engine to be quiet, then reads the note and the target again.
      expect(notice).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS);
    } finally {
      vi.useRealTimers();
    }
    expect(notice).toHaveBeenCalledWith('1 link(s) just broke: Target');
    plugin.unload();
  });
});
