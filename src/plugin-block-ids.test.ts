import type { PluginManifest } from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  App,
  Plugin as PluginHost
} from 'obsidian-test-mocks/obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ReadableBlockIdComponentConstructorParams } from './readable-block-id-component.ts';

import { Plugin } from './plugin.ts';

/**
 The plugin's private block id component, as the plugin itself reaches it.
 */
interface ComponentOwner {
  readonly readableBlockIdComponent: ParamsOwner;
}

interface ConfirmCall {
  readonly message: string;
}

interface ParamsOwner {
  readonly params: ReadableBlockIdComponentConstructorParams;
}

interface SelectItemCall {
  readonly items: readonly unknown[];
  readonly itemTextFunction: (item: unknown) => string;
}

const { confirm, selectItem } = vi.hoisted(() => ({
  confirm: vi.fn<(params: ConfirmCall) => Promise<boolean>>(),
  selectItem: vi.fn<(params: SelectItemCall) => Promise<unknown>>()
}));
vi.mock('@mnaoumov/obsidian-lib/modals/confirm', () => ({ confirm }));
vi.mock('@mnaoumov/obsidian-lib/modals/select-item', () => ({ selectItem }));

const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.15.1', name: 'Vault Caretaker', version: '0.0.0' };

/**
 Loading the whole plugin can pass Vitest's 5 s default on a loaded machine, though no assertion is slow.
 */
const PLUGIN_LOAD_TIMEOUT_IN_MILLISECONDS = 60_000;

async function loadPlugin(): Promise<Plugin> {
  const app = App.createConfigured__().asOriginalType__();
  app.metadataCache.resolvedLinks = {};
  const plugin = new Plugin(app, manifest);
  await plugin.onload();
  return plugin;
}

beforeEach(() => {
  confirm.mockReset();
  selectItem.mockReset();
});

describe('Block id renames from a JSON list', { timeout: PLUGIN_LOAD_TIMEOUT_IN_MILLISECONDS }, () => {
  it('offers the vault\'s JSON files, previews the list and renames it with one Undo', async () => {
    const plugin = await loadPlugin();
    const note = await plugin.app.vault.create('Note.md', 'Photo ^k3x9q2\n');
    await plugin.app.vault.create('b.json', '[{ "note": "Note.md", "oldId": "k3x9q2", "newId": "photo" }]');
    await plugin.app.vault.create('a.json', '[]');
    selectItem.mockImplementation(({ items, itemTextFunction }) => {
      expect(items.map((item) => itemTextFunction(item))).toEqual(['a.json', 'b.json']);
      return Promise.resolve(items[1]);
    });
    confirm.mockResolvedValue(true);
    PluginHost.fromOriginalType2__(plugin).commands__.get('rename-block-ids-from-list')?.checkCallback?.(false);
    await vi.waitFor(async () => {
      expect(await plugin.app.vault.read(note)).toBe('Photo ^photo\n');
    });
    expect(confirm.mock.calls[0]?.[0].message).toBe('Rename 1 block id(s) in 1 note(s), with every link to them? One Undo reverts them all.');
    const { params } = castTo<ComponentOwner>(plugin).readableBlockIdComponent;
    await params.undoEdits([{ after: 'Photo ^photo\n', before: 'Photo ^k3x9q2\n', path: 'Note.md' }]);
    expect(await plugin.app.vault.read(note)).toBe('Photo ^k3x9q2\n');
    expect(params.isOfferEnabled()).toBe(true);
  });

  it('renames nothing when no file is chosen or the preview is declined, and reports a list at fault', async () => {
    const plugin = await loadPlugin();
    const note = await plugin.app.vault.create('Note.md', 'Photo ^k3x9q2\n');
    const list = await plugin.app.vault.create('list.json', '[{ "note": "Note.md", "oldId": "k3x9q2", "newId": "photo" }]');
    const error = vi.spyOn(plugin, 'showProblemError').mockImplementation(vi.fn());
    selectItem.mockResolvedValueOnce(null);
    await plugin.renameBlockIdsFromList();
    selectItem.mockResolvedValueOnce(list);
    confirm.mockResolvedValueOnce(false);
    await plugin.renameBlockIdsFromList();
    expect(await plugin.app.vault.read(note)).toBe('Photo ^k3x9q2\n');
    const broken = await plugin.app.vault.create('broken.json', '{');
    selectItem.mockResolvedValueOnce(broken);
    await plugin.renameBlockIdsFromList();
    expect(ensureNonNullable(error.mock.calls[0])[0]).toMatch(/^Cannot rename the block ids:\nThe list is not valid JSON: /u);
    const failure = new Error('read failed');
    vi.spyOn(plugin.app.vault, 'read').mockRejectedValueOnce(failure);
    selectItem.mockResolvedValueOnce(list);
    await plugin.renameBlockIdsFromList();
    expect(ensureNonNullable(error.mock.calls[1])[0]).toBe(failure);
  });
});
