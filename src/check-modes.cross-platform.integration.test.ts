import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

describe('Check modes', () => {
  it('checks a folder on demand, follows only its problems, exports them, and scans again in continuous mode', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const settings = plugin.settingsComponent;
        if (!settings) {
          throw new Error('Missing settings');
        }
        async function setMode(mode: string): Promise<void> {
          await plugin.settingsComponent?.editAndSave((value) => {
            // The enum's value; the callback runs inside Obsidian, where nothing can be imported.
            Object.assign(value, { checkMode: mode });
          });
        }
        function getPaths(): string[] {
          return [...new Set((plugin.linkEngine?.getAllProblems() ?? []).map((problem) => problem.row.sourcePath))].filter((path) => path.startsWith('check-probe'));
        }
        const root = 'check-probe';
        const reportPath = plugin.pluginSettings.reportPath;
        try {
          await setMode('OnDemand');
          await app.vault.createFolder(root);
          await app.vault.createFolder(`${root}/inside`);
          const broken = await app.vault.create(`${root}/inside/Broken.md`, '[[check-probe-missing]]');
          const outside = await app.vault.create(`${root}/Outside.md`, '[[check-probe-absent]]');
          await waitUntil({ predicate: () => Boolean(app.metadataCache.getFileCache(broken)?.links && app.metadataCache.getFileCache(outside)?.links), timeoutInMilliseconds: 8000 });
          const unchecked = getPaths();
          await plugin.runCheck({ kind: 'folder', path: `${root}/inside` });
          const checked = getPaths();
          await plugin.exportProblems();
          const reportFile = app.vault.getFileByPath(reportPath);
          const report = reportFile ? await app.vault.read(reportFile) : '';
          await app.vault.modify(broken, 'Fixed');
          await waitUntil({ predicate: () => getPaths().length === 0, timeoutInMilliseconds: 8000 });
          await setMode('Continuous');
          await waitUntil({ predicate: () => getPaths().length > 0, timeoutInMilliseconds: 8000 });
          return { checked, continuous: getPaths(), report, unchecked };
        } finally {
          await setMode('Continuous');
          for (const path of [root, reportPath]) {
            const file = app.vault.getAbstractFileByPath(path);
            if (file) {
              await app.fileManager.trashFile(file);
            }
          }
        }
      }
    });
    expect(result.unchecked).toEqual([]);
    expect(result.checked).toEqual(['check-probe/inside/Broken.md']);
    expect(result.report).toContain('check-probe-missing');
    expect(result.report).not.toContain('check-probe-absent');
    expect(result.continuous).toEqual(['check-probe/Outside.md']);
  });
});
