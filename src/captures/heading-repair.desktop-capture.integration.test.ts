/**
 * @file
 *
 * Records the README's hero film: the Problems view beside a note whose broken links are underlined, the
 * quick fixes at one of them, then a heading edited in another note and the links to it following, with a
 * notice that undoes the repair in one step.
 *
 * It writes PNG frames and a manifest into `demo-films/heading-repair/` through `startFilm()`, and
 * `npm run capture:films` then encodes them into `images/films/` with `encode-demo-films`. The frames are
 * ignored by git; the GIF, the MP4 and the poster are committed.
 *
 * **The film ends on the frame it began with**, so the GIF does not jump when it repeats: the last step
 * presses the notice's Undo, reopens the roadmap and shoots. `encode-demo-films --loop=fail` refuses the film
 * otherwise.
 *
 * Excluded from `npm run test:integration` by its file name, and routed by file to the
 * `capture-films:desktop` project in `scripts/vitest-config.ts`.
 */

import { startFilm } from '@mnaoumov/obsidian-dev-toolkit/demo-films/film-recorder';
import { join } from 'node:path';
import process from 'node:process';
import {
  applyObsidianTheme,
  captureObsidianScreenshot,
  evalInObsidian,
  pollInObsidian,
  readPngDimensions
} from 'obsidian-integration-testing';
import { getTemporaryVault } from 'obsidian-integration-testing/vitest-global-setup-plugin';
import {
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import type { Plugin } from '../plugin.ts';

/**
 * The README film shape: 1200x720 CSS pixels, shown at width 600.
 */
const WIDTH_IN_PIXELS = 1200;
const HEIGHT_IN_PIXELS = 720;

const FILMS_DIRECTORY = join(process.cwd(), 'demo-films');
const FILM_NAME = 'heading-repair';

const MEETING_NOTES_PATH = 'Meeting notes.md';
const ROADMAP_PATH = 'Roadmap.md';

/**
 * The roadmap's broken links: a heading that does not exist, a missing note in the body and in a property, a
 * missing attachment and a missing file behind a Markdown link.
 */
const INITIAL_PROBLEM_COUNT = 5;

/**
 * The roadmap's line holding a resolved and an unresolved heading link.
 */
const ROADMAP_HEADING_LINKS_LINE = 5;

/**
 * The meeting notes' `## Decisions` line.
 */
const DECISIONS_HEADING_LINE = 6;

const HEADING_SUFFIX = ' and owners';
const ROADMAP_TEXT = '---\nrelated: "[[Budget 2026]]"\n---\n# Roadmap\n\nThe plan follows the [[Meeting notes#Decisions|decisions]] and the [[Meeting notes#Action items|action items]] from last week.\n\nCosts are in the [[Budget 2026]], and the design is in ![[architecture.png]].\n\nOpen questions are listed in [the API spec](Specs/API.md).\n';

const SHOWCASE_NOTES: Record<string, string> = {
  [MEETING_NOTES_PATH]: '# Meeting notes\n\n## Agenda\n\nReview the roadmap and the budget.\n\n## Decisions\n\nShip the beta in March.\n',
  [ROADMAP_PATH]: ROADMAP_TEXT
};

const MENU_SELECTOR = '.menu';
const NOTICE_SELECTOR = '.notice';
const UNDERLINE_SELECTOR = '.vault-caretaker-underline';

/**
 * A render settle: a poll can say the state behind a frame has arrived, never that its pixels have.
 */
const SETTLE_DELAY_IN_MILLISECONDS = 900;

const WAIT_TIMEOUT_IN_MILLISECONDS = 60_000;

beforeAll(async () => {
  const vault = getTemporaryVault();
  vault.populate(SHOWCASE_NOTES);
  await vault.syncToDevice();

  await applyObsidianTheme({ theme: 'dark', vaultPath: vaultPath() });

  await pollInObsidian({
    poll: ({ app }) => (app.plugins.getPlugin('vault-caretaker') as null | Plugin)?.linkEngine?.getAllProblems().length ?? 0,
    timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: 'the showcase problems never appeared',
    until: (count) => count >= INITIAL_PROBLEM_COUNT,
    vaultPath: vaultPath()
  });

  await evalInObsidian({
    async callback({ app, lib: { useVaultConfig } }): Promise<void> {
      // The note's own H1 is its title; an inline title above it would show the name twice.
      await useVaultConfig({ values: { showInlineTitle: false } });
      app.workspace.updateOptions();
      app.workspace.leftSplit.collapse();
      const leaf = app.workspace.getRightLeaf(false);
      if (!leaf) {
        throw new Error('No sidebar leaf.');
      }
      await leaf.setViewState({ active: true, type: 'vault-caretaker-problems' });
      app.workspace.rightSplit.expand();
      await app.workspace.revealLeaf(leaf);
    },
    vaultPath: vaultPath()
  });
});

describe('desktop demo film', () => {
  it('heading-repair - problems listed live, quick fixes, and links that follow an edited heading', async () => {
    // The film's last frame comes back to the roadmap from the meeting notes, which enables the Back button, so the
    // first frame comes the same way.
    await openInSource(MEETING_NOTES_PATH);
    await showRoadmap();

    const film = await startFilm({ filmsFolder: FILMS_DIRECTORY, name: FILM_NAME, theme: 'dark' });

    await film.shot(await shoot(), { caption: 'Every broken link, listed and underlined as you type', hold: 2 });

    await openQuickFixes();
    await film.shot(await shoot(), { caption: 'Quick fixes: pick the heading you meant, create it, or unlink', hold: 2 });

    await closeMenu();
    await editHeading();
    await film.shot(await shoot(), { caption: 'Edit a heading in another note...', hold: 1.5 });

    await openInSource(ROADMAP_PATH);
    await settle();
    await film.shot(await shoot(), { caption: '...and the links to it follow, with one-step Undo', hold: 2 });

    await undoRepair();
    await showRoadmap();
    await film.shot(await shoot(), { caption: 'Every broken link, listed and underlined as you type', hold: 0.5 });

    const manifest = await film.finish();
    expect(manifest.frames).toHaveLength(5);
  });
});

async function closeMenu(): Promise<void> {
  await pollInObsidian({
    input: { menuSelector: MENU_SELECTOR },
    poll({ menuSelector }): boolean {
      return document.querySelector(menuSelector) === null;
    },
    async start({ lib: { pressKey }, menuSelector }): Promise<void> {
      if (document.querySelector(menuSelector)) {
        await pressKey({ key: 'Escape' });
      }
    },
    timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: 'the quick fix menu never closed',
    until: (isClosed: boolean): boolean => isClosed,
    vaultPath: vaultPath()
  });
}

/**
 * Types an addition at the end of the `## Decisions` heading, the way the editor reports a user typing, and
 * waits for the roadmap to follow and for the repair notice.
 */
async function editHeading(): Promise<void> {
  await openInSource(MEETING_NOTES_PATH);
  await evalInObsidian({
    callback({ app, lineNumber, obsidianModule: { MarkdownView }, suffix }): void {
      const view = app.workspace.getActiveViewOfType(MarkdownView);
      if (!view) {
        throw new Error('No Markdown view.');
      }
      const editor = view.editor;
      const line = editor.getLine(lineNumber);
      if (line !== '## Decisions') {
        throw new Error(`Unexpected heading line: ${line}`);
      }
      editor.focus();
      const offset = editor.posToOffset({ ch: line.length, line: lineNumber });
      editor.cm.dispatch({ changes: { from: offset, insert: suffix }, selection: { anchor: offset + suffix.length }, userEvent: 'input.type' });
    },
    input: { lineNumber: DECISIONS_HEADING_LINE, suffix: HEADING_SUFFIX },
    vaultPath: vaultPath()
  });

  const roadmap = await pollInObsidian({
    input: { path: ROADMAP_PATH },
    async poll({ app, path }): Promise<string> {
      const file = app.vault.getFileByPath(path);
      return file ? app.vault.cachedRead(file) : '';
    },
    timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: 'the roadmap never followed the edited heading',
    until: (text) => text.includes(`#Decisions${HEADING_SUFFIX}`),
    vaultPath: vaultPath()
  });
  expect(roadmap).toContain(`[[Meeting notes#Decisions${HEADING_SUFFIX}|decisions]]`);

  await pollInObsidian({
    input: { noticeSelector: NOTICE_SELECTOR },
    poll: ({ noticeSelector }) => [...document.querySelectorAll(noticeSelector)].some((notice) => notice.textContent.includes('Undo')),
    timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: 'the repair notice never showed',
    until: (isShown) => isShown,
    vaultPath: vaultPath()
  });
  await settle();
}

/**
 * Opens a note in the main area in source mode, where the underlines sit on the link text itself.
 *
 * @param notePath - The note to open.
 */
async function openInSource(notePath: string): Promise<void> {
  await evalInObsidian({
    async callback({ app, path }): Promise<void> {
      const note = app.vault.getFileByPath(path);
      if (!note) {
        throw new Error(`No ${path}.`);
      }
      const leaf = app.workspace.getLeaf(false);
      await leaf.openFile(note, { active: true });
      await leaf.setViewState({ active: true, state: { file: path, mode: 'source', source: true }, type: 'markdown' });
      app.workspace.setActiveLeaf(leaf, { focus: true });
    },
    input: { path: notePath },
    vaultPath: vaultPath()
  });
}

/**
 * Puts the cursor on the unresolved `#Action items` link and opens its quick fixes.
 */
async function openQuickFixes(): Promise<void> {
  const labels = await evalInObsidian({
    async callback({ app, lib: { waitUntil }, lineNumber, menuSelector }): Promise<string[]> {
      const editor = app.workspace.activeEditor?.editor;
      if (!editor) {
        throw new Error('No editor.');
      }
      const line = editor.getLine(lineNumber);
      editor.setCursor({ ch: line.indexOf('#Action items') + 2, line: lineNumber });
      editor.focus();
      app.commands.executeCommandById('vault-caretaker:quick-fixes-at-cursor');
      await waitUntil({
        message: 'the quick fix menu',
        predicate: () => document.querySelectorAll(`${menuSelector} .menu-item`).length > 1,
        timeoutInMilliseconds: 10_000
      });
      return [...document.querySelectorAll(`${menuSelector} .menu-item`)].map((item) => item.textContent);
    },
    input: { lineNumber: ROADMAP_HEADING_LINKS_LINE, menuSelector: MENU_SELECTOR },
    vaultPath: vaultPath()
  });
  expect(labels).toContain('Remove link, keep text');
  await settle();
}

async function settle(): Promise<void> {
  await evalInObsidian({
    async callback({ settleDelayInMilliseconds }): Promise<void> {
      await sleep(settleDelayInMilliseconds);
    },
    input: { settleDelayInMilliseconds: SETTLE_DELAY_IN_MILLISECONDS },
    vaultPath: vaultPath()
  });
}

async function shoot(): Promise<Uint8Array> {
  const bytes = await captureObsidianScreenshot({
    heightInPixels: HEIGHT_IN_PIXELS,
    vaultPath: vaultPath(),
    widthInPixels: WIDTH_IN_PIXELS
  });

  expect(readPngDimensions(bytes)).toStrictEqual({
    heightInPixels: HEIGHT_IN_PIXELS,
    widthInPixels: WIDTH_IN_PIXELS
  });

  return bytes;
}

/**
 * Opens the roadmap in its original state, with no notice and the cursor at its start, and waits for its
 * underlines, so the first and the last frame show the same state.
 */
async function showRoadmap(): Promise<void> {
  await evalInObsidian({
    callback({ noticeSelector }): void {
      for (const notice of document.querySelectorAll(noticeSelector)) {
        notice.remove();
      }
    },
    input: { noticeSelector: NOTICE_SELECTOR },
    vaultPath: vaultPath()
  });
  await openInSource(ROADMAP_PATH);
  await pollInObsidian({
    input: { path: ROADMAP_PATH, problemCount: INITIAL_PROBLEM_COUNT, roadmapText: ROADMAP_TEXT, underlineSelector: UNDERLINE_SELECTOR },
    async poll({ app, path, problemCount, roadmapText, underlineSelector }): Promise<boolean> {
      const file = app.vault.getFileByPath(path);
      const text = file ? await app.vault.cachedRead(file) : '';
      const plugin = app.plugins.getPlugin('vault-caretaker') as null | Plugin;
      const editor = app.workspace.activeEditor?.editor;
      editor?.setCursor({ ch: 0, line: 0 });
      return text === roadmapText
        && (plugin?.linkEngine?.getAllProblems().length ?? 0) >= problemCount
        && (editor?.cm.dom.querySelectorAll(underlineSelector).length ?? 0) > 0;
    },
    timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: 'the roadmap never showed its original problems',
    until: (isReady: boolean): boolean => isReady,
    vaultPath: vaultPath()
  });
  await settle();
}

/**
 * Presses the repair notice's Undo and waits for the roadmap to name the old heading again.
 */
async function undoRepair(): Promise<void> {
  await evalInObsidian({
    callback({ noticeSelector }): void {
      const notice = [...document.querySelectorAll<HTMLElement>(noticeSelector)].find((element) => element.textContent.includes('Updated links:'));
      const undo = [...(notice?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((button) => button.textContent === 'Undo');
      if (!undo) {
        throw new Error('The repair notice has no Undo button.');
      }
      undo.click();
    },
    input: { noticeSelector: NOTICE_SELECTOR },
    vaultPath: vaultPath()
  });
  await pollInObsidian({
    input: { path: MEETING_NOTES_PATH, roadmapPath: ROADMAP_PATH },
    async poll({ app, path, roadmapPath }): Promise<boolean> {
      const roadmap = app.vault.getFileByPath(roadmapPath);
      const meetingNotes = app.vault.getFileByPath(path);
      const roadmapText = roadmap ? await app.vault.cachedRead(roadmap) : '';
      const meetingNotesText = meetingNotes ? await app.vault.cachedRead(meetingNotes) : '';
      return roadmapText.includes('[[Meeting notes#Decisions|decisions]]') && meetingNotesText.includes('## Decisions and owners');
    },
    timeoutInMilliseconds: WAIT_TIMEOUT_IN_MILLISECONDS,
    timeoutMessage: 'Undo never restored the roadmap',
    until: (isRestored: boolean): boolean => isRestored,
    vaultPath: vaultPath()
  });

  // Undo restores the links, not the heading the user typed, so the heading goes back by hand.
  await evalInObsidian({
    async callback({ app, path, suffix }): Promise<void> {
      const file = app.vault.getFileByPath(path);
      if (!file) {
        throw new Error(`No ${path}.`);
      }
      await app.vault.process(file, (text) => text.replace(`## Decisions${suffix}`, '## Decisions'));
    },
    input: { path: MEETING_NOTES_PATH, suffix: HEADING_SUFFIX },
    vaultPath: vaultPath()
  });
}

function vaultPath(): string {
  return getTemporaryVault().path;
}
