import type { PluginEventMap } from '@mnaoumov/obsidian-lib/plugin/plugin-event-source';
import type {
  App as ObsidianApp,
  Stat
} from 'obsidian';
import type { MockInstance } from 'vitest';

import { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import { PathCompatibilityPlatform } from '@mnaoumov/obsidian-lib/path-compatibility';
import { AsyncEvents } from '@mnaoumov/typescript-lib/async-events';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { ConsistentAttachmentsAndLinksImportComponent } from './consistent-attachments-and-links-import-component.ts';
import {
  getConsistentAttachmentsAndLinksDataPath,
  mapConsistentAttachmentsAndLinksSettings,
  readConsistentAttachmentsAndLinksData
} from './consistent-attachments-and-links-import.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import { PluginSettingsComponent } from './plugin-settings-component.ts';

const FULL_DATA = {
  consistencyReportFile: 'Reports/consistency.md',
  excludePaths: ['Archive', 'Templates/**/*.md'],
  externalAttachmentLinkMode: ExternalAttachmentLinkMode.ReportUnowned,
  folderNoteFileNames: ['README.md'],
  forbiddenCharacterReplacement: '_',
  forbiddenCharacterReplacements: [':= -'],
  includePaths: [],
  isCustomAttachmentLocationSuggestionDeclined: true,
  maxVaultRootPathLength: 120,
  pathCompatibilityExcludePaths: ['Calibre'],
  proposedCollectSettings: { attachmentUnitFolderPaths: ['x'] },
  proposedRenameDeleteSettings: { shouldUpdateLinks: true },
  rememberedWindowsVaultRootPathLength: 40,
  sharedAttachmentPaths: ['Shared'],
  shouldAddOriginalNameAsAlias: false,
  shouldCommitBulkOperations: true,
  shouldCreateNoteToPreserveOriginalName: true,
  shouldEnsurePathCompatibilityOnAndroid: true,
  shouldEnsurePathCompatibilityOnEveryPlatform: false,
  shouldEnsurePathCompatibilityOnIos: false,
  shouldEnsurePathCompatibilityOnLinux: false,
  shouldEnsurePathCompatibilityOnMacOs: false,
  shouldEnsurePathCompatibilityOnWindows: true,
  shouldNormalizeUnicodeNames: false,
  shouldShowBackupWarning: false,
  shouldUseGitHistoryForBrokenLinks: false,
  sidecarNoteNamePattern: '{{basename}}.md',
  treatAsAttachmentExtensions: ['.excalidraw.md', '.canvas.md']
};

describe('mapConsistentAttachmentsAndLinksSettings', () => {
  it('maps every setting to its Vault Caretaker name, and leaves the pending handovers out', () => {
    const { settings, unsupported } = mapConsistentAttachmentsAndLinksSettings(FULL_DATA, PathCompatibilityPlatform.Linux);
    expect(settings).toEqual({
      externalAttachmentLinkMode: ExternalAttachmentLinkMode.ReportUnowned,
      folderNoteFileNames: ['README.md'],
      forbiddenCharacterReplacement: '_',
      forbiddenCharacterReplacements: [':= -'],
      ignoredPaths: ['Archive', 'Templates/**/*.md'],
      maxVaultRootPathLength: 120,
      pathCompatibilityExcludePaths: ['Calibre'],
      pathCompatibilityPlatforms: [PathCompatibilityPlatform.Windows, PathCompatibilityPlatform.Android],
      rememberedWindowsVaultRootPathLength: 40,
      reportPath: 'Reports/consistency.md',
      sharedAttachmentPaths: ['Shared'],
      shouldAddOriginalNameAsAlias: false,
      shouldCheckEveryPlatform: false,
      shouldCommitBulkOperations: true,
      shouldCreateNoteToPreserveOriginalName: true,
      shouldNormalizeUnicodeNames: false,
      shouldUseGitHistory: false,
      sidecarNoteNamePattern: '{{basename}}.md',
      treatAsAttachmentExtensions: ['.excalidraw.md', '.canvas.md']
    });
    expect(unsupported).toEqual([]);
  });

  it('reports Include paths instead of dropping them', () => {
    const { settings, unsupported } = mapConsistentAttachmentsAndLinksSettings({ includePaths: ['Notes', 'Daily'] });
    expect(settings).toEqual({});
    expect(unsupported).toHaveLength(1);
    expect(unsupported[0]?.name).toBe('Include paths');
    expect(unsupported[0]?.reason).toContain('Notes, Daily');
  });

  it('carries exclude paths over as written, and converts the keys exclude paths replaced', () => {
    const { settings, unsupported } = mapConsistentAttachmentsAndLinksSettings({
      excludePaths: ['Plain', '/^Temp/i', String.raw`Literal\*`, 'Class[ab]', String.raw`/consistency\-report\.md$/`, String.raw`/.+\.tldraw\.md$/`, ''],
      ignoreFiles: [String.raw`\.tmp`],
      ignoreFolders: ['Old folder', 'Star*folder']
    });
    expect(settings.ignoredPaths).toEqual([
      'Plain',
      '/^Temp/i',
      String.raw`Literal\*`,
      'Class[ab]',
      String.raw`/consistency\-report\.md$/`,
      String.raw`/.+\.tldraw\.md$/`,
      String.raw`/\.tmp$/`,
      'Old folder',
      String.raw`Star\*folder`
    ]);
    expect(unsupported).toEqual([]);
  });

  it('reports only the exclude entries that do not compile', () => {
    const { settings, unsupported } = mapConsistentAttachmentsAndLinksSettings({ excludePaths: ['Plain', '/(/', 'Bad['] });
    expect(settings.ignoredPaths).toEqual(['Plain']);
    expect(unsupported).toHaveLength(1);
    expect(unsupported[0]?.name).toBe('Exclude paths');
    expect(unsupported[0]?.reason).toContain('/(/, Bad[');
  });

  it('keeps the Vault Caretaker folder note defaults over an empty list, which is the other plugin\'s default', () => {
    expect(mapConsistentAttachmentsAndLinksSettings({ folderNoteFileNames: [] }).settings).toEqual({});
  });

  it('turns an unsaved platform toggle on for the running platform only, as the other plugin does', () => {
    const { settings } = mapConsistentAttachmentsAndLinksSettings({ shouldEnsurePathCompatibilityOnAndroid: true }, PathCompatibilityPlatform.Windows);
    expect(settings.pathCompatibilityPlatforms).toEqual([PathCompatibilityPlatform.Windows, PathCompatibilityPlatform.Android]);
    expect(mapConsistentAttachmentsAndLinksSettings({}, PathCompatibilityPlatform.Windows).settings.pathCompatibilityPlatforms).toBeUndefined();
  });

  it('skips values of the wrong type and anything that is not an object', () => {
    expect(
      mapConsistentAttachmentsAndLinksSettings({
        excludePaths: 'Archive',
        externalAttachmentLinkMode: 'Sometimes',
        maxVaultRootPathLength: '120',
        shouldCommitBulkOperations: 'yes',
        treatAsAttachmentExtensions: [1]
      }).settings
    ).toEqual({});
    expect(mapConsistentAttachmentsAndLinksSettings(null)).toEqual({ settings: {}, unsupported: [] });
    expect(mapConsistentAttachmentsAndLinksSettings([1])).toEqual({ settings: {}, unsupported: [] });
  });
});

describe('readConsistentAttachmentsAndLinksData', () => {
  const path = getConsistentAttachmentsAndLinksDataPath('.obsidian');

  function adapter(files: ReadonlyMap<string, string>): Parameters<typeof readConsistentAttachmentsAndLinksData>[0] {
    return {
      read: async (filePath: string): Promise<string> => {
        await noopAsync();
        return files.get(filePath) ?? '';
      },
      stat: async (filePath: string): Promise<null | Stat> => {
        await noopAsync();
        const text = files.get(filePath);
        return text === undefined ? null : { ctime: 0, mtime: 0, size: text.length, type: 'file' };
      }
    };
  }

  it('reads the other plugin data file', async () => {
    expect(path).toBe('.obsidian/plugins/consistent-attachments-and-links/data.json');
    await expect(readConsistentAttachmentsAndLinksData(adapter(new Map([[path, '{"a":1}']])), '.obsidian')).resolves.toEqual({ a: 1 });
  });

  it('answers null for a missing file, broken JSON or a value that is not an object', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    await expect(readConsistentAttachmentsAndLinksData(adapter(new Map()), '.obsidian')).resolves.toBeNull();
    await expect(readConsistentAttachmentsAndLinksData(adapter(new Map([[path, '{']])), '.obsidian')).resolves.toBeNull();
    await expect(readConsistentAttachmentsAndLinksData(adapter(new Map([[path, '[]']])), '.obsidian')).resolves.toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('ConsistentAttachmentsAndLinksImportComponent', () => {
  interface Fixture {
    readonly app: ObsidianApp;
    readonly component: ConsistentAttachmentsAndLinksImportComponent;
    readonly notices: PluginNoticeComponent;
    readonly ready: () => void;
    readonly saved: unknown[];
    readonly settingsComponent: PluginSettingsComponent;
  }

  async function fixture(oldData: null | string, ownData: unknown = {}): Promise<Fixture> {
    const app = App.createConfigured__().asOriginalType__();
    if (oldData !== null) {
      await app.vault.adapter.mkdir(`${app.vault.configDir}/plugins/consistent-attachments-and-links`);
      await app.vault.adapter.write(getConsistentAttachmentsAndLinksDataPath(app.vault.configDir), oldData);
    }
    let ready: (() => void) | undefined;
    vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
      ready = callback;
    });
    const saved: unknown[] = [];
    const settingsComponent = new PluginSettingsComponent({
      dataHandler: {
        loadData: (): Promise<unknown> => Promise.resolve(ownData),
        saveData: async (data: unknown): Promise<void> => {
          await noopAsync();
          saved.push(structuredClone(data));
        }
      },
      pluginEventSource: new AsyncEvents<PluginEventMap>()
    });
    await settingsComponent.loadWithPromises();
    const notices = new PluginNoticeComponent({ app, pluginName: 'Vault Caretaker' });
    const component = new ConsistentAttachmentsAndLinksImportComponent({ app, pluginNoticeComponent: notices, settingsComponent });
    component.load();
    return {
      app,
      component,
      notices,
      ready: (): void => {
        ready?.();
      },
      saved,
      settingsComponent
    };
  }

  function messageOf(show: MockInstance<PluginNoticeComponent['showNotice']>, index: number): HTMLElement {
    const result = show.mock.results[index];
    if (result?.type !== 'return') {
      throw new Error(`No notice ${String(index)}`);
    }
    return result.value.messageEl;
  }

  async function clickButton(show: MockInstance<PluginNoticeComponent['showNotice']>, text: string): Promise<void> {
    const button = show.mock.calls[0]?.[1]?.buttons?.find((candidate) => candidate.text === text);
    if (!button) {
      throw new Error(`No ${text} button`);
    }
    await button.onClick();
  }

  it('offers the import at layout ready, and Import writes the mapped settings and remembers the answer', async () => {
    const { notices, ready, settingsComponent } = await fixture(JSON.stringify({ ...FULL_DATA, includePaths: ['Notes'] }));
    const show = vi.spyOn(notices, 'showNotice');
    ready();
    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledOnce();
    });
    expect(show.mock.calls[0]?.[1]).toMatchObject({ buttons: [{ isCta: true, text: 'Import' }, { text: 'Dismiss' }], shouldHideOnClick: false });
    const offer = messageOf(show, 0);
    const offerText = offer.textContent;
    expect(offerText).toContain('Consistent Attachments and Links');
    expect(offerText).toContain('19 setting(s) carry over.');
    expect(offerText).toContain('Include paths:');
    await clickButton(show, 'Import');
    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledTimes(2);
    });
    expect(messageOf(show, 1).textContent).toContain('Imported 19 setting(s)');
    expect(settingsComponent.settings.reportPath).toBe('Reports/consistency.md');
    expect(settingsComponent.settings.ignoredPaths).toEqual(['Archive', 'Templates/**/*.md']);
    expect(settingsComponent.settings.shouldUseGitHistory).toBe(false);
    expect(settingsComponent.settings.isConsistentAttachmentsAndLinksImportAnswered).toBe(true);
    notices.unload();
  });

  it('remembers Dismiss without importing anything', async () => {
    const { component, notices, settingsComponent } = await fixture(JSON.stringify(FULL_DATA));
    const show = vi.spyOn(notices, 'showNotice');
    await component.offer();
    await clickButton(show, 'Dismiss');
    await vi.waitFor(() => {
      expect(settingsComponent.settings.isConsistentAttachmentsAndLinksImportAnswered).toBe(true);
    });
    expect(settingsComponent.settings.reportPath).toBe('problems-report.md');
    await expect(component.offer()).resolves.toBeNull();
    notices.unload();
  });

  it('says nothing was imported when the file went away before Import', async () => {
    const { app, component, notices, settingsComponent } = await fixture('{"shouldCommitBulkOperations":true}');
    const show = vi.spyOn(notices, 'showNotice');
    await component.offer();
    await app.vault.adapter.remove(getConsistentAttachmentsAndLinksDataPath(app.vault.configDir));
    await clickButton(show, 'Import');
    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledTimes(2);
    });
    expect(messageOf(show, 1).textContent).toContain('Nothing imported');
    expect(settingsComponent.settings.shouldCommitBulkOperations).toBe(false);
    expect(settingsComponent.settings.isConsistentAttachmentsAndLinksImportAnswered).toBe(true);
    notices.unload();
  });

  it('does not take a locked file for a missing one: the offer fails, and a click on Import leaves the question open', async () => {
    const { app, component, notices, saved, settingsComponent } = await fixture('{"shouldCommitBulkOperations":true}');
    const show = vi.spyOn(notices, 'showNotice');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(noop);
    await component.offer();
    const savedCount = saved.length;
    vi.spyOn(app.vault.adapter, 'exists').mockResolvedValue(false);
    const stat = vi.spyOn(app.vault.adapter, 'stat').mockRejectedValue(new Error('EBUSY: resource busy or locked'));
    await expect(component.offer()).rejects.toThrow('EBUSY');
    await clickButton(show, 'Import');
    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledTimes(2);
    });
    expect(messageOf(show, 1).textContent).toContain('Could not import the settings of Consistent Attachments and Links. The import will be offered again');
    expect(consoleError).toHaveBeenCalledOnce();
    expect(settingsComponent.settings.isConsistentAttachmentsAndLinksImportAnswered).toBe(false);
    expect(saved).toHaveLength(savedCount);

    stat.mockRestore();
    await expect(component.offer()).resolves.not.toBeNull();
    consoleError.mockRestore();
    notices.unload();
  });

  it('offers nothing when the other plugin has no data or the offer was answered', async () => {
    const missing = await fixture(null);
    await expect(missing.component.offer()).resolves.toBeNull();
    await expect(missing.component.importSettings()).resolves.toBeNull();
    expect(missing.settingsComponent.settings.isConsistentAttachmentsAndLinksImportAnswered).toBe(true);
    missing.notices.unload();
    const answered = await fixture('{}', { isConsistentAttachmentsAndLinksImportAnswered: true });
    await expect(answered.component.offer()).resolves.toBeNull();
    answered.notices.unload();
  });
});
