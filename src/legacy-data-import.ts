import type { DataHandler } from '@mnaoumov/obsidian-lib/data-handler';
import type { SettingsRecoveryStore } from '@mnaoumov/obsidian-lib/settings-recovery';
import type { DataAdapter } from 'obsidian';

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
  readonly adapter: Pick<DataAdapter, 'exists' | 'read'>;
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

  private readonly adapter: Pick<DataAdapter, 'exists' | 'read'>;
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
    if (!await this.adapter.exists(this.legacyDataPath)) {
      return null;
    }

    let legacyData: unknown;
    try {
      legacyData = JSON.parse(await this.adapter.read(this.legacyDataPath)) as unknown;
    } catch (error) {
      console.warn(`Could not import ${this.legacyDataPath}`, error);
      return null;
    }

    if (typeof legacyData !== 'object' || legacyData === null || Array.isArray(legacyData)) {
      return null;
    }

    this.onImported(this.legacyDataPath);
    return legacyData;
  }
}
