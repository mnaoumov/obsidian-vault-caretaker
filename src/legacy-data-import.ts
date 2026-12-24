import type { DataHandler } from '@mnaoumov/obsidian-lib/data-handler';
import type { SettingsRecoveryStore } from '@mnaoumov/obsidian-lib/settings-recovery';

import type { OldPluginDataAdapter } from './old-plugin-data.ts';

import { readOldPluginData } from './old-plugin-data.ts';

/**
The id this plugin was listed under before it became `Vault Caretaker`.
*/
export const LEGACY_PLUGIN_ID = 'vault-problems';

/**
Parameters for {@link LegacyDataImportingDataHandler}.
*/
export interface LegacyDataImportingDataHandlerConstructorParams {
  /**
  Reads the old plugin's `data.json`.
  */
  readonly adapter: OldPluginDataAdapter;
  /**
  The vault's configuration folder, such as `.obsidian`.
  */
  readonly configDirectory: string;
  /**
  The handler of this plugin's own `data.json`.
  */
  readonly inner: DataHandler;
  /**
  The `manifest.id` whose `data.json` is imported.
  */
  readonly legacyPluginId: string;
  /**
  Called once the old data has been imported.
  */
  readonly onImported: (legacyDataPath: string) => void;
}

/**
Loads this plugin's `data.json`, and when there is none yet, the old plugin's instead, so a user who moves from the old id keeps every setting and the library's own record. The old file is only read, never changed or removed.
*/
export class LegacyDataImportingDataHandler implements DataHandler {
  public get recoveryStore(): null | SettingsRecoveryStore {
    return this.inner.recoveryStore ?? null;
  }

  private readonly adapter: OldPluginDataAdapter;
  private readonly inner: DataHandler;
  private readonly legacyDataPath: string;
  private readonly onImported: (legacyDataPath: string) => void;

  public constructor(params: LegacyDataImportingDataHandlerConstructorParams) {
    this.adapter = params.adapter;
    this.inner = params.inner;
    this.legacyDataPath = `${params.configDirectory}/plugins/${params.legacyPluginId}/data.json`;
    this.onImported = params.onImported;
  }

  public async loadData(): Promise<unknown> {
    const data = await this.inner.loadData();
    return data ?? await this.loadLegacyData() ?? data;
  }

  public async saveData(data: unknown): Promise<void> {
    await this.inner.saveData(data);
  }

  private async loadLegacyData(): Promise<unknown> {
    // A file that cannot be read fails the load: answering "nothing to import" would have this plugin save its own data, and the old settings would never come.
    const legacyData = await readOldPluginData(this.adapter, this.legacyDataPath);
    if (!legacyData) {
      return null;
    }

    this.onImported(this.legacyDataPath);
    return legacyData;
  }
}
