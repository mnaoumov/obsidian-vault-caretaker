import { evalInObsidian } from 'obsidian-integration-testing';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from './plugin.ts';

interface FixOutcome {
  readonly edited: string;
  readonly label: string;
  readonly restored: string;
}

interface UrlRow {
  readonly movedTo: null | string;
  readonly severity: string;
  readonly status: string;
  readonly url: string;
}

const NOTE_PATH = 'Materials/08 Web addresses/Links.md';
const GONE_URL = 'https://github.com/mnaoumov/obsidian-vault-caretaker/this-page-does-not-exist';
// eslint-disable-next-line unicorn/prefer-https -- The demo note links the repository over http on purpose, so the check reports it as moved.
const MOVED_URL = 'http://github.com/mnaoumov/obsidian-vault-caretaker';
const MOVED_TO_URL = 'https://github.com/mnaoumov/obsidian-vault-caretaker';
const UNREACHABLE_URL = 'https://does-not-exist.invalid/';
const LOCAL_URL = 'http://localhost:8080/';

// The demo vault's `08 Web addresses` note promises one row per kind of answer and two quick fixes that edit the note
// With Undo. The button suite only proves its button runs; this runs the same check against the real sites, inside a
// Real desktop Obsidian, so it needs the network.
describe('Demo vault web addresses', () => {
  let original = '';
  let wasEnabled = false;

  beforeAll(async () => {
    ({ original, wasEnabled } = await evalInObsidian({
      async callback({ app, notePath }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const note = app.vault.getFileByPath(notePath);
        if (!note) {
          throw new Error(`Missing ${notePath}`);
        }
        return { original: await app.vault.read(note), wasEnabled: plugin.pluginSettings.isExternalUrlCheckEnabled };
      },
      input: { notePath: NOTE_PATH }
    }));
  });

  afterAll(async () => {
    await evalInObsidian({
      async callback({ app, isEnabled, notePath, text }) {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const note = app.vault.getFileByPath(notePath);
        if (note) {
          await app.vault.modify(note, text);
        }
        await plugin.settingsComponent?.editAndSave((settings) => {
          settings.isExternalUrlCheckEnabled = isEnabled;
        });
      },
      input: { isEnabled: wasEnabled, notePath: NOTE_PATH, text: original }
    });
  });

  it('reports the gone, moved and unreachable links, and not the one that opens or the local one', async () => {
    const rows = await evalInObsidian({
      async callback({ app, notePath }): Promise<UrlRow[]> {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        await plugin.settingsComponent?.editAndSave((settings) => {
          settings.isExternalUrlCheckEnabled = true;
        });
        // The check command awaits every request, so its rows are published when it returns.
        await plugin.runCheck({ kind: 'folder', path: 'Materials/08 Web addresses' });
        return (plugin.linkEngine?.getProblems(notePath) ?? []).flatMap((problem) => problem.externalUrl ? [problem.externalUrl] : []).map(({ movedTo, severity, status, url }) => ({ movedTo, severity, status, url }));
      },
      input: { notePath: NOTE_PATH }
    });
    const byUrl = new Map(rows.map((row) => [row.url, row]));
    const description = JSON.stringify(rows);
    expect(byUrl.get(GONE_URL), description).toMatchObject({ severity: 'error', status: 'gone' });
    expect(byUrl.get(MOVED_URL), description).toMatchObject({ movedTo: MOVED_TO_URL, status: 'moved' });
    expect(byUrl.get(UNREACHABLE_URL), description).toMatchObject({ status: 'unreachable' });
    expect(byUrl.has('https://obsidian.md/'), description).toBe(false);
    expect(byUrl.has(LOCAL_URL), description).toBe(false);
  });

  it.each([
    { expected: `(${MOVED_TO_URL})`, labelStart: `Use ${MOVED_TO_URL}`, url: MOVED_URL },
    { expected: `(https://web.archive.org/web/${GONE_URL})`, labelStart: 'Use the Wayback Machine copy', url: GONE_URL }
  ])('applies "$labelStart" to the note and restores it with Undo', async ({ expected, labelStart, url }) => {
    const outcome = await evalInObsidian({
      async callback({ app, fixLabelStart, lib: { waitUntil }, notePath, targetUrl }): Promise<FixOutcome> {
        const plugin = app.plugins.getPlugin('vault-caretaker') as Plugin;
        const note = app.vault.getFileByPath(notePath);
        if (!note) {
          throw new Error(`Missing ${notePath}`);
        }
        const before = await app.vault.read(note);
        // A note edit moves the rows from the answers already known, with no request, so they come back quickly.
        await waitUntil({
          message: `the row of ${targetUrl} is listed`,
          predicate: () => plugin.linkEngine?.getProblems(notePath).some((item) => item.externalUrl?.url === targetUrl) ?? false,
          timeoutInMilliseconds: 8000
        });
        const problem = plugin.linkEngine?.getProblems(notePath).find((item) => item.externalUrl?.url === targetUrl);
        const fixes = problem ? await plugin.problemFixes?.getFixes(problem) : undefined;
        const fix = fixes?.find((item) => item.label.startsWith(fixLabelStart));
        if (!fix) {
          throw new Error(`No "${fixLabelStart}" fix for ${targetUrl}: ${JSON.stringify(fixes?.map((item) => item.label))}`);
        }
        const earlierNotices = new Set(document.querySelectorAll('.notice'));
        await fix.run();
        const edited = await app.vault.read(note);
        const fixNotice = [...document.querySelectorAll<HTMLElement>('.notice')].find((notice) => !earlierNotices.has(notice) && notice.textContent.includes('Applied quick fix'));
        const undo = [...(fixNotice?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((button) => button.textContent === 'Undo');
        if (!undo) {
          throw new Error('The quick fix notice has no Undo button.');
        }
        // This click exercises our own handler, which does not require trusted input.
        undo.click();
        await waitUntil({ message: 'Undo restores the note', predicate: async () => (await app.vault.read(note)) === before, timeoutInMilliseconds: 8000 });
        return { edited, label: fix.label, restored: await app.vault.read(note) };
      },
      input: { fixLabelStart: labelStart, notePath: NOTE_PATH, targetUrl: url }
    });
    expect(outcome.label.startsWith(labelStart)).toBe(true);
    expect(outcome.edited).toContain(expected);
    expect(outcome.restored).toBe(original);
  });
});
