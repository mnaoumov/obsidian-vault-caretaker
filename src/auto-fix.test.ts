import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  PluginManifest,
  Reference,
  TFile
} from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { MarkdownView } from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkEngine } from './link-engine.ts';
import type { ProblemFixes } from './problem-fixes.ts';

import {
  AutoFixComponent,
  getProblemKey
} from './auto-fix-component.ts';
import { CheckFixMode } from './check-fix-mode.ts';
import { CheckFixer } from './check-fixer.ts';
import { VAULT_SCOPE } from './check-scope.ts';
import { CheckMode } from './plugin-settings.ts';
import { Plugin } from './plugin.ts';

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn<() => Promise<boolean>>() }));
vi.mock('@mnaoumov/obsidian-lib/modals/confirm', () => ({ confirm }));

interface Fixture {
  readonly app: AppOriginal;
  readonly note: TFile;
  readonly plugin: Plugin;
}

interface FocusedEditor {
  readonly blur: () => void;
}

interface NoticeOwner {
  readonly pluginNoticeComponent: NoticeSink;
}

interface NoticeSink {
  readonly showNotice: (message: string) => void;
}

const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.15.1', name: 'Vault Caretaker', version: '0.0.0' };
const TIMEOUT_IN_MILLISECONDS = 60_000;
const SETTLE_TURNS = 10;
const UNCLOSED = '---\ntitle: "Unclosed\ntags: [a]\n---\n';
const CLOSED = '---\ntitle: "Unclosed"\ntags: [a]\n---\n';
const AUTO_FIX_QUOTES = { 'unterminated-quote': CheckFixMode.AutoFix };

async function fixture(data: object): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  Object.assign(app.vault.adapter, { files: {} });
  const note = await app.vault.create('Syntax.md', UNCLOSED);
  app.metadataCache.getBacklinksForFile = vi.fn((): CustomArrayDict<Reference> => castTo({ keys: () => [] }));
  vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
    callback();
  });
  const plugin = new Plugin(app, manifest);
  vi.spyOn(plugin, 'loadData').mockResolvedValue({ pathCompatibilityPlatforms: [], ...data });
  vi.spyOn(plugin, 'saveData').mockResolvedValue();
  await plugin.onload();
  await settle();
  return { app, note, plugin };
}

function focusEditorOn(app: AppOriginal, note: TFile): FocusedEditor {
  const view = new MarkdownView(app.workspace.getLeaf(false));
  view.file = note;
  let hasFocus = true;
  vi.spyOn(view.editor, 'hasFocus').mockImplementation(() => hasFocus);
  const getLeavesOfType = app.workspace.getLeavesOfType.bind(app.workspace);
  const getLeaves = vi.spyOn(app.workspace, 'getLeavesOfType').mockImplementation((type) => type === 'markdown' ? castTo([{ view }, { view: {} }]) : getLeavesOfType(type));
  return {
    blur(): void {
      // The tab is closed too, so the fix is written to the file rather than to its editor.
      hasFocus = false;
      getLeaves.mockRestore();
    }
  };
}

async function settle(): Promise<void> {
  for (let index = 0; index < SETTLE_TURNS; index++) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, 0);
    });
  }
}

afterEach(() => {
  confirm.mockReset();
});

describe('Fix modes in continuous mode', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it('fixes a problem of an auto-fix check as soon as it is found', async () => {
    const { app, note, plugin } = await fixture({ checkFixModes: AUTO_FIX_QUOTES });
    expect(await app.vault.read(note)).toBe(CLOSED);
    plugin.unload();
  });

  it('leaves a report-only problem, then fixes it once its check is set to fix automatically', async () => {
    const { app, note, plugin } = await fixture({});
    expect(await app.vault.read(note)).toBe(UNCLOSED);
    await ensureNonNullable(plugin.settingsComponent).editAndSave((settings) => {
      settings.checkFixModes = AUTO_FIX_QUOTES;
    });
    await settle();
    expect(await app.vault.read(note)).toBe(CLOSED);
    plugin.unload();
  });

  it('waits while the note\'s editor has focus, and fixes it once another tab is active', async () => {
    const { app, note, plugin } = await fixture({});
    const editor = focusEditorOn(app, note);
    const plan = vi.spyOn(ensureNonNullable(plugin.problemFixes), 'planUnambiguousFixes');
    await ensureNonNullable(plugin.settingsComponent).editAndSave((settings) => {
      settings.checkFixModes = AUTO_FIX_QUOTES;
    });
    await settle();
    expect(plan).not.toHaveBeenCalled();
    app.workspace.trigger('active-leaf-change', null);
    await settle();
    expect(plan).not.toHaveBeenCalled();
    editor.blur();
    app.workspace.trigger('active-leaf-change', null);
    await settle();
    expect(await app.vault.read(note)).toBe(CLOSED);
    plugin.unload();
  });

  it('tries a problem once, and drops what it tried once the note lists nothing', async () => {
    const { app, note, plugin } = await fixture({ checkFixModes: { 'broken-link': CheckFixMode.AutoFix } });
    const plan = vi.spyOn(ensureNonNullable(plugin.problemFixes), 'planUnambiguousFixes');
    const engine = ensureNonNullable(plugin.linkEngine);
    await app.vault.modify(note, '[[Missing]]');
    await settle();
    expect(engine.getProblems(note.path).map((problem) => problem.row.kind)).toEqual(['link']);
    expect(plan).toHaveBeenCalledOnce();
    app.metadataCache.trigger('changed', note, '[[Missing]]', {});
    await settle();
    expect(plan).toHaveBeenCalledOnce();
    await app.vault.modify(note, '');
    await settle();
    expect(engine.getProblems(note.path)).toEqual([]);
    await app.vault.modify(note, '[[Missing]]');
    await settle();
    expect(plan).toHaveBeenCalledTimes(2);
    plugin.unload();
  });

  it('says why an automatic fix failed', async () => {
    const { app, note, plugin } = await fixture({});
    vi.spyOn(ensureNonNullable(plugin.problemFixes), 'applyPlan').mockRejectedValue(new Error('conflict'));
    const showNotice = vi.spyOn(castTo<NoticeOwner>(plugin).pluginNoticeComponent, 'showNotice');
    await ensureNonNullable(plugin.settingsComponent).editAndSave((settings) => {
      settings.checkFixModes = AUTO_FIX_QUOTES;
    });
    await settle();
    expect(showNotice).toHaveBeenCalledWith('Error: conflict');
    expect(await app.vault.read(note)).toBe(UNCLOSED);
    plugin.unload();
  });
});

describe('Fix modes on demand', { timeout: TIMEOUT_IN_MILLISECONDS }, () => {
  it('fixes at the end of a check command', async () => {
    const auto = await fixture({ checkFixModes: AUTO_FIX_QUOTES, checkMode: CheckMode.OnDemand });
    expect(await auto.app.vault.read(auto.note)).toBe(UNCLOSED);
    await auto.plugin.runCheck(VAULT_SCOPE);
    expect(await auto.app.vault.read(auto.note)).toBe(CLOSED);
    auto.plugin.unload();
  });

  it('asks first for a fix-on-confirm check', async () => {
    const asked = await fixture({ checkFixModes: { 'unterminated-quote': CheckFixMode.FixOnConfirm }, checkMode: CheckMode.OnDemand });
    confirm.mockResolvedValueOnce(false);
    await asked.plugin.runCheck(VAULT_SCOPE);
    expect(await asked.app.vault.read(asked.note)).toBe(UNCLOSED);
    confirm.mockResolvedValueOnce(true);
    await asked.plugin.runCheck({ kind: 'file', path: 'Syntax.md' });
    expect(await asked.app.vault.read(asked.note)).toBe(CLOSED);
    expect(confirm).toHaveBeenCalledTimes(2);
    asked.plugin.unload();
  });

  it('says why a fix at the end of a check failed', async () => {
    const { plugin } = await fixture({ checkFixModes: AUTO_FIX_QUOTES, checkMode: CheckMode.OnDemand });
    vi.spyOn(ensureNonNullable(plugin.problemFixes), 'applyPlan').mockRejectedValue(new Error('conflict'));
    const showNotice = vi.spyOn(castTo<NoticeOwner>(plugin).pluginNoticeComponent, 'showNotice');
    await plugin.runCheck(VAULT_SCOPE);
    expect(showNotice).toHaveBeenCalledWith('Error: conflict');
    plugin.unload();
  });
});

describe('Continuous fixer lifecycle', () => {
  it('stops following the engine when it unloads', () => {
    const app = App.createConfigured__().asOriginalType__();
    const ref = {};
    const engine = castTo<LinkEngine>({ getAllProblems: () => [], offref: vi.fn(), onChanged: vi.fn(() => ref) });
    const fixer = new CheckFixer({ confirmPlan: vi.fn(), getMode: (): CheckFixMode => CheckFixMode.ReportOnly, problemFixes: castTo<ProblemFixes>({}) });
    const component = new AutoFixComponent({ app, engine, fixer, isFollowed: (): boolean => false, onError: vi.fn() });
    component.load();
    component.fixAll();
    component.unload();
    expect(engine.offref).toHaveBeenCalledWith(ref);
  });
});

describe('Problem keys', () => {
  it('name a web address problem by its kind', () => {
    expect(getProblemKey({
      cause: null,
      externalUrl: { detail: 'HTTP 404', movedTo: null, status: 'gone', url: 'https://example.com' },
      message: 'gone',
      row: { id: 'a', key: null, kind: 'external-url', link: 'https://example.com', position: null, sourcePath: 'Note.md', target: null, targetPath: null },
      status: 'standing'
    })).toBe('external-url\0gone\0https://example.com');
  });
});
