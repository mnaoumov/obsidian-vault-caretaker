/**
@file

The `Fix incompatible paths` command in a real desktop Obsidian: the review lists the planned rename, the confirmed
rename runs through the file manager so the link to the note still resolves, and the original name is kept in the
note's `aliases` and `title`.

The fixture is a 100-character CJK name with only Android's rules on. A name Windows itself rejects cannot be created on
the NTFS volume this runs on, while 100 CJK characters are 300 UTF-8 bytes: over ext4's 255-byte limit, and within every
Windows limit. Linux cannot hold that name either, so the suite is skipped there.
*/

import type { PathCompatibilityPlatform } from '@mnaoumov/obsidian-lib/path-compatibility';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

// The value of PathCompatibilityPlatform.Android; the library module itself loads obsidian, which is not here.
const ANDROID = castTo<PathCompatibilityPlatform>('Android');

// 100 × 3 bytes = 300, over the 255-byte per-name limit; 100 UTF-16 units, under every Windows limit.
const LONG_CJK_BASENAME = '文'.repeat(100);

describe.skipIf(process.platform === 'linux')('Fix incompatible paths', () => {
  it('reviews, renames a name too long in bytes, keeps the link resolved and preserves the original name', async () => {
    const result = await evalInObsidian({
      async callback({ android, app, lib: { waitUntil }, longBasename }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const settingsComponent = plugin.settingsComponent;
        if (!settingsComponent) {
          throw new Error('Settings not loaded');
        }
        const previousPlatforms = [...settingsComponent.settings.pathCompatibilityPlatforms];
        const rootPath = `fix-paths-probe-${String(Date.now())}`;
        const targetPath = `${rootPath}/${longBasename}.md`;
        const sourcePath = `${rootPath}/source.md`;
        try {
          await settingsComponent.editAndSave((settings) => {
            settings.pathCompatibilityPlatforms = [android];
          });
          await app.vault.createFolder(rootPath);
          await app.vault.create(targetPath, '# Target\n');
          await app.vault.create(sourcePath, `[[${longBasename}]]\n`);
          await waitUntil({ predicate: () => app.metadataCache.resolvedLinks[sourcePath]?.[targetPath] === 1, timeoutInMilliseconds: 5000 });

          const fixPromise = plugin.fixIncompatiblePaths();
          await waitUntil({ predicate: () => document.querySelector('.vault-caretaker-path-review') !== null, timeoutInMilliseconds: 5000 });
          const modalEl = document.querySelector<HTMLElement>('.vault-caretaker-path-review');
          if (!modalEl) {
            throw new Error('Review not shown');
          }
          const buttons = [...modalEl.querySelectorAll<HTMLButtonElement>('button')];
          buttons.find((button) => button.textContent === 'Select none')?.click();
          const checkbox = modalEl.querySelector<HTMLInputElement>(`input[type=checkbox][aria-label="${CSS.escape(targetPath)}"]`);
          if (!checkbox) {
            throw new Error('Fixture not offered in the review');
          }
          checkbox.click();
          const reviewText = modalEl.textContent;
          modalEl.querySelector<HTMLButtonElement>('button.mod-cta')?.click();
          await fixPromise;

          const renamed = app.vault.getFolderByPath(rootPath)?.children.find((child) => child.path !== sourcePath) ?? null;
          if (!renamed) {
            throw new Error('Renamed note missing');
          }
          await waitUntil({ predicate: () => app.metadataCache.resolvedLinks[sourcePath]?.[renamed.path] === 1, timeoutInMilliseconds: 5000 });
          const renamedFile = app.vault.getFileByPath(renamed.path);
          return {
            content: renamedFile ? await app.vault.read(renamedFile) : '',
            isOldPathGone: app.vault.getFileByPath(targetPath) === null,
            nameBytes: new TextEncoder().encode(renamed.name).length,
            reviewText
          };
        } finally {
          await settingsComponent.editAndSave((settings) => {
            settings.pathCompatibilityPlatforms = previousPlatforms;
          });
          const folder = app.vault.getFolderByPath(rootPath);
          if (folder) {
            await app.fileManager.trashFile(folder);
          }
        }
      },
      input: { android: ANDROID, longBasename: LONG_CJK_BASENAME }
    });

    expect(result.reviewText).toContain(`${LONG_CJK_BASENAME}.md`);
    expect(result.reviewText).toContain('Android cannot store a name this long');
    expect(result.isOldPathGone).toBe(true);
    expect(result.nameBytes).toBeLessThanOrEqual(255);
    expect(result.content).toContain(`title: ${LONG_CJK_BASENAME}.md`);
    expect(result.content).toContain('aliases');
    expect(result.content).toContain('# Target');
  });
});
