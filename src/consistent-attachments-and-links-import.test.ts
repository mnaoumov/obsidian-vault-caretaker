import type { PluginEventMap } from '@mnaoumov/obsidian-lib/plugin/plugin-event-source';
import type {
  Notice,
  App as ObsidianApp,
  Stat
} from 'obsidian';

import { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import { PathCompatibilityPlatform } from '@mnaoumov/obsidian-lib/path-compatibility';
import { AsyncEvents } from '@mnaoumov/typescript-lib/async-events';
import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  getConsistentAttachmentsAndLinksDataPath,
  mapConsistentAttachmentsAndLinksSettings,
  readConsistentAttachmentsAndLinksData
} from './consistent-attachments-and-links-import.ts';
import { ConsistentAttachmentsAndLinksSettingsImporter } from './consistent-attachments-and-links-settings-importer.ts';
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

describe('ConsistentAttachmentsAndLinksSettingsImporter', () => {
  interface Fixture {
    readonly app: ObsidianApp;
    readonly getTexts: () => string[];
    readonly importer: ConsistentAttachmentsAndLinksSettingsImporter;
    readonly notices: PluginNoticeComponent;
    readonly saved: unknown[];
    readonly settingsComponent: PluginSettingsComponent;
  }

  async function fixture(sourceData: null | string, ownData: unknown = {}): Promise<Fixture> {
    const app = App.createConfigured__().asOriginalType__();
    if (sourceData !== null) {
      await app.vault.adapter.mkdir(`${app.vault.configDir}/plugins/consistent-attachments-and-links`);
      await app.vault.adapter.write(getConsistentAttachmentsAndLinksDataPath(app.vault.configDir), sourceData);
    }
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
    saved.length = 0;
    const notices = new PluginNoticeComponent({ app, pluginName: 'Vault Caretaker' });
    const show = vi.spyOn(notices, 'showNotice');
    return {
      app,
      // A fragment is emptied into the notice, so its text is read from the notice that shows it.
      getTexts: (): string[] => show.mock.results.map((result) => castTo<Notice>(result.value).messageEl.textContent),
      importer: new ConsistentAttachmentsAndLinksSettingsImporter({ app, pluginNoticeComponent: notices, settingsComponent }),
      notices,
      saved,
      settingsComponent
    };
  }

  it('writes the mapped settings, keeps the others and names what cannot carry over', async () => {
    const { getTexts, importer, notices, saved, settingsComponent } = await fixture(JSON.stringify({ ...FULL_DATA, includePaths: ['Notes'] }), { isAutoRepairEnabled: false });
    await importer.importSettings();
    expect(settingsComponent.settings.reportPath).toBe('Reports/consistency.md');
    expect(settingsComponent.settings.ignoredPaths).toEqual(['Archive', 'Templates/**/*.md']);
    expect(settingsComponent.settings.shouldUseGitHistory).toBe(false);
    expect(settingsComponent.settings.isAutoRepairEnabled).toBe(false);
    expect(saved).toHaveLength(1);
    expect(getTexts()).toHaveLength(1);
    expect(getTexts()[0]).toContain('Imported 19 setting(s) from Consistent Attachments and Links.');
    expect(getTexts()[0]).toContain('Not imported:Include paths:');
    notices.unload();
  });

  it('lists nothing as not imported when every setting carries over', async () => {
    const { getTexts, importer, notices } = await fixture('{"shouldCommitBulkOperations":true}');
    await importer.importSettings();
    expect(getTexts()[0]).toContain('Imported 1 setting(s) from Consistent Attachments and Links.');
    expect(getTexts()[0]).not.toContain('Not imported');
    notices.unload();
  });

  it('saves nothing when that plugin has no settings file in this vault', async () => {
    const { getTexts, importer, notices, saved } = await fixture(null);
    await importer.importSettings();
    expect(getTexts()[0]).toContain('Nothing imported: this vault has no settings of Consistent Attachments and Links.');
    expect(saved).toEqual([]);
    notices.unload();
  });

  it('does not take a locked file for a missing one, and saves nothing', async () => {
    const { app, getTexts, importer, notices, saved } = await fixture('{"shouldCommitBulkOperations":true}');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(noop);
    vi.spyOn(app.vault.adapter, 'exists').mockResolvedValue(false);
    vi.spyOn(app.vault.adapter, 'stat').mockRejectedValue(new Error('EBUSY: resource busy or locked'));
    await importer.importSettings();
    expect(getTexts()[0]).toContain('Nothing imported: could not read .obsidian/plugins/consistent-attachments-and-links/data.json. Try again.');
    expect(consoleError).toHaveBeenCalledOnce();
    expect(saved).toEqual([]);
    consoleError.mockRestore();
    notices.unload();
  });

  it('drops the answer to the import offer that 3.4.0 saved, and keeps the other settings', async () => {
    const { notices, saved, settingsComponent } = await fixture(null, { ignoredPaths: ['Archive'], isConsistentAttachmentsAndLinksImportAnswered: true });
    await settingsComponent.editAndSave((settings) => {
      settings.isAutoRepairEnabled = false;
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ ignoredPaths: ['Archive'], isAutoRepairEnabled: false });
    expect(saved[0]).not.toHaveProperty('isConsistentAttachmentsAndLinksImportAnswered');
    notices.unload();
  });
});
