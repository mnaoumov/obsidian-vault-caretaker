import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  CachedMetadata,
  Pos,
  Reference
} from 'obsidian';

import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { LinkEngine } from './link-engine.ts';

const position: Pos = {
  end: { col: 12, line: 0, offset: 12 },
  start: { col: 0, line: 0, offset: 0 }
};

interface Fixture {
  readonly app: AppOriginal;
  readonly backlinkLookups: ReturnType<typeof vi.fn>;
  readonly caches: Map<string, CachedMetadata>;
  readonly engine: LinkEngine;
  readonly notify: ReturnType<typeof vi.fn>;
}

async function fixture(paths: readonly string[], now: () => number = (): number => performance.now()): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  const caches = new Map<string, CachedMetadata>();
  for (const path of paths) {
    await app.vault.create(path, '');
    caches.set(path, {});
  }
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => caches.get(file.path) ?? null);
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(`${path}.md`));
  const backlinkLookups = vi.fn((): CustomArrayDict<Reference> => castTo({ keys: () => [] }));
  app.metadataCache.getBacklinksForFile = backlinkLookups;
  const notify = vi.fn();
  return { app, backlinkLookups, caches, engine: new LinkEngine({ app, notify, now }), notify };
}

function linkTo(target: string): CachedMetadata {
  return { links: [{ link: target, original: `[[${target}]]`, position }] };
}

describe('LinkEngine.updateManyInSlices', () => {
  it('announces nothing for a batch that breaks a link and repairs it', async () => {
    const { app, caches, engine, notify } = await fixture(['Source.md', 'Target.md']);
    caches.set('Source.md', linkTo('Target'));
    engine.initialize();
    const target = app.vault.getFileByPath('Target.md');
    await app.vault.rename(castTo(target), 'Renamed.md');
    caches.set('Renamed.md', {});
    caches.set('Source.md', linkTo('Renamed'));
    await engine.updateManyInSlices([{ kind: 'rename', oldPath: 'Target.md', path: 'Renamed.md' }, { kind: 'changed', path: 'Source.md' }]);
    expect(notify).not.toHaveBeenCalled();
    expect(engine.getProblems('Source.md')).toEqual([]);
  });

  it('announces once, with only the link a batch left broken', async () => {
    const { app, caches, engine, notify } = await fixture(['Fixed.md', 'Left.md', 'Target.md']);
    caches.set('Fixed.md', linkTo('Target'));
    caches.set('Left.md', linkTo('Target'));
    engine.initialize();
    await app.vault.rename(castTo(app.vault.getFileByPath('Target.md')), 'Renamed.md');
    caches.set('Renamed.md', {});
    caches.set('Fixed.md', linkTo('Renamed'));
    const published: (readonly string[])[] = [];
    engine.onChanged((change) => {
      published.push(change.sourcePaths);
    });
    await engine.updateManyInSlices([{ kind: 'rename', oldPath: 'Target.md', path: 'Renamed.md' }, { kind: 'changed', path: 'Fixed.md' }]);
    expect(notify).toHaveBeenCalledOnce();
    expect(vi.mocked(notify).mock.calls[0]?.[0]).toMatchObject([{ row: { link: 'Target', sourcePath: 'Left.md' } }]);
    expect(published.flat()).toEqual(expect.arrayContaining(['Fixed.md', 'Left.md']));
  });

  it('finds backlinks in one pass over the resolved links, for a large batch as for one note, never through core', async () => {
    const renamed = Array.from({ length: 21 }, (_, index) => `Note ${String(index)}.md`);
    const { app, backlinkLookups, caches, engine } = await fixture(['Source.md', ...renamed]);
    engine.initialize();
    // The engine's own index does not know this link yet; only Obsidian's resolved links do.
    app.metadataCache.resolvedLinks = { 'Note 5.md': {}, 'Source.md': { 'Note 0.md': 1 }, 'Target.md': { 'Elsewhere.md': 1 } };
    caches.set('Source.md', linkTo('Missing'));
    const published: string[] = [];
    engine.onChanged((change) => {
      published.push(...change.sourcePaths);
    });
    await engine.updateManyInSlices(renamed.map((path) => ({ kind: 'changed', path })));
    expect(backlinkLookups).not.toHaveBeenCalled();
    expect(published).toContain('Source.md');
    published.length = 0;
    engine.updateMany([{ kind: 'changed', path: 'Note 0.md' }]);
    expect(backlinkLookups).not.toHaveBeenCalled();
    expect(published).toContain('Source.md');
  });

  it('defers to an open batch and does nothing before the snapshot', async () => {
    const { caches, engine, notify } = await fixture(['Source.md']);
    await engine.updateManyInSlices([{ kind: 'changed', path: 'Source.md' }]);
    expect(engine.getRows('Source.md')).toEqual([]);
    engine.initialize();
    const endBatch = engine.beginBatch();
    caches.set('Source.md', linkTo('Missing'));
    await engine.updateManyInSlices([{ kind: 'changed', path: 'Source.md' }]);
    expect(engine.getRows('Source.md')).toEqual([]);
    endBatch();
    expect(engine.getRows('Source.md')).toHaveLength(1);
    expect(notify).not.toHaveBeenCalled(); // A link inserted already broken did not break.
  });
});

describe('LinkEngine.updateManyInSlices over many notes', () => {
  const COUNT = 450;

  it('gives the main thread back between slices and announces once at the end', async () => {
    const sources = Array.from({ length: COUNT }, (_, index) => `Source ${String(index)}.md`);
    const { app, caches, engine, notify } = await fixture([...sources, 'Target.md']);
    for (const source of sources) {
      caches.set(source, linkTo('Target'));
    }
    engine.initialize();
    await app.vault.delete(castTo(app.vault.getFileByPath('Target.md')));
    let publications = 0;
    engine.onChanged(() => {
      publications++;
    });
    await engine.updateManyInSlices([{ kind: 'delete', path: 'Target.md' }]);
    expect(publications).toBeGreaterThan(1);
    expect(notify).toHaveBeenCalledOnce();
    expect(vi.mocked(notify).mock.calls[0]?.[0]).toHaveLength(COUNT);
  });

  it('stops when a reset takes the snapshot over between slices', async () => {
    const sources = Array.from({ length: COUNT }, (_, index) => `Source ${String(index)}.md`);
    const { app, caches, engine, notify } = await fixture([...sources, 'Target.md']);
    for (const source of sources) {
      caches.set(source, linkTo('Target'));
    }
    engine.initialize();
    await app.vault.delete(castTo(app.vault.getFileByPath('Target.md')));
    let publications = 0;
    engine.onChanged(() => {
      publications++;
      if (publications === 1) {
        engine.reset();
      }
    });
    await engine.updateManyInSlices([{ kind: 'delete', path: 'Target.md' }]);
    expect(notify).not.toHaveBeenCalled();
  });

  it('judges only the followed notes, at once, when links are checked on demand', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.create('Source.md', '');
    const notify = vi.fn();
    const engine = new LinkEngine({ app, isContinuous: (): boolean => false, notify });
    engine.initialize();
    const recompute = vi.fn();
    engine.onChanged(recompute);
    await engine.updateManyInSlices([{ kind: 'changed', path: 'Source.md' }]);
    expect(recompute).not.toHaveBeenCalled();
    await engine.updateManyInSlices([{ kind: 'delete', path: 'Gone.md' }]);
    expect(recompute).toHaveBeenCalledOnce();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('LinkEngine.updateMany over its time slice', () => {
  const COUNT = 20;
  // Every reading of the clock is this much later, so the 50 ms slice ends after the second note.
  const CLOCK_STEP_IN_MILLISECONDS = 30;

  it('judges what fits the slice at once and the rest in later tasks, announcing once at the end', async () => {
    let clock = 0;
    const sources = Array.from({ length: COUNT }, (_, index) => `Source ${String(index)}.md`);
    const { app, caches, engine, notify } = await fixture([...sources, 'Target.md'], (): number => {
      clock += CLOCK_STEP_IN_MILLISECONDS;
      return clock;
    });
    for (const source of sources) {
      caches.set(source, linkTo('Target'));
    }
    engine.initialize();
    await app.vault.delete(castTo(app.vault.getFileByPath('Target.md')));
    const published: (readonly string[])[] = [];
    engine.onChanged((change) => {
      published.push(change.sourcePaths);
    });
    engine.updateMany([{ kind: 'delete', path: 'Target.md' }]);
    expect(published).toHaveLength(1);
    expect(published[0]?.length).toBeLessThan(COUNT);
    expect(engine.slicedComparisonCount).toBe(1);
    expect(notify).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(engine.slicedComparisonCount).toBe(0);
    });
    expect(new Set(published.flat())).toEqual(new Set([...sources, 'Target.md']));
    expect(notify).toHaveBeenCalledOnce();
    expect(vi.mocked(notify).mock.calls[0]?.[0]).toHaveLength(COUNT);
  });

  it('judges a change that fits the slice before it returns', async () => {
    const { app, caches, engine, notify } = await fixture(['Source.md', 'Target.md'], () => 0);
    caches.set('Source.md', linkTo('Target'));
    engine.initialize();
    await app.vault.delete(castTo(app.vault.getFileByPath('Target.md')));
    engine.updateMany([{ kind: 'delete', path: 'Target.md' }]);
    expect(engine.slicedComparisonCount).toBe(0);
    expect(notify).toHaveBeenCalledOnce();
  });
});

describe('LinkEngine.dropVanishedSources', () => {
  it('drops what a note gone from the vault still lists', async () => {
    const { app, caches, engine } = await fixture(['Source.md', 'Kept.md']);
    caches.set('Source.md', linkTo('Missing'));
    caches.set('Kept.md', linkTo('Missing'));
    engine.initialize();
    await app.vault.delete(castTo(app.vault.getFileByPath('Source.md')));
    expect(engine.getProblems('Source.md')).toHaveLength(1);
    expect(engine.dropVanishedSources()).toEqual(['Source.md']);
    expect(engine.getProblems('Source.md')).toEqual([]);
    expect(engine.getProblems('Kept.md')).toHaveLength(1);
    expect(engine.dropVanishedSources()).toEqual([]);
  });
});
