import { evalInObsidian } from 'obsidian-integration-testing';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

interface RawAnswer {
  readonly location: null | string;
  readonly status: number;
}

interface UrlRow {
  readonly movedTo: null | string;
  readonly status: string;
  readonly url: string;
}

const GONE_URL = 'https://github.com/mnaoumov/obsidian-vault-caretaker/this-page-does-not-exist';
// eslint-disable-next-line unicorn/prefer-https -- GitHub answers http with a permanent redirect to https, which is what this probes.
const MOVED_URL = 'http://github.com/mnaoumov/obsidian-vault-caretaker';
const MOVED_TO_URL = 'https://github.com/mnaoumov/obsidian-vault-caretaker';
const UNREACHABLE_URL = 'https://does-not-exist.invalid/';

// On mobile the check sends through Obsidian's `requestUrl`, the platform's own HTTP client. These run against the real
// Sites, so they need the network.
describe('Web address check on Android', () => {
  // The checker follows redirects itself, so it tells a permanent move from a temporary one only when the platform
  // Hands each redirect back rather than following it.
  it('gets the permanent redirect itself from requestUrl, not the page it leads to', async () => {
    const answer = await evalInObsidian({
      async callback({ obsidianModule: { requestUrl }, url }): Promise<RawAnswer> {
        const response = await requestUrl({ method: 'HEAD', throw: false, url });
        const location = Object.entries(response.headers).find(([key]) => key.toLowerCase() === 'location')?.[1] ?? null;
        return { location, status: response.status };
      },
      input: { url: MOVED_URL }
    });
    expect(answer).toEqual({ location: MOVED_TO_URL, status: 301 });
  });

  it('classifies a gone page, a moved address and an unknown host', async () => {
    const rows = await evalInObsidian({
      async callback({ app, gone, lib: { waitUntil }, moved, unreachable }): Promise<UrlRow[]> {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const folder = 'web-address-check-android';
        const notePath = `${folder}/Links.md`;
        const wasEnabled = plugin.pluginSettings.isExternalUrlCheckEnabled;
        await app.vault.createFolder(folder);
        try {
          await app.vault.create(notePath, `1. [gone](${gone})\n2. [moved](${moved})\n3. <${unreachable}>\n`);
          await waitUntil({ message: 'the note is indexed', predicate: () => app.metadataCache.getCache(notePath) !== null, timeoutInMilliseconds: 8000 });
          await plugin.settingsComponent?.editAndSave((settings) => {
            settings.isExternalUrlCheckEnabled = true;
          });
          await plugin.runCheck({ kind: 'folder', path: folder });
          return (plugin.linkEngine?.getProblems(notePath) ?? []).flatMap((problem) => problem.externalUrl ? [problem.externalUrl] : []).map(({ movedTo, status, url }) => ({ movedTo, status, url }));
        } finally {
          await plugin.settingsComponent?.editAndSave((settings) => {
            settings.isExternalUrlCheckEnabled = wasEnabled;
          });
          const created = app.vault.getFolderByPath(folder);
          if (created) {
            await app.fileManager.trashFile(created);
          }
        }
      },
      input: { gone: GONE_URL, moved: MOVED_URL, unreachable: UNREACHABLE_URL }
    });
    const byUrl = new Map(rows.map((row) => [row.url, row]));
    const description = JSON.stringify(rows);
    // A HEAD to the 404 page fails on Android with no status; the checker asks GET, which gets it.
    expect(byUrl.get(GONE_URL)?.status, description).toBe('gone');
    expect(byUrl.get(MOVED_URL), description).toEqual({ movedTo: MOVED_TO_URL, status: 'moved', url: MOVED_URL });
    expect(byUrl.get(UNREACHABLE_URL)?.status, description).toBe('unreachable');
  });
});
