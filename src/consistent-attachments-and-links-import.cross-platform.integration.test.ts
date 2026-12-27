import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Consistent Attachments and Links settings import', () => {
  it('offers the import of a seeded data.json, and Import carries its settings over', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const settingsComponent = plugin.settingsComponent;
        const importComponent = plugin.consistentAttachmentsAndLinksImportComponent;
        if (!settingsComponent || !importComponent) {
          throw new Error('Plugin not loaded');
        }
        const folder = `${app.vault.configDir}/plugins/consistent-attachments-and-links`;
        const dataPath = `${folder}/data.json`;
        const wasFolderPresent = await app.vault.adapter.exists(folder);
        const savedSettings = await settingsComponent.exportToJson();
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
          await settingsComponent.editAndSave((settings) => {
            settings.isConsistentAttachmentsAndLinksImportAnswered = false;
          });
          const notice = await importComponent.offer();
          const offerText = notice?.messageEl.textContent ?? '';
          [...(notice?.messageEl.querySelectorAll('button') ?? [])].find((buttonEl) => buttonEl.textContent === 'Import')?.click();
          await waitUntil({ predicate: () => settingsComponent.settings.isConsistentAttachmentsAndLinksImportAnswered, timeoutInMilliseconds: 8000 });
          const { ignoredPaths, reportPath, shouldCheckEveryPlatform, shouldUseGitHistory, treatAsAttachmentExtensions } = settingsComponent.settings;
          const oldDataAfter = JSON.parse(await app.vault.adapter.read(dataPath)) as Record<string, unknown>;
          const offeredAgain = await importComponent.offer();
          return {
            ignoredPaths: [...ignoredPaths],
            offeredAgain: offeredAgain !== null,
            offerText,
            oldDataKeptHandover: 'proposedRenameDeleteSettings' in oldDataAfter,
            reportPath,
            shouldCheckEveryPlatform,
            shouldUseGitHistory,
            treatAsAttachmentExtensions: [...treatAsAttachmentExtensions]
          };
        } finally {
          await settingsComponent.importFromJson(savedSettings);
          await (wasFolderPresent ? app.vault.adapter.remove(dataPath) : app.vault.adapter.rmdir(folder, true));
        }
      }
    });
    expect(result.offerText).toContain('Consistent Attachments and Links');
    expect(result.offerText).toContain('Include paths');
    expect(result.offerText).not.toContain('Exclude paths');
    expect(result.reportPath).toBe('Reports/consistency.md');
    expect(result.ignoredPaths).toEqual(['Archive', String.raw`/consistency\-report\.md$/`, String.raw`/.+\.tldraw\.md$/`]);
    expect(result.shouldCheckEveryPlatform).toBe(true);
    expect(result.shouldUseGitHistory).toBe(false);
    expect(result.treatAsAttachmentExtensions).toEqual(['.excalidraw.md', '.canvas.md']);
    expect(result.oldDataKeptHandover).toBe(true);
    expect(result.offeredAgain).toBe(false);
  });
});
