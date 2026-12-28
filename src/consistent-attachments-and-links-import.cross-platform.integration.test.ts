import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Consistent Attachments and Links settings import', () => {
  it('leaves a seeded data.json alone at a start, and the command carries its settings over', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const pluginId = 'vault-caretaker';
        function getSettingsComponent(): NonNullable<Plugin['settingsComponent']> {
          const component = (app.plugins.getPlugin(pluginId) as null | Plugin)?.settingsComponent;
          if (!component) {
            throw new Error('Plugin not loaded');
          }
          return component;
        }
        function findNoticeText(): string {
          return [...document.querySelectorAll('.notice')].map((notice) => notice.textContent).find((text) => text.includes('Consistent Attachments and Links')) ?? '';
        }
        const folder = `${app.vault.configDir}/plugins/consistent-attachments-and-links`;
        const dataPath = `${folder}/data.json`;
        const wasFolderPresent = await app.vault.adapter.exists(folder);
        const savedSettings = await getSettingsComponent().exportToJson();
        try {
          if (!wasFolderPresent) {
            await app.vault.adapter.mkdir(folder);
          }
          await app.vault.adapter.write(
            dataPath,
            JSON.stringify({
              consistencyReportFile: 'Reports/consistency.md',
              excludePaths: ['Archive', String.raw`/consistency\-report\.md$/`, String.raw`/.+\.tldraw\.md$/`],
              includePaths: ['Notes'],
              proposedRenameDeleteSettings: { shouldUpdateLinks: true },
              shouldEnsurePathCompatibilityOnEveryPlatform: true,
              shouldUseGitHistoryForBrokenLinks: false,
              treatAsAttachmentExtensions: ['.excalidraw.md', '.canvas.md']
            })
          );
          await app.plugins.disablePlugin(pluginId);
          await app.plugins.enablePlugin(pluginId);
          // The start is over once its scans are; a notice shown at the start would be up by then.
          await waitUntil({ predicate: () => (app.plugins.getPlugin(pluginId) as null | Plugin)?.pendingScanCount === 0, timeoutInMilliseconds: 8000 });
          const startText = findNoticeText();
          const settingsComponent = getSettingsComponent();
          const reportPathAfterStart = settingsComponent.settings.reportPath;
          app.commands.executeCommandById(`${pluginId}:import-consistent-attachments-and-links-settings`);
          await waitUntil({ predicate: () => findNoticeText() !== '', timeoutInMilliseconds: 8000 });
          const importText = findNoticeText();
          const { ignoredPaths, reportPath, shouldCheckEveryPlatform, shouldUseGitHistory, treatAsAttachmentExtensions } = settingsComponent.settings;
          const oldDataAfter = JSON.parse(await app.vault.adapter.read(dataPath)) as Record<string, unknown>;
          return {
            ignoredPaths: [...ignoredPaths],
            importText,
            oldDataKeptHandover: 'proposedRenameDeleteSettings' in oldDataAfter,
            reportPath,
            reportPathAfterStart,
            shouldCheckEveryPlatform,
            shouldUseGitHistory,
            startText,
            treatAsAttachmentExtensions: [...treatAsAttachmentExtensions]
          };
        } finally {
          await getSettingsComponent().importFromJson(savedSettings);
          await (wasFolderPresent ? app.vault.adapter.remove(dataPath) : app.vault.adapter.rmdir(folder, true));
        }
      }
    });
    expect(result.startText).toBe('');
    expect(result.reportPathAfterStart).not.toBe('Reports/consistency.md');
    expect(result.importText).toContain('setting(s) from Consistent Attachments and Links.');
    expect(result.importText).toContain('Include paths');
    expect(result.importText).not.toContain('Exclude paths');
    expect(result.reportPath).toBe('Reports/consistency.md');
    expect(result.ignoredPaths).toEqual(['Archive', String.raw`/consistency\-report\.md$/`, String.raw`/.+\.tldraw\.md$/`]);
    expect(result.shouldCheckEveryPlatform).toBe(true);
    expect(result.shouldUseGitHistory).toBe(false);
    expect(result.treatAsAttachmentExtensions).toEqual(['.excalidraw.md', '.canvas.md']);
    expect(result.oldDataKeptHandover).toBe(true);
  });
});
