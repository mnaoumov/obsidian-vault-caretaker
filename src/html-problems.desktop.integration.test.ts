/**
@file

HTML problems against the REAL `Advanced Metadata Cache`, a release publishing contract `1.15.0`, with its opt-in
`HTML` module turned on. A stand-in API would only prove that this plugin shows what it is handed; the point here is
that the verdict is the running Obsidian's sanitizer's, and that an edit and the provider going away both reach the
Problems list.

The released plugin is written into the vault and enabled inside the closure, then disabled and removed, so the
other suites sharing the vault never see it.
*/

import { downloadReleasedPlugin } from '@mnaoumov/obsidian-dev-toolkit/test-runners/released-plugin';
import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

const ADVANCED_METADATA_CACHE_PLUGIN_ID = 'advanced-metadata-cache';
const ADVANCED_METADATA_CACHE_REPO = 'mnaoumov/obsidian-advanced-metadata-cache';
const ADVANCED_METADATA_CACHE_VERSION = '2.6.0';

// Several waits on this constant, under the transport's ~30 s closure cap.
const WAIT_TIMEOUT_IN_MILLISECONDS = 5000;

const CONTENT = 'Text <nonExistingTag>bravo</nonExistingTag> <alpha-widget>charlie</alpha-widget> <b>bold</b>\n\n<script>alert(1)</script>\n\n`<code-example>`\n';

interface ProbeResult {
  readonly afterEdit: string[];
  readonly afterUnload: UnloadResult;
  readonly initial: string[];
  readonly kinds: string[];
}

interface ResourceProbeResult {
  readonly afterCreate: string[];
  readonly folder: string;
  readonly initial: string[];
}

interface UnloadResult {
  readonly problems: string[];
  readonly status: null | string;
}

describe('HTML problems', () => {
  it('lists unknown and sanitized tags from Advanced Metadata Cache, follows an edit, and says when it cannot check', async () => {
    const released = await downloadReleasedPlugin({
      pluginId: ADVANCED_METADATA_CACHE_PLUGIN_ID,
      repo: ADVANCED_METADATA_CACHE_REPO,
      version: ADVANCED_METADATA_CACHE_VERSION
    });

    const result = await evalInObsidian({
      async callback({ app, content, lib: { waitUntil }, mainJs, manifestJson, providerId, waitTimeoutInMilliseconds }): Promise<ProbeResult> {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const stamp = `${Date.now().toString()}-${Math.floor(performance.now()).toString()}`;
        const notePath = `html-problems-${stamp}.md`;
        const pluginFolder = `${app.vault.configDir}/plugins/${providerId}`;

        function describeProblems(): string[] {
          return (plugin.linkEngine?.getProblems(notePath) ?? []).filter((problem) => problem.html).map((problem) => `${String(problem.row.position?.start.line)}:${problem.message}`);
        }

        await app.vault.adapter.mkdir(pluginFolder);
        await app.vault.adapter.write(`${pluginFolder}/main.js`, mainJs);
        await app.vault.adapter.write(`${pluginFolder}/manifest.json`, manifestJson);
        await app.vault.adapter.write(`${pluginFolder}/data.json`, JSON.stringify({ isHtmlModuleEnabled: true }));

        const note = await app.vault.create(notePath, content);
        try {
          await app.plugins.loadManifests();
          await app.plugins.enablePlugin(providerId);
          await waitUntil({
            message: 'the note\'s HTML problems did not reach the engine',
            predicate: () => describeProblems().length >= 3,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });
          const initial = describeProblems();
          const kinds = [...new Set((plugin.linkEngine?.getProblems(notePath) ?? []).filter((problem) => problem.html).map((problem) => problem.row.kind))];

          await app.vault.modify(note, 'Only <b>bold</b> and <nonExistingTag>x</nonExistingTag>\n');
          await waitUntil({
            message: 'the edit did not refresh the note\'s HTML problems',
            predicate: () => describeProblems().every((line) => !line.includes('<script>')) && describeProblems().length > 0,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });
          const afterEdit = describeProblems();

          await app.plugins.disablePlugin(providerId);
          await waitUntil({
            message: 'the HTML problems were not cleared when the provider went away',
            predicate: () => describeProblems().length === 0 && plugin.htmlCheckComponent?.statusMessage !== null,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });
          const afterUnload = { problems: describeProblems(), status: plugin.htmlCheckComponent?.statusMessage ?? null };

          return { afterEdit, afterUnload, initial, kinds };
        } finally {
          await app.plugins.disablePlugin(providerId);
          await app.vault.adapter.rmdir(pluginFolder, true);
          await app.plugins.loadManifests();
          await app.fileManager.trashFile(note);
        }
      },
      input: {
        content: CONTENT,
        mainJs: released.mainJs,
        manifestJson: released.manifestJson,
        providerId: ADVANCED_METADATA_CACHE_PLUGIN_ID,
        waitTimeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
      }
    });

    expect(result.kinds).toEqual(['html']);
    expect(result.initial).toContain('0:Unknown HTML tag <nonExistingTag>: Obsidian renders it as an element no browser knows');
    expect(result.initial).toContain('2:Obsidian\'s sanitizer changes or removes <script> when it renders this note');
    // A custom element is not unknown for want of registration, though Obsidian's sanitizer drops it (measured in
    // Obsidian 1.15). Ordinary HTML is not a problem, and a code span is not HTML at all.
    expect(result.initial).toContain('0:Obsidian\'s sanitizer changes or removes <alpha-widget> when it renders this note');
    expect(result.initial.join('\n')).not.toContain('Unknown HTML tag <alpha-widget>');
    expect(result.initial.join('\n')).not.toContain('<b>');
    expect(result.initial.join('\n')).not.toContain('code-example');

    expect(result.afterEdit).toContain('0:Unknown HTML tag <nonExistingTag>: Obsidian renders it as an element no browser knows');

    expect(result.afterUnload.problems).toEqual([]);
    expect(result.afterUnload.status).toContain('needs the Advanced Metadata Cache plugin');
  }, 180_000);

  it('reports an HTML resource tag whose src points at a missing file, as the reading view resolves it', async () => {
    const released = await downloadReleasedPlugin({
      pluginId: ADVANCED_METADATA_CACHE_PLUGIN_ID,
      repo: ADVANCED_METADATA_CACHE_REPO,
      version: ADVANCED_METADATA_CACHE_VERSION
    });

    const result = await evalInObsidian({
      async callback({ app, lib: { waitUntil }, mainJs, manifestJson, providerId, waitTimeoutInMilliseconds }): Promise<ResourceProbeResult> {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const stamp = `${Date.now().toString()}-${Math.floor(performance.now()).toString()}`;
        const folder = `html-resources-${stamp}`;
        const notePath = `${folder}/Note.md`;
        const pluginFolder = `${app.vault.configDir}/plugins/${providerId}`;

        function describeMissing(): string[] {
          return (plugin.linkEngine?.getProblems(notePath) ?? []).filter((problem) => problem.html?.kind === 'missing').map((problem) => problem.message);
        }

        await app.vault.adapter.mkdir(pluginFolder);
        await app.vault.adapter.write(`${pluginFolder}/main.js`, mainJs);
        await app.vault.adapter.write(`${pluginFolder}/manifest.json`, manifestJson);
        await app.vault.adapter.write(`${pluginFolder}/data.json`, JSON.stringify({ isHtmlModuleEnabled: true }));

        await app.vault.createFolder(`${folder}/!!files`);
        await app.vault.createBinary(`${folder}/!!files/present.png`, new ArrayBuffer(0));
        await app.vault.createBinary(`${folder}/!!files/при вет.png`, new ArrayBuffer(0));
        const content = [
          '<img src="!!files/present.png">',
          '<img src="./!!files/present.png">',
          `<img src="${folder}/!!files/present.png">`,
          '<img src="!!files/%D0%BF%D1%80%D0%B8%20%D0%B2%D0%B5%D1%82.png">',
          '<img src="https://example.com/missing.png">',
          '<img src="!!files/gone.png">',
          '<audio src="../gone.mp3"></audio>',
          `<video src="${folder}/!!files/gone.mp4"></video>`,
          '<img src="!!files/80px-%25D0%259B.png">',
          '`<img src="!!files/in-code.png">`',
          ''
        ].join('\n\n');
        await app.vault.create(notePath, content);
        try {
          await app.plugins.loadManifests();
          await app.plugins.enablePlugin(providerId);
          await waitUntil({
            message: 'the missing HTML resources did not reach the engine',
            predicate: () => describeMissing().length >= 4,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });
          const initial = describeMissing();

          await app.vault.createBinary(`${folder}/!!files/gone.png`, new ArrayBuffer(0));
          await waitUntil({
            message: 'creating the missing file did not clear its problem',
            predicate: () => describeMissing().length === initial.length - 1,
            timeoutInMilliseconds: waitTimeoutInMilliseconds
          });
          const afterCreate = describeMissing();
          return { afterCreate, folder, initial };
        } finally {
          await app.plugins.disablePlugin(providerId);
          await app.vault.adapter.rmdir(pluginFolder, true);
          await app.plugins.loadManifests();
          const folderFile = app.vault.getFolderByPath(folder);
          if (folderFile) {
            await app.fileManager.trashFile(folderFile);
          }
        }
      },
      input: {
        mainJs: released.mainJs,
        manifestJson: released.manifestJson,
        providerId: ADVANCED_METADATA_CACHE_PLUGIN_ID,
        waitTimeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS
      }
    });

    expect(result.initial).toEqual([
      '<img> points at a missing file: !!files/gone.png',
      '<audio> points at a missing file: ../gone.mp3',
      `<video> points at a missing file: ${result.folder}/!!files/gone.mp4`,
      '<img> points at a missing file: !!files/80px-%25D0%259B.png'
    ]);
    expect(result.afterCreate).toEqual(result.initial.filter((message) => !message.endsWith('!!files/gone.png')));
  }, 180_000);
});
