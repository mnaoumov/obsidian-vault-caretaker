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
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { LinkProblemVerdict } from './link-problem-verification.ts';

import {
  BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS,
  BrokenLinkNoticeComponent
} from './broken-link-notice-component.ts';
import { LinkEngine } from './link-engine.ts';

const position: Pos = {
  end: { col: 12, line: 0, offset: 12 },
  start: { col: 0, line: 0, offset: 0 }
};

interface Fixture {
  readonly app: AppOriginal;
  readonly caches: Map<string, CachedMetadata>;
  readonly engine: LinkEngine;
  readonly notifier: BrokenLinkNoticeComponent;
  readonly show: ReturnType<typeof vi.fn>;
  readonly verify: ReturnType<typeof vi.fn>;
}

async function fixture(paths: readonly string[]): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  const caches = new Map<string, CachedMetadata>();
  for (const path of paths) {
    await app.vault.create(path, '');
    caches.set(path, {});
  }
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => caches.get(file.path) ?? null);
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(`${path}.md`));
  app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  let notifier: BrokenLinkNoticeComponent | null = null;
  const engine = new LinkEngine({
    app,
    notify: (problems): void => {
      notifier?.add(problems);
    }
  });
  const show = vi.fn();
  const verify = vi.fn((): Promise<LinkProblemVerdict> => Promise.resolve('current'));
  notifier = new BrokenLinkNoticeComponent({ app, engine, show, verify });
  notifier.load();
  return { app, caches, engine, notifier, show, verify };
}

function linkTo(target: string): CachedMetadata {
  return { links: [{ link: target, original: `[[${target}]]`, position }] };
}

async function renameTarget(app: AppOriginal, caches: Map<string, CachedMetadata>): Promise<void> {
  await app.vault.rename(castTo(app.vault.getFileByPath('Target.md')), 'Renamed.md');
  caches.set('Renamed.md', {});
}

describe('BrokenLinkNoticeComponent', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows no notice when a later change of the batch repairs the link', async () => {
    const { app, caches, engine, show } = await fixture(['Source.md', 'Target.md']);
    caches.set('Source.md', linkTo('Target'));
    engine.initialize();
    await renameTarget(app, caches);
    engine.updateMany([{ kind: 'rename', oldPath: 'Target.md', path: 'Renamed.md' }]);
    expect(engine.getProblems('Source.md')).toHaveLength(1);
    caches.set('Source.md', linkTo('Renamed'));
    engine.update({ kind: 'changed', path: 'Source.md' });
    await vi.advanceTimersByTimeAsync(BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS);
    expect(show).not.toHaveBeenCalled();
  });

  it('shows one notice, after the engine is quiet, with the link a batch left broken', async () => {
    const { app, caches, engine, show, verify } = await fixture(['Fixed.md', 'Left.md', 'Target.md', 'Other.md']);
    caches.set('Fixed.md', linkTo('Target'));
    caches.set('Left.md', linkTo('Target'));
    engine.initialize();
    await renameTarget(app, caches);
    engine.updateMany([{ kind: 'rename', oldPath: 'Target.md', path: 'Renamed.md' }]);
    await vi.advanceTimersByTimeAsync(BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS - 1);
    // A publication inside the quiet window restarts it.
    caches.set('Fixed.md', linkTo('Renamed'));
    engine.update({ kind: 'changed', path: 'Fixed.md' });
    await vi.advanceTimersByTimeAsync(BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS - 1);
    expect(show).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(show).toHaveBeenCalledOnce();
    const shown = vi.mocked(show).mock.calls[0]?.[0] as readonly LinkProblem[];
    expect(shown.map((problem) => problem.row.sourcePath)).toEqual(['Left.md']);
    expect(verify).toHaveBeenCalledOnce();
  });

  it('drops a problem the disk contradicts and has its note judged again', async () => {
    const { app, caches, engine, notifier, show, verify } = await fixture(['Source.md', 'Target.md']);
    caches.set('Source.md', linkTo('Target'));
    engine.initialize();
    await renameTarget(app, caches);
    const checkLinks = vi.spyOn(engine, 'checkLinks');
    const dropVanishedSources = vi.spyOn(engine, 'dropVanishedSources');
    verify.mockResolvedValue('link-changed');
    engine.updateMany([{ kind: 'rename', oldPath: 'Target.md', path: 'Renamed.md' }]);
    // A problem claimed twice is read once.
    notifier.add(engine.getProblems('Source.md'));
    await notifier.flush();
    expect(verify).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
    expect(dropVanishedSources).toHaveBeenCalledOnce();
    expect(checkLinks).toHaveBeenCalledWith(['Source.md']);
  });

  it('forgets what it queued when unloaded', async () => {
    const { app, caches, engine, notifier, show } = await fixture(['Source.md', 'Target.md']);
    caches.set('Source.md', linkTo('Target'));
    engine.initialize();
    await renameTarget(app, caches);
    engine.updateMany([{ kind: 'rename', oldPath: 'Target.md', path: 'Renamed.md' }]);
    notifier.unload();
    await vi.advanceTimersByTimeAsync(BROKEN_LINK_NOTICE_QUIET_IN_MILLISECONDS);
    expect(show).not.toHaveBeenCalled();
  });
});
