import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { Plugin } from './plugin.ts';

interface Notice {
  readonly message: string;
  readonly undo: () => Promise<void>;
}

interface NotifyHolder {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- The test swaps the notice for one it can read.
  notify: (message: string, undo: () => Promise<void>) => void;
}

describe('Path and misplaced-attachment problems', () => {
  it('reports a path too long for Windows under a long vault root, and renames it to a name that fits', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const settings = plugin.settingsComponent;
        if (!settings) {
          throw new Error('Missing settings');
        }
        const oldPlatforms = [...plugin.pluginSettings.pathCompatibilityPlatforms];
        const oldRootLength = plugin.pluginSettings.maxVaultRootPathLength;
        const root = 'path-probe';
        await app.vault.createFolder(root);
        const file = await app.vault.create(`${root}/a-name-long-enough-to-truncate.md`, '');
        function pathKinds(path: string): string[] {
          return (plugin.linkEngine?.getProblems(path) ?? []).filter((problem) => problem.row.kind === 'path').map((problem) => String(problem.pathViolation?.type));
        }
        try {
          await settings.editAndSave((value) => {
            // The enum's value; the callback runs inside Obsidian, where nothing can be imported.
            Object.assign(value, { maxVaultRootPathLength: 220, pathCompatibilityPlatforms: ['Windows'] });
          });
          await waitUntil({ predicate: () => pathKinds(file.path).length > 0, timeoutInMilliseconds: 8000 });
          const before = pathKinds(file.path);
          const problem = plugin.linkEngine?.getProblems(file.path).find((item) => item.row.kind === 'path');
          const fixes = problem ? await plugin.problemFixes?.getFixes(problem) : undefined;
          const fix = fixes?.[0];
          if (!fix) {
            throw new Error('Missing rename fix');
          }
          await fix.run();
          const renamed = app.vault.getFolderByPath(root)?.children.map((child) => child.path) ?? [];
          await waitUntil({ predicate: () => renamed.every((path) => pathKinds(path).length === 0), timeoutInMilliseconds: 8000 });
          return { before, label: fix.label, renamed };
        } finally {
          await settings.editAndSave((value) => {
            value.pathCompatibilityPlatforms = oldPlatforms;
            value.maxVaultRootPathLength = oldRootLength;
          });
          const folder = app.vault.getFolderByPath(root);
          if (folder) {
            await app.fileManager.trashFile(folder);
          }
        }
      }
    });
    expect(result.before).toContain('PathTooLong');
    expect(result.label).toMatch(/^Rename to a-name/u);
    expect(result.renamed).toHaveLength(1);
    expect(result.renamed[0]?.length).toBeLessThan('path-probe/a-name-long-enough-to-truncate.md'.length);
  });

  it('reports an embed of an attachment outside the note\'s attachment folder, and moves it there', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { useVaultConfig, waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const vaultConfig = await useVaultConfig({ values: { attachmentFolderPath: 'misplaced-probe-home' } });
        const root = 'misplaced-probe';
        await app.vault.createFolder(root);
        const image = await app.vault.createBinary(`${root}/probe-image.png`, new ArrayBuffer(8));
        const note = await app.vault.create('misplaced-probe-note.md', `![[${image.path}]]\n`);
        function misplaced(): string[] {
          return (plugin.linkEngine?.getProblems(note.path) ?? []).filter((problem) => problem.row.kind === 'misplaced-attachment').map((problem) => problem.message);
        }
        try {
          await waitUntil({ predicate: () => misplaced().length === 1, timeoutInMilliseconds: 8000 });
          const before = misplaced();
          const problem = plugin.linkEngine?.getProblems(note.path).find((item) => item.row.kind === 'misplaced-attachment');
          const fixes = problem ? await plugin.problemFixes?.getFixes(problem) : undefined;
          const fix = fixes?.[0];
          if (!fix) {
            throw new Error('Missing move fix');
          }
          await fix.run();
          await waitUntil({ predicate: () => misplaced().length === 0, timeoutInMilliseconds: 8000 });
          return { before, label: fix.label, moved: image.path, text: await app.vault.read(note) };
        } finally {
          await vaultConfig.restore();
          await app.fileManager.trashFile(note);
          for (const path of [root, 'misplaced-probe-home']) {
            const folder = app.vault.getFolderByPath(path);
            if (folder) {
              await app.fileManager.trashFile(folder);
            }
          }
        }
      }
    });
    expect(result.before[0]).toContain('misplaced-probe/probe-image.png is outside');
    expect(result.label).toBe('Move probe-image.png to misplaced-probe-home');
    expect(result.moved).toBe('misplaced-probe-home/probe-image.png');
    expect(result.text).toContain('probe-image.png');
  });

  it('moves every misplaced attachment of a note in one batch, and undoes the batch', async () => {
    const result = await evalInObsidian({
      async callback({ app, lib: { useVaultConfig, waitUntil } }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const vaultConfig = await useVaultConfig({ values: { attachmentFolderPath: 'misplaced-batch-home' } });
        const root = 'misplaced-batch';
        await app.vault.createFolder(root);
        const first = await app.vault.createBinary(`${root}/first.png`, new ArrayBuffer(8));
        const second = await app.vault.createBinary(`${root}/second.png`, new ArrayBuffer(8));
        const note = await app.vault.create('misplaced-batch-note.md', `![[${first.path}]] ![[${second.path}]]\n`);
        function misplaced(): LinkProblem[] {
          return (plugin.linkEngine?.getProblems(note.path) ?? []).filter((problem) => problem.row.kind === 'misplaced-attachment');
        }
        try {
          await waitUntil({ predicate: () => misplaced().length === 2, timeoutInMilliseconds: 8000 });
          const fixes = plugin.problemFixes;
          if (!fixes) {
            throw new Error('Missing problem fixes');
          }
          const plan = await fixes.planUnambiguousFixes(misplaced());
          // The notice's Undo is the batch's; the callback runs inside Obsidian, where no mock library can be imported.
          const params = Reflect.get(fixes, 'params') as NotifyHolder;
          const originalNotify = params.notify;
          const notices: Notice[] = [];
          params.notify = (message, undo): void => {
            notices.push({ message, undo });
          };
          try {
            await fixes.applyPlan(plan);
          } finally {
            params.notify = originalNotify;
          }
          await waitUntil({ predicate: () => misplaced().length === 0, timeoutInMilliseconds: 8000 });
          const moved = [first.path, second.path];
          const text = await app.vault.read(note);
          await notices[0]?.undo();
          return { message: notices[0]?.message, moved, moves: plan.moves.length, restored: [first.path, second.path], text };
        } finally {
          await vaultConfig.restore();
          await app.fileManager.trashFile(note);
          for (const path of [root, 'misplaced-batch-home']) {
            const folder = app.vault.getFolderByPath(path);
            if (folder) {
              await app.fileManager.trashFile(folder);
            }
          }
        }
      }
    });
    expect(result.moves).toBe(2);
    expect(result.message).toBe('Applied 2 quick fix(es) by moving 2 attachment(s).');
    expect(result.moved).toEqual(['misplaced-batch-home/first.png', 'misplaced-batch-home/second.png']);
    expect(result.text).toContain('second.png');
    expect(result.restored).toEqual(['misplaced-batch/first.png', 'misplaced-batch/second.png']);
  });
});
