import type { DataHandler } from '@mnaoumov/obsidian-lib/data-handler';
import type {
  DataAdapter,
  Stat
} from 'obsidian';

import { FILE_SYSTEM_TIMEOUT_MESSAGE } from '@mnaoumov/obsidian-lib/file-system-timeout';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  LEGACY_PLUGIN_ID,
  LegacyDataImportingDataHandler
} from './legacy-data-import.ts';

const LEGACY_PATH = `.obsidian/plugins/${LEGACY_PLUGIN_ID}/data.json`;
const FILE_STAT: Stat = { ctime: 0, mtime: 0, size: 0, type: 'file' };

interface Setup {
  readonly handler: LegacyDataImportingDataHandler;
  readonly inner: DataHandler;
  readonly onImported: ReturnType<typeof vi.fn>;
}

function createSetup(ownData: unknown, files: ReadonlyMap<string, string>, hasRecoveryStore = false): Setup {
  const inner: DataHandler = {
    loadData: vi.fn(async () => {
      await noopAsync();
      return ownData;
    }),
    ...(hasRecoveryStore && { recoveryStore: null }),
    saveData: vi.fn(noopAsync)
  };
  const onImported = vi.fn();
  const handler = new LegacyDataImportingDataHandler({
    adapter: {
      read: async (path: string): Promise<string> => {
        await noopAsync();
        return files.get(path) ?? '';
      },
      stat: async (path: string): Promise<null | Stat> => {
        await noopAsync();
        return files.has(path) ? FILE_STAT : null;
      }
    },
    configDirectory: '.obsidian',
    inner,
    legacyPluginId: LEGACY_PLUGIN_ID,
    onImported
  });
  return { handler, inner, onImported };
}

describe('LegacyDataImportingDataHandler', () => {
  it('keeps its own data and never reads the old file then', async () => {
    const { handler, onImported } = createSetup({ checkMode: 'OnDemand' }, new Map([[LEGACY_PATH, '{"checkMode":"Continuous"}']]));
    await expect(handler.loadData()).resolves.toEqual({ checkMode: 'OnDemand' });
    expect(onImported).not.toHaveBeenCalled();
  });

  it('imports the old plugin data, the library record included, when it has none', async () => {
    const legacy = { __obsidianLib: { version: 1 }, checkMode: 'OnDemand' };
    const { handler, onImported } = createSetup(undefined, new Map([[LEGACY_PATH, JSON.stringify(legacy)]]));
    await expect(handler.loadData()).resolves.toEqual(legacy);
    expect(onImported).toHaveBeenCalledWith(LEGACY_PATH);
  });

  it('answers what its own handler answered when there is nothing to import', async () => {
    await expect(createSetup(null, new Map()).handler.loadData()).resolves.toBeNull();
    await expect(createSetup(undefined, new Map([[LEGACY_PATH, '[1]']])).handler.loadData()).resolves.toBeUndefined();
    await expect(createSetup(undefined, new Map([[LEGACY_PATH, 'null']])).handler.loadData()).resolves.toBeUndefined();
    await expect(createSetup(undefined, new Map([[LEGACY_PATH, '"text"']])).handler.loadData()).resolves.toBeUndefined();
  });

  it('fails the load rather than losing the old settings when the vault stays too busy', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const onImported = vi.fn();
      const read = vi.fn<(path: string) => Promise<string>>().mockRejectedValue(new Error(FILE_SYSTEM_TIMEOUT_MESSAGE));
      const handler = new LegacyDataImportingDataHandler({
        adapter: { read, stat: (): Promise<Stat> => Promise.resolve(FILE_STAT) },
        configDirectory: '.obsidian',
        inner: { loadData: (): Promise<null> => Promise.resolve(null), saveData: noopAsync },
        legacyPluginId: LEGACY_PLUGIN_ID,
        onImported
      });
      const failed = expect(handler.loadData()).rejects.toThrow(FILE_SYSTEM_TIMEOUT_MESSAGE);
      await vi.runAllTimersAsync();
      await failed;
      expect(onImported).not.toHaveBeenCalled();

      read.mockReset().mockRejectedValueOnce(new Error(FILE_SYSTEM_TIMEOUT_MESSAGE)).mockResolvedValue('{"checkMode":"OnDemand"}');
      const loaded = handler.loadData();
      await vi.runAllTimersAsync();
      await expect(loaded).resolves.toEqual({ checkMode: 'OnDemand' });
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('fails the load when the old file is locked, before the read or during it', async () => {
    const locked = new Error('EBUSY: resource busy or locked');
    const onImported = vi.fn();
    const adapter = {
      exists: vi.fn<DataAdapter['exists']>().mockResolvedValue(false),
      read: vi.fn<DataAdapter['read']>().mockRejectedValue(locked),
      stat: vi.fn<DataAdapter['stat']>().mockRejectedValueOnce(locked).mockResolvedValue(FILE_STAT)
    };
    const handler = new LegacyDataImportingDataHandler({
      adapter,
      configDirectory: '.obsidian',
      inner: { loadData: (): Promise<null> => Promise.resolve(null), saveData: noopAsync },
      legacyPluginId: LEGACY_PLUGIN_ID,
      onImported
    });
    await expect(handler.loadData()).rejects.toBe(locked);
    expect(adapter.read).not.toHaveBeenCalled();
    await expect(handler.loadData()).rejects.toBe(locked);
    expect(adapter.read).toHaveBeenCalledOnce();
    expect(onImported).not.toHaveBeenCalled();
  });

  it('skips an old file that does not parse', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { handler, onImported } = createSetup(undefined, new Map([[LEGACY_PATH, '{']]));
    await expect(handler.loadData()).resolves.toBeUndefined();
    expect(onImported).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('saves through its own handler and shares its recovery store', async () => {
    const { handler, inner } = createSetup(undefined, new Map());
    await handler.saveData({ a: 1 });
    expect(inner.saveData).toHaveBeenCalledWith({ a: 1 });
    expect(handler.recoveryStore).toBeNull();
    expect(createSetup(undefined, new Map(), true).handler.recoveryStore).toBeNull();
  });
});
