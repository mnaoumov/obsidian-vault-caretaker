import type {
  App as AppOriginal,
  PluginManifest,
  TFile,
  WorkspaceLeaf
} from 'obsidian';
import type { MockInstance } from 'vitest';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  App,
  Menu,
  Plugin as PluginHost
} from 'obsidian-test-mocks/obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { UnambiguousFixPlan } from './problem-fixes.ts';

import { Plugin } from './plugin.ts';
import {
  FIX_PREVIEW_LIMIT,
  PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS,
  PROBLEMS_PAGE_SIZE,
  PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS,
  ProblemsView,
  renderFixPreview
} from './problems-view.ts';

interface ConfirmCall {
  readonly message: DocumentFragment | string;
  readonly okButtonText?: string;
}

const checkConfirmed = vi.hoisted(() => vi.fn<(params: ConfirmCall) => Promise<boolean>>());

vi.mock('@mnaoumov/obsidian-lib/modals/confirm', () => ({ confirm: checkConfirmed }));

const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.14.5', name: 'Vault Caretaker', version: '0.0.0' };

interface Fixture {
  readonly app: AppOriginal;
  readonly file: TFile;
  readonly leaf: WorkspaceLeaf;
  readonly plugin: Plugin;
  readonly problem: LinkProblem;
  readonly problems: LinkProblem[];
  readonly view: ProblemsView;
}

// `jsdom` has no layout, so the real `isShown` always answers `false` there.
const isElementShown = vi.spyOn(HTMLElement.prototype, 'isShown');

// A clock that stands still, so one block of the view's work holds all of it however slow the machine is.
const readClock = vi.spyOn(performance, 'now');

beforeEach(() => {
  isElementShown.mockReturnValue(true);
  readClock.mockReturnValue(0);
});

async function fixture(): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  const plugin = new Plugin(app, manifest);
  await plugin.onload();
  await app.vault.createFolder('Folder');
  const file = await app.vault.create('Folder/Source.md', '[[Missing|Caption]]');
  const problem: LinkProblem = { cause: null, message: 'Cannot resolve Missing', row: { id: '1', key: null, kind: 'link', link: 'Missing', position: { end: { col: 19, line: 0, offset: 19 }, start: { col: 0, line: 0, offset: 0 } }, sourcePath: file.path, target: null, targetPath: null }, status: 'standing' };
  const problems = [problem];
  vi.spyOn(plugin, 'getProblemPaths').mockImplementation(() => problems.map((candidate) => candidate.row.sourcePath));
  vi.spyOn(plugin, 'getProblemsOfPath').mockImplementation((path) => problems.filter((candidate) => candidate.row.sourcePath === path));
  vi.spyOn(ensureNonNullable(plugin.linkEngine), 'onChanged');
  const leaf = ensureNonNullable(app.workspace.getRightLeaf(false));
  const view = new ProblemsView(leaf, plugin);
  view.refresh();
  view.load();
  await view.onOpen();
  return { app, file, leaf, plugin, problem, problems, view };
}

/**
Publishes the note's problems, as the engine does after judging it again.
*/
function publish(plugin: Plugin, sourcePath: string): void {
  for (const [listener] of vi.mocked(ensureNonNullable(plugin.linkEngine).onChanged).mock.calls) {
    listener({ newProblems: [], sourcePaths: [sourcePath] });
  }
}

async function settle(): Promise<void> {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

/**
Counts the renders of an open view: each one empties the list's header once.
*/
function spyOnRender(view: ProblemsView): MockInstance<() => void> {
  return vi.spyOn(ensureNonNullable(view.contentEl.querySelector<HTMLElement>('.vault-caretaker-list-header')), 'empty');
}

describe('Problems panel', () => {
  it('renders live source groups, filters, causes and property locations, then unsubscribes on unload', async () => {
    const { plugin, problem, problems, view } = await fixture();
    expect(view.getViewType()).toBe('vault-caretaker-problems');
    expect(view.getDisplayText()).toBe('Problems');
    expect(view.getIcon()).toBe('list-checks');
    expect(view.contentEl.textContent).toContain('Folder/Source.md');
    expect(view.contentEl.textContent).toContain('Standing problem');
    problems.push({ ...problem, cause: { kind: 'rename', oldPath: 'Old.md', path: 'New.md' }, row: { ...problem.row, key: 'related', kind: 'frontmatter', position: null } }, { ...problem, cause: { kind: 'changed', path: 'Edited.md' }, row: { ...problem.row, key: null, position: null } });
    plugin.linkEngine?.initialize();
    // A change right after a render is shown at the end of the throttle window.
    await vi.waitFor(() => {
      expect(view.contentEl.textContent).toContain('Property related');
    });
    expect(view.contentEl.textContent).toContain('Old.md → New.md');
    expect(view.contentEl.textContent).toContain('changed: Edited.md');
    const kind = ensureNonNullable(view.contentEl.querySelector('select'));
    kind.value = 'embed';
    kind.dispatchEvent(new Event('change'));
    expect(view.contentEl.textContent).toContain('No problems match');
    kind.value = '';
    kind.dispatchEvent(new Event('change'));
    const folder = ensureNonNullable(view.contentEl.querySelector('input'));
    folder.value = 'Elsewhere';
    folder.dispatchEvent(new Event('input'));
    expect(view.contentEl.textContent).toContain('0 problem(s)');
    view.unload();
    const render = spyOnRender(view);
    plugin.linkEngine?.update({ kind: 'resolved', path: 'Removed.md' });
    expect(render).not.toHaveBeenCalled();
    plugin.unload();
  });

  it('renders a burst of engine changes once, at the end of the throttle window', async () => {
    const { plugin, view } = await fixture();
    vi.useFakeTimers();
    try {
      const render = spyOnRender(view);
      const engine = ensureNonNullable(plugin.linkEngine);
      engine.reset();
      engine.reset();
      engine.reset();
      expect(render).not.toHaveBeenCalled();
      vi.advanceTimersByTime(PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS);
      expect(render).toHaveBeenCalledOnce();
      // Past the window, the next change renders at once.
      vi.advanceTimersByTime(PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS);
      engine.reset();
      expect(render).toHaveBeenCalledTimes(2);
      // A pending render is dropped when the view closes.
      engine.reset();
      view.unload();
      vi.advanceTimersByTime(PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS);
      expect(render).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      plugin.unload();
    }
  });

  it('indexes the vault once for a long burst of renames and new missing targets, after it ends', async () => {
    const { app, file, plugin, problem, problems, view } = await fixture();
    vi.useFakeTimers();
    try {
      // Only the index of candidates lists every file.
      const index = vi.spyOn(app.vault, 'getFiles');
      for (let second = 0; second < 60; second++) {
        app.vault.trigger('rename', file, `Old ${String(second)}.md`);
        problems.push({ ...problem, row: { ...problem.row, id: `burst ${String(second)}`, link: `Gone ${String(second)}` } });
        publish(plugin, file.path);
        vi.advanceTimersByTime(1000);
      }
      // The rows themselves stay live; only the class of a new missing target waits.
      expect(view.contentEl.textContent).toContain('61 problem(s)');
      expect(index).not.toHaveBeenCalled();
      vi.advanceTimersByTime(PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS);
      expect(index).toHaveBeenCalledOnce();

      // New missing targets with no file event, as a scan publishes them, wait the same way.
      problems.push({ ...problem, row: { ...problem.row, id: 'scan', link: 'Found by a scan' } });
      publish(plugin, file.path);
      expect(index).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS);
      expect(index).toHaveBeenCalledTimes(2);

      // An alias edit makes the answers outdated; closing the view drops the wait.
      app.metadataCache.trigger('changed', file, '', { frontmatter: { aliases: ['Missing'] } });
      view.unload();
      vi.advanceTimersByTime(PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS);
      expect(index).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      plugin.unload();
    }
  });

  it('only marks itself stale while it is not shown, and renders once when it is shown again', async () => {
    const { app, file, plugin, view } = await fixture();
    const migrations: ((win: Window) => unknown)[] = [];
    vi.spyOn(view.contentEl, 'onWindowMigrated').mockImplementation((listener) => {
      migrations.push(listener);
      return noop;
    });
    await view.onOpen();
    const isDocumentHidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.useFakeTimers();
    try {
      const render = spyOnRender(view);
      function change(): void {
        plugin.linkEngine?.reset();
        app.vault.trigger('rename', file, 'Old.md');
        vi.advanceTimersByTime(PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS);
      }
      isElementShown.mockReturnValue(false);
      change();
      view.refresh();
      view.onResize();
      expect(render).not.toHaveBeenCalled();
      isElementShown.mockReturnValue(true);
      view.onResize();
      view.onResize();
      expect(render).toHaveBeenCalledTimes(1);

      isDocumentHidden.mockReturnValue(true);
      change();
      expect(render).toHaveBeenCalledTimes(1);
      isDocumentHidden.mockReturnValue(false);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(render).toHaveBeenCalledTimes(2);

      isElementShown.mockReturnValue(false);
      change();
      isElementShown.mockReturnValue(true);
      ensureNonNullable(migrations[0])(window);
      expect(render).toHaveBeenCalledTimes(3);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(render).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
      isDocumentHidden.mockRestore();
      view.unload();
      plugin.unload();
    }
  });

  it('shows an HTML problem as a warning without fixes, and says when HTML is not checked', async () => {
    const { plugin, problem, problems, view } = await fixture();
    const html: LinkProblem['html'] = { kind: 'sanitized', range: { html: '<script>', isClosing: false, kind: 'tag', namespace: 'html', position: { end: { col: 8, line: 0, offset: 8 }, start: { col: 0, line: 0, offset: 0 } }, tagName: 'script' } };
    problems.splice(0, problems.length, { ...problem, html, message: 'Sanitized <script>', row: { ...problem.row, kind: 'html', link: '<script>' } });
    view.refresh();
    expect(view.contentEl.querySelector('.vault-caretaker-severity.is-warning')?.textContent).toBe('Warning');
    expect(view.contentEl.querySelector('[aria-label^="Quick fixes"]')).toBeNull();
    function status(): null | string {
      return view.contentEl.querySelector('.vault-caretaker-status')?.textContent ?? null;
    }
    expect(status()).toContain('needs the Advanced Metadata Cache plugin');
    const kind = ensureNonNullable(view.contentEl.querySelector('select'));
    for (const [value, isShown] of [['html', true], ['link', false]] as const) {
      kind.value = value;
      kind.dispatchEvent(new Event('change'));
      expect(status() !== null).toBe(isShown);
    }
    plugin.htmlCheckComponent = null;
    kind.value = '';
    kind.dispatchEvent(new Event('change'));
    expect(status()).toBeNull();
    plugin.unload();
  });

  it('names the location of a path problem as the name itself', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems.splice(0, problems.length, { ...problem, message: 'Windows reserves this name for a device', row: { ...problem.row, kind: 'path', position: null } });
    view.refresh();
    expect(view.contentEl.textContent).toContain('Name: Windows reserves this name for a device');
    plugin.unload();
  });

  it('names the location of a community-plugin problem as the plugin id', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems.splice(0, problems.length, { ...problem, message: 'gone is enabled but not installed', missingCommunityPluginId: 'gone', row: { ...problem.row, key: 'gone', kind: 'community-plugin', link: 'gone', position: null } });
    view.refresh();
    expect(view.contentEl.textContent).toContain('Plugin gone: gone is enabled but not installed');
    expect(view.contentEl.querySelector('.vault-caretaker-severity.is-warning')?.textContent).toBe('Warning');
    plugin.unload();
  });

  it('navigates to a source range and safely ignores a removed source', async () => {
    const { app, file, plugin, view } = await fixture();
    const leaf = app.workspace.getLeaf(false);
    const open = vi.spyOn(leaf, 'openFile');
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-open')).click();
    await settle();
    expect(open).toHaveBeenCalledWith(file, { active: true });
    const current = leaf.view;
    const originalOpen = leaf.openFile.bind(leaf);
    open.mockImplementation(() => {
      leaf.view = view;
      return noopAsync();
    });
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-open')).click();
    await settle();
    // eslint-disable-next-line require-atomic-updates -- Restore the injected view after the simulated click has settled.
    leaf.view = current;
    open.mockImplementation(originalOpen);
    await app.fileManager.trashFile(file);
    open.mockClear();
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-open')).click();
    await settle();
    expect(open).not.toHaveBeenCalled();
    view.unload();
    plugin.unload();
  });

  it('opens a frontmatter location and remains usable without an engine or fix provider', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems[0] = { ...problem, row: { ...problem.row, key: 'related', kind: 'frontmatter', position: null } };
    plugin.linkEngine = null;
    plugin.problemFixes = null;
    await view.onOpen();
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-open')).click();
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('[aria-label="Quick fixes for Missing"]')).click();
    await settle();
    expect(view.contentEl.textContent).toContain('Property related');
    view.unload();
    plugin.unload();
  });

  it('offers fixes in a native menu, runs the chosen fix and reports errors', async () => {
    const { plugin, view } = await fixture();
    const action = vi.fn<() => Promise<void>>().mockResolvedValue();
    const fixes = vi.spyOn(ensureNonNullable(plugin.problemFixes), 'getFixes').mockResolvedValue([{ label: 'Chosen fix', run: action }]);
    const error = vi.spyOn(plugin, 'showProblemError');
    const menus: Menu[] = [];
    vi.spyOn(Menu.prototype, 'showAtMouseEvent').mockImplementation(function recordMenu(this: Menu): Menu {
      menus.push(this);
      return this;
    });
    function click(): void {
      ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('[aria-label="Quick fixes for Missing"]')).click();
    }
    click();
    await settle();
    const menu = ensureNonNullable(menus[0]);
    expect(menu.menuItems__[0]?.title__).toBe('Chosen fix');
    ensureNonNullable(ensureNonNullable(menu.menuItems__[0]).onClick__)(new MouseEvent('click'));
    await settle();
    expect(action).toHaveBeenCalledOnce();
    action.mockRejectedValue(new Error('Cannot apply'));
    ensureNonNullable(ensureNonNullable(menu.menuItems__[0]).onClick__)(new MouseEvent('click'));
    await settle();
    expect(error).toHaveBeenCalledWith(new Error('Cannot apply'));
    fixes.mockRejectedValue(new Error('Cannot load'));
    click();
    await settle();
    expect(error).toHaveBeenCalledWith(new Error('Cannot load'));
    expect(view.contentEl.querySelector<HTMLButtonElement>('[aria-label="Quick fixes for Missing"]')?.disabled).toBe(false);
    view.unload();
    plugin.unload();
  });

  it('collapses a large file group, toggles groups, and pages groups and rows', async () => {
    const { plugin, problem, problems, view } = await fixture();
    function header(): HTMLButtonElement {
      return ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-group-header'));
    }
    function rowCount(): number {
      return view.contentEl.querySelectorAll('.vault-caretaker-row').length;
    }
    function button(text: string): HTMLButtonElement {
      return ensureNonNullable([...view.contentEl.querySelectorAll<HTMLButtonElement>('button')].find((candidate) => candidate.textContent.startsWith(text)));
    }
    expect(header().getAttribute('aria-expanded')).toBe('true');
    expect(header().textContent).toBe('Folder/Source.md1');
    expect(rowCount()).toBe(1);
    header().click();
    expect(header().getAttribute('aria-expanded')).toBe('false');
    expect(rowCount()).toBe(0);
    header().click();
    expect(rowCount()).toBe(1);

    // Another note: the toggles above are remembered for Folder/Source.md.
    const many = Array.from({ length: PROBLEMS_PAGE_SIZE + 5 }, (_, index) => ({ ...problem, row: { ...problem.row, id: String(index), sourcePath: 'Folder/Large.md' } }));
    problems.splice(0, problems.length, ...many);
    view.refresh();
    expect(view.contentEl.textContent).toContain(`${String(many.length)} problem(s) in 1 file(s)`);
    expect(header().getAttribute('aria-expanded')).toBe('false');
    expect(rowCount()).toBe(0);
    button('Expand all').click();
    expect(rowCount()).toBe(PROBLEMS_PAGE_SIZE);
    button('Show 5 more').click();
    expect(rowCount()).toBe(many.length);
    button('Collapse all').click();
    expect(rowCount()).toBe(0);

    const files = Array.from({ length: PROBLEMS_PAGE_SIZE + 1 }, (_, index) => ({ ...problem, row: { ...problem.row, id: String(index), sourcePath: `Note ${String(index).padStart(3, '0')}.md` } }));
    problems.splice(0, problems.length, ...files);
    view.refresh();
    expect(view.contentEl.querySelectorAll('.vault-caretaker-group')).toHaveLength(PROBLEMS_PAGE_SIZE);
    button('Show 1 more').click();
    expect(view.contentEl.querySelectorAll('.vault-caretaker-group')).toHaveLength(files.length);
    view.unload();
    plugin.unload();
  });

  it('groups by kind, naming the note on each row', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems.push({ ...problem, message: 'Unclosed code span', row: { ...problem.row, id: '2', kind: 'syntax' } });
    view.refresh();
    const grouping = ensureNonNullable(view.contentEl.querySelector<HTMLSelectElement>('select[aria-label="Group by"]'));
    grouping.value = 'kind';
    grouping.dispatchEvent(new Event('change'));
    const titles = [...view.contentEl.querySelectorAll('.vault-caretaker-group-title')].map((title) => title.textContent);
    expect(titles).toEqual(['Links', 'Syntax']);
    expect(view.contentEl.textContent).toContain('2 problem(s) in 2 kind(s)');
    expect(view.contentEl.textContent).toContain('Folder/Source.md, Line 1: Unclosed code span');
    grouping.value = 'file';
    grouping.dispatchEvent(new Event('change'));
    expect([...view.contentEl.querySelectorAll('.vault-caretaker-group-title')].map((title) => title.textContent)).toEqual(['Folder/Source.md']);
    view.unload();
    plugin.unload();
  });

  it('labels near misses and planned notes, hides planned notes on request, and re-classifies after a vault change', async () => {
    const { app, file, plugin, problem, problems, view } = await fixture();
    problems.push({ ...problem, message: 'Cannot resolve Sources', row: { ...problem.row, id: '2', link: 'Sources', position: { end: { col: 11, line: 1, offset: 31 }, start: { col: 0, line: 1, offset: 20 } } } });
    // An edit that leaves aliases and titles alone keeps the classes.
    app.metadataCache.trigger('changed', file, '', {});
    view.refresh();
    function labels(): (null | string)[] {
      return [...view.contentEl.querySelectorAll('.vault-caretaker-missing-target')].map((label) => label.textContent);
    }
    expect(labels()).toEqual(['Planned note', 'Near miss']);
    const hidePlanned = ensureNonNullable(view.contentEl.querySelector<HTMLInputElement>(':scope .vault-caretaker-hide-planned > input'));
    hidePlanned.checked = true;
    hidePlanned.dispatchEvent(new Event('change'));
    expect(labels()).toEqual(['Near miss']);
    expect(view.contentEl.textContent).toContain('1 problem(s) in 1 file(s), 1 planned note link(s) hidden');
    await app.vault.create('Missing.md', '');
    // The known classes stay until the vault has been quiet for a while.
    expect(labels()).toEqual(['Near miss']);
    await vi.waitFor(() => {
      expect(labels()).toEqual(['Near miss', 'Near miss']);
    }, { timeout: PROBLEMS_CLASSIFY_QUIET_IN_MILLISECONDS * 2 });
    hidePlanned.checked = false;
    hidePlanned.dispatchEvent(new Event('change'));
    expect(view.contentEl.textContent).not.toContain('hidden');
    view.unload();
    plugin.unload();
  });

  it('refreshes existing views when the ignored paths change', async () => {
    const { app, leaf, plugin, view } = await fixture();
    leaf.view = view;
    vi.spyOn(app.workspace, 'getLeavesOfType').mockReturnValue([leaf, app.workspace.getLeaf(false)]);
    await ensureNonNullable(plugin.settingsComponent).editAndSave((settings) => {
      settings.ignoredPaths = ['Folder/**', 'archive'];
    });
    expect(view.contentEl.textContent).toContain('No problems match');
    const command = PluginHost.fromOriginalType2__(plugin).commands__.get('open-problems');
    command?.callback?.();
    await settle();
    view.unload();
    plugin.unload();
  });
});

describe('Problems panel in blocks', () => {
  /**
  A clock on which every step passes the deadline of its block.
  */
  function runEveryStepInItsOwnBlock(): void {
    let now = 0;
    readClock.mockImplementation(() => {
      now += 1000;
      return now;
    });
  }

  function titles(view: ProblemsView): (null | string)[] {
    return [...view.contentEl.querySelectorAll('.vault-caretaker-group-title')].map((title) => title.textContent);
  }

  it('lists, classifies and draws a step per task, and ends with everything shown', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems.splice(0, problems.length, ...['c.md', 'a.md', 'b.md'].map((sourcePath) => ({ ...problem, row: { ...problem.row, link: `Gone ${sourcePath}`, sourcePath } })));
    runEveryStepInItsOwnBlock();
    view.refresh();
    expect(titles(view)).toEqual([]);
    expect(view.contentEl.textContent).toContain('Listing the problems...');
    // A second render before the next task still goes on once.
    view.refresh();
    await vi.waitFor(() => {
      expect(titles(view)).toEqual(['a.md', 'b.md', 'c.md']);
      expect(view.contentEl.querySelectorAll('.vault-caretaker-missing-target')).toHaveLength(3);
    });
    expect(view.contentEl.textContent).toContain('3 problem(s) in 3 file(s)');
    expect(view.contentEl.textContent).not.toContain('Listing the problems...');
    // Fix all and Export take every problem, read or not.
    problems.push({ ...problem, row: { ...problem.row, sourcePath: 'd.md' } });
    publish(plugin, 'd.md');
    expect(view.getShown().problems).toHaveLength(4);
    view.unload();
    plugin.unload();
  });

  it('draws in the block that reads the last of the list when there is time left', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems.push({ ...problem, row: { ...problem.row, sourcePath: 'Other.md' } });
    runEveryStepInItsOwnBlock();
    view.refresh();
    expect(titles(view)).not.toContain('Other.md');
    readClock.mockReset();
    readClock.mockReturnValue(0);
    await vi.waitFor(() => {
      expect(titles(view)).toEqual([problem.row.sourcePath, 'Other.md']);
    });
    view.unload();
    plugin.unload();
  });

  it('shows a part of a long list while it reads the rest', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems.splice(0, problems.length, ...Array.from({ length: 5 }, (_, index) => ({ ...problem, row: { ...problem.row, sourcePath: `${String(index)}.md` } })));
    const wallClock = vi.spyOn(Date, 'now');
    let now = 0;
    wallClock.mockImplementation(() => {
      now += PROBLEMS_RENDER_THROTTLE_IN_MILLISECONDS;
      return now;
    });
    runEveryStepInItsOwnBlock();
    const summaries = new Set<null | string>();
    const observer = new MutationObserver(() => {
      summaries.add(view.contentEl.querySelector('.vault-caretaker-summary')?.textContent ?? null);
    });
    observer.observe(view.contentEl, { childList: true, subtree: true });
    try {
      view.refresh();
      await vi.waitFor(() => {
        expect(titles(view)).toHaveLength(5);
      });
      expect(summaries).toContain('5 problem(s) in 5 file(s)');
      expect(summaries.size).toBeGreaterThan(1);
    } finally {
      observer.disconnect();
      wallClock.mockRestore();
      view.unload();
      plugin.unload();
    }
  });

  it('leaves the rest for later while it is not shown', async () => {
    const { plugin, problem, problems, view } = await fixture();
    const paths = ['a.md', 'b.md', 'c.md'];
    problems.splice(0, problems.length, ...paths.map((sourcePath) => ({ ...problem, row: { ...problem.row, link: 'Never seen', sourcePath } })));
    runEveryStepInItsOwnBlock();
    view.refresh();
    isElementShown.mockReturnValue(false);
    await settle();
    await settle();
    expect(titles(view)).toEqual([]);
    isElementShown.mockReturnValue(true);
    view.onResize();
    await vi.waitFor(() => {
      expect(titles(view)).toEqual(paths);
    });
    view.unload();
    plugin.unload();
  });

  it('drops the rest when it closes', async () => {
    const { plugin, problem, problems, view } = await fixture();
    runEveryStepInItsOwnBlock();
    // One path is read in one block, so closing right after the refresh stops the classifying.
    problems.splice(0, problems.length, { ...problem, row: { ...problem.row, link: 'Another one' } });
    view.refresh();
    view.unload();
    await settle();
    await settle();
    expect(titles(view)).toEqual([problem.row.sourcePath]);
    expect(view.contentEl.querySelector('.vault-caretaker-missing-target')).toBeNull();

    // Closing stops the reading too.
    problems.push({ ...problem, row: { ...problem.row, sourcePath: 'b.md' } }, { ...problem, row: { ...problem.row, sourcePath: 'c.md' } });
    view.refresh();
    const render = spyOnRender(view);
    await settle();
    expect(render).not.toHaveBeenCalled();
    plugin.unload();
  });

  it('draws again only the groups that changed, and a click acts on the problem listed now', async () => {
    const { plugin, problem, problems, view } = await fixture();
    problems.push({ ...problem, row: { ...problem.row, id: '2', sourcePath: 'Other.md' } });
    view.refresh();
    function sections(): Element[] {
      return [...view.contentEl.querySelectorAll('.vault-caretaker-group')];
    }
    const before = sections();
    expect(titles(view)).toEqual(['Folder/Source.md', 'Other.md']);
    // The first note judged again with the same result, the second with another one, and a new note between them.
    const judgedAgain = { ...problem, row: { ...problem.row } };
    problems.splice(0, problems.length, judgedAgain, { ...problem, message: 'Cannot resolve Another', row: { ...problem.row, id: '2', sourcePath: 'Other.md' } }, { ...problem, row: { ...problem.row, id: '3', sourcePath: 'New.md' } });
    view.refresh();
    const after = sections();
    expect(titles(view)).toEqual(['Folder/Source.md', 'New.md', 'Other.md']);
    expect(after[0]).toBe(before[0]);
    expect(after[2]).not.toBe(before[1]);
    expect(view.contentEl.textContent).toContain('Cannot resolve Another');
    const getFixes = vi.spyOn(ensureNonNullable(plugin.problemFixes), 'getFixes').mockResolvedValue([]);
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('[aria-label^="Quick fixes for"]')).click();
    await settle();
    expect(getFixes.mock.calls[0]?.[0]).toBe(judgedAgain);
    // A group that is gone leaves the others in place.
    problems.shift();
    view.refresh();
    expect(sections()).toEqual(after.slice(1));
    view.unload();
    plugin.unload();
  });
});

describe('Fix all unambiguous', () => {
  function clickFixAll(view: ProblemsView): void {
    ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-fix-all')).click();
  }

  it('plans over every shown problem, previews the plan and applies it once confirmed', async () => {
    const { plugin, problem, problems, view } = await fixture();
    const hidden: LinkProblem = { ...problem, row: { ...problem.row, id: '2', sourcePath: 'Elsewhere/Other.md' } };
    problems.push(hidden);
    const fixes = ensureNonNullable(plugin.problemFixes);
    const plan: UnambiguousFixPlan = { edits: [{ after: '[[Found|Caption]]', before: '[[Missing|Caption]]', path: problem.row.sourcePath }], fixes: [{ label: 'Use Found.md', problem }], moves: [], normalizations: [], pluginRemovals: [], renames: [] };
    const planFixes = vi.spyOn(fixes, 'planUnambiguousFixes').mockResolvedValue(plan);
    const apply = vi.spyOn(fixes, 'applyPlan').mockResolvedValue();
    const folder = ensureNonNullable(view.contentEl.querySelector('input'));
    folder.value = 'Folder';
    folder.dispatchEvent(new Event('input'));
    checkConfirmed.mockResolvedValueOnce(false);
    clickFixAll(view);
    await settle();
    expect(planFixes).toHaveBeenCalledWith([problem]);
    const params = ensureNonNullable(checkConfirmed.mock.calls[0])[0];
    expect(params.okButtonText).toBe('Apply 1 fix(es)');
    const preview = document.createElement('div');
    preview.append(params.message);
    expect(preview.textContent).toContain('1 fix(es) in 1 note(s). 0 shown problem(s) need a choice');
    expect(preview.textContent).toContain('Folder/Source.md, Line 1: Use Found.md');
    expect(apply).not.toHaveBeenCalled();
    checkConfirmed.mockResolvedValueOnce(true);
    clickFixAll(view);
    await settle();
    expect(apply).toHaveBeenCalledWith(plan);
    plugin.unload();
  });

  it('says when nothing has exactly one fix, lists only the first fixes of a long plan, and reports errors', async () => {
    const { plugin, problem, view } = await fixture();
    const fixes = ensureNonNullable(plugin.problemFixes);
    const message = vi.spyOn(plugin, 'showMessage');
    const error = vi.spyOn(plugin, 'showProblemError');
    const planFixes = vi.spyOn(fixes, 'planUnambiguousFixes').mockResolvedValue({ edits: [], fixes: [], moves: [], normalizations: [], pluginRemovals: [], renames: [] });
    checkConfirmed.mockClear();
    clickFixAll(view);
    await settle();
    expect(message).toHaveBeenCalledWith('No shown problem has exactly one quick fix: choose each fix by hand.');
    expect(checkConfirmed).not.toHaveBeenCalled();
    planFixes.mockResolvedValue({ edits: [], fixes: Array.from({ length: FIX_PREVIEW_LIMIT + 2 }, (_value, index) => ({ label: `Fix ${String(index)}`, problem })), moves: [{ newPath: 'a.png', oldPath: 'A/a.png' }], normalizations: [], pluginRemovals: [], renames: [] });
    checkConfirmed.mockResolvedValueOnce(false);
    clickFixAll(view);
    await settle();
    const preview = document.createElement('div');
    preview.append(ensureNonNullable(checkConfirmed.mock.calls[0])[0].message);
    expect(preview.querySelectorAll('li')).toHaveLength(FIX_PREVIEW_LIMIT);
    expect(preview.textContent).toContain('And 2 more.');
    expect(preview.textContent).toContain('by moving 1 attachment(s).');
    expect(preview.textContent).toContain('One Undo reverts every move.');
    planFixes.mockRejectedValue(new Error('Cannot plan'));
    clickFixAll(view);
    await settle();
    expect(error).toHaveBeenCalledWith(new Error('Cannot plan'));
    expect(ensureNonNullable(view.contentEl.querySelector<HTMLButtonElement>('.vault-caretaker-fix-all')).disabled).toBe(false);
    plugin.problemFixes = null;
    clickFixAll(view);
    await settle();
    expect(planFixes).toHaveBeenCalledTimes(3);
    plugin.unload();
  });
});

describe('renderFixPreview', () => {
  function previewText(plan: Omit<UnambiguousFixPlan, 'fixes'>): string {
    const preview = document.createElement('div');
    preview.append(renderFixPreview({ ...plan, fixes: [] }, 0));
    return preview.textContent;
  }

  it('says what Undo reverts, and that a name stored in Unicode NFC is not among it', () => {
    const edit = { after: 'b', before: 'a', path: 'N.md' };
    expect(previewText({ edits: [edit], moves: [], normalizations: [], pluginRemovals: [], renames: [] })).toContain('One Undo reverts every note.');
    expect(previewText({ edits: [edit], moves: [], normalizations: ['й.md'], pluginRemovals: [], renames: [] })).toContain('One Undo reverts every note, but not the names stored in Unicode NFC.');
    expect(previewText({ edits: [], moves: [], normalizations: ['й.md'], pluginRemovals: [], renames: [] })).toContain('by storing 1 name(s) in Unicode NFC. 0 shown problem(s) need a choice and are left as they are. Storing a name in Unicode NFC has no Undo.');
    expect(previewText({ edits: [], moves: [], normalizations: ['й.md'], pluginRemovals: ['gone'], renames: [{ newPath: 'a-b.md', oldPath: 'a:b.md' }] })).toContain('One Undo reverts every rename and removed plugin id, but not the names stored in Unicode NFC.');
  });
});
