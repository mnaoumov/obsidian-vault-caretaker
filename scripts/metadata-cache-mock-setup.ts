import { MetadataCache } from 'obsidian-test-mocks/obsidian';

/**
 * The mock metadata cache has no `onCleanCache`, which the plugin awaits (through `ensureMetadataCacheReady`) before
 * it walks the vault. A mock vault is indexed as soon as it is built, so the callback runs at once, as Obsidian runs
 * it when the cache is already clean.
 */
Object.defineProperty(MetadataCache.prototype, 'onCleanCache', {
  configurable: true,
  value(callback: () => void): void {
    callback();
  },
  writable: true
});
