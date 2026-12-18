import { MetadataCache } from 'obsidian-test-mocks/obsidian';

/**
 * The mock metadata cache mocks `onCleanCache` and `isCacheClean` but has no `initialized`, which the plugin reads
 * (through `ensureMetadataCacheReady`) before it walks the vault: left `undefined`, the walk would wait for a `finished`
 * event the mock already fired. A mock vault is indexed as soon as it is built, so the cache is initialized.
 */
Object.defineProperty(MetadataCache.prototype, 'initialized', {
  configurable: true,
  value: true,
  writable: true
});
