import type { DataHandler } from '@mnaoumov/obsidian-lib/data-handler';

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
      exists: async (path: string): Promise<boolean> => {
        await noopAsync();
        return files.has(path);
      },
      read: async (path: string): Promise<string> => {
        await noopAsync();
        return files.get(path) ?? '';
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
        adapter: { exists: (): Promise<boolean> => Promise.resolve(true), read },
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
