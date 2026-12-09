import { MetadataCache } from 'obsidian-test-mocks/obsidian';

/**
 * The mock metadata cache has no `onCleanCache`, `initialized` or `isCacheClean`, which the plugin reads (through
 * `ensureMetadataCacheReady`) before it walks the vault. A mock vault is indexed as soon as it is built, so the cache is
 * initialized and clean, and the callback runs at once, as Obsidian runs it when the cache is already clean.
 */
Object.defineProperties(MetadataCache.prototype, {
  initialized: {
    configurable: true,
    value: true,
    writable: true
  },
  isCacheClean: {
    configurable: true,
    value(): boolean {
      return true;
    },
    writable: true
  },
  onCleanCache: {
    configurable: true,
    value(callback: () => void): void {
      callback();
    },
    writable: true
  }
});
