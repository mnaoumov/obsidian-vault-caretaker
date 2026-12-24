import type { DataAdapter } from 'obsidian';

import { retryOnFileSystemTimeout } from '@mnaoumov/obsidian-lib/file-system-timeout';

/**
The adapter methods {@link readOldPluginData} needs.
*/
export type OldPluginDataAdapter = Pick<DataAdapter, 'read' | 'stat'>;

/**
Reads the `data.json` another plugin left in the vault, to import its settings.

The file counts as missing only when `stat` answers `null`. `exists` cannot tell: it answers `false` for every failure
except a timeout, so a file another program has locked would read as nothing to import, and the import would never run.

@param adapter - The vault's data adapter.
@param path - The path of the file.
@returns The parsed object, or `null` when there is no such file or it does not hold a JSON object.
@throws Whatever kept the file from being read: the caller must not take that for a missing file.
*/
export async function readOldPluginData(adapter: OldPluginDataAdapter, path: string): Promise<null | Record<string, unknown>> {
  const text = await retryOnFileSystemTimeout({
    operationFunction: async () => await adapter.stat(path) === null ? null : await adapter.read(path),
    operationName: `Read ${path}`
  });
  if (text === null) {
    return null;
  }

  let data: unknown;
  try {
    data = JSON.parse(text) as unknown;
  } catch (error) {
    console.warn(`Could not parse ${path}`, error);
    return null;
  }

  return isRecord(data) ? data : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
