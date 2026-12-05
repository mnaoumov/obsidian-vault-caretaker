import type { FolderNoteConfig } from '@mnaoumov/obsidian-lib/folder-note';
import type { App as AppOriginal } from 'obsidian';

import { FolderNoteLocation } from '@mnaoumov/obsidian-lib/folder-note';
import {
  findPathCompatibilityViolations,
  PathCompatibilityPlatform,
  PathCompatibilityViolationType
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  IncompatiblePathEntry,
  IncompatiblePathReviewer,
  OriginalNamePreservation
} from './incompatible-path-fixer.ts';
import type { PathRepairScope } from './problem-fixes.ts';

import {
  IncompatiblePathFixer,
  isCollisionOnly
} from './incompatible-path-fixer.ts';
import { LinkEngine } from './link-engine.ts';
import { PathCompatibilityComponent } from './path-compatibility-component.ts';
import { PathRuleCache } from './path-rule-cache.ts';
import { UnicodeNormalizationOutcome } from './unicode-name-normalizer.ts';

interface Fixture {
  readonly app: AppOriginal;
  readonly component: PathCompatibilityComponent;
  readonly endBatch: ReturnType<typeof vi.fn<() => void>>;
  readonly fixer: IncompatiblePathFixer;
  readonly keepPath: ReturnType<typeof vi.fn<(path: string) => Promise<void>>>;
  readonly review: ReturnType<typeof vi.fn<IncompatiblePathReviewer>>;
  readonly runBulkOperation: ReturnType<typeof vi.fn<(summary: string, operation: () => Promise<void>) => Promise<void>>>;
  readonly showNotice: ReturnType<typeof vi.fn<(message: string) => void>>;
}

interface FixtureOptions {
  readonly preservation?: Partial<OriginalNamePreservation>;
  readonly scope?: Partial<PathRepairScope>;
}

const folderNoteConfig = vi.hoisted(() => ({ value: null as FolderNoteConfig | null }));

vi.mock('@mnaoumov/obsidian-lib/folder-note', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mnaoumov/obsidian-lib/folder-note')>();
  return {
    ...original,
    resolveFolderNoteConfig: (params: Parameters<typeof original.resolveFolderNoteConfig>[0]): FolderNoteConfig => folderNoteConfig.value ?? original.resolveFolderNoteConfig(params)
  };
});

beforeEach(() => {
  folderNoteConfig.value = null;
});

const WINDOWS: PathRepairScope = { forbiddenCharacterReplacement: '-', maxVaultRootPathLength: 10, platforms: [PathCompatibilityPlatform.Windows], shouldNormalizeUnicodeNames: false };

async function fixture(files: Readonly<Record<string, string>>, options: FixtureOptions = {}): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  // Obsidian's adapter keeps each name as stored on disk here; the mock has no such index.
  Object.assign(app.vault.adapter, { files: {} });
  for (const [path, content] of Object.entries(files)) {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (parent && !app.vault.getFolderByPath(parent)) {
      await app.vault.createFolder(parent);
    }
    await app.vault.create(path, content);
  }
  const scope: PathRepairScope = { ...WINDOWS, ...options.scope };
  const engine = new LinkEngine({ app, notify: vi.fn() });
  const component = new PathCompatibilityComponent({ app, engine, getScope: (): PathRepairScope => scope });
  const endBatch = vi.fn<() => void>();
  const keepPath = vi.fn<(path: string) => Promise<void>>().mockResolvedValue();
  const review = vi.fn<IncompatiblePathReviewer>().mockImplementation((params) => Promise.resolve(new Set(params.entries.map((entry) => entry.path))));
  const runBulkOperation = vi.fn<(summary: string, operation: () => Promise<void>) => Promise<void>>().mockImplementation(async (_summary, operation) => {
    await operation();
  });
  const showNotice = vi.fn<(message: string) => void>();
  const fixer = new IncompatiblePathFixer({
    abortSignal: new AbortController().signal,
    app,
    beginBatch: (): () => void => endBatch,
    getPreservation: (): OriginalNamePreservation => ({ shouldAddOriginalNameAsAlias: true, shouldCreateNoteToPreserveOriginalName: false, sidecarNoteNamePattern: '{{fileName}}.md', ...options.preservation }),
    getScope: (): PathRepairScope => scope,
    keepPath,
    pathCompatibilityComponent: component,
    pluginNoticeComponent: castTo({ showNotice: vi.fn() }),
    resourceLockComponent: null,
    reviewRepairs: review,
    runBulkOperation,
    showNotice
  });
  return { app, component, endBatch, fixer, keepPath, review, runBulkOperation, showNotice };
}

function paths(app: AppOriginal): string[] {
  return app.vault.getAllLoadedFiles().map((file) => file.path).filter((path) => path !== '/' && path !== '').sort();
}

describe('IncompatiblePathFixer.findEntries', () => {
  it('lists each offending item with the path the repair gives it, parents first', async () => {
    const { fixer } = await fixture({ 'a|b/c?d.md': '', 'ok.md': '' });
    expect(fixer.findEntries().map(({ newPath, path }) => ({ newPath, path }))).toEqual([
      { newPath: 'a-b', path: 'a|b' },
      { newPath: 'a|b/c-d.md', path: 'a|b/c?d.md' }
    ]);
  });

  it('applies the per-character replacements before the fallback', async () => {
    const { fixer } = await fixture({ 'a?b:c.md': '' }, { scope: { forbiddenCharacterReplacements: new PathRuleCache().getReplacements(['?=', ':= -']) } });
    expect(fixer.findEntries().map((entry) => entry.newPath)).toEqual(['ab -c.md']);
  });

  it('leaves out excluded paths', async () => {
    const isPathExcluded = new PathRuleCache().getExclusion(['Calibre']);
    const { fixer } = await fixture({ 'c?d.md': '', 'Calibre/a?b.md': '' }, { scope: { isPathExcluded } });
    expect(fixer.findEntries().map((entry) => entry.path)).toEqual(['c?d.md']);
  });

  it('reports a name collision with no new path', async () => {
    const { fixer } = await fixture({ 'A.md': '', 'a.md': '' });
    const entries = fixer.findEntries();
    expect(entries.map((entry) => entry.newPath)).toEqual([null, null]);
    expect(entries.every((entry) => isCollisionOnly(entry))).toBe(true);
  });
});

describe('IncompatiblePathFixer.fix', () => {
  it('says so when no path rule is on', async () => {
    const { fixer, review, showNotice } = await fixture({ 'a?b.md': '' }, { scope: { platforms: [] } });
    await fixer.fix();
    expect(review).not.toHaveBeenCalled();
    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('No path rule is on'));
  });

  it('says so when nothing is incompatible', async () => {
    const { fixer, review, showNotice } = await fixture({ 'ok.md': '' });
    await fixer.fix();
    expect(review).not.toHaveBeenCalled();
    expect(showNotice).toHaveBeenCalledWith('No incompatible path to repair.');
  });

  it('reports collisions and does not offer them in the review', async () => {
    const { fixer, review, showNotice } = await fixture({ 'A.md': '', 'a.md': '' });
    await fixer.fix();
    expect(review).not.toHaveBeenCalled();
    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('2 name collision(s) left for you to resolve'));
  });

  it('renames the ticked items in one bulk operation and one engine batch, parents first', async () => {
    const { app, endBatch, fixer, runBulkOperation, showNotice } = await fixture({ 'a|b/c?d.md': '' });
    await fixer.fix();
    expect(paths(app)).toEqual(['a-b', 'a-b/c-d.md']);
    expect(runBulkOperation).toHaveBeenCalledWith('Fix 2 incompatible path(s) ticked in the review', expect.any(Function));
    expect(endBatch).toHaveBeenCalledOnce();
    expect(showNotice).toHaveBeenCalledWith('Repaired 2 incompatible path(s).');
  });

  it('preserves the original name in a renamed note', async () => {
    const { app, fixer } = await fixture({ 'a?b.md': 'Body' });
    await fixer.fix();
    const content = await app.vault.read(ensureNonNullable(app.vault.getFileByPath('a-b.md')));
    expect(content).toContain('title: a?b.md');
    expect(content).toContain('a?b.md');
    expect(content).toContain('aliases');
  });

  it('writes only the title when aliases are off, and keeps an existing title', async () => {
    const { app, fixer } = await fixture({ 'a?b.md': '---\ntitle: Kept\n---\nBody', 'c?d.md': 'Body' }, { preservation: { shouldAddOriginalNameAsAlias: false } });
    await fixer.fix();
    expect(await app.vault.read(ensureNonNullable(app.vault.getFileByPath('a-b.md')))).toContain('title: Kept');
    const other = await app.vault.read(ensureNonNullable(app.vault.getFileByPath('c-d.md')));
    expect(other).toContain('title: c?d.md');
    expect(other).not.toContain('aliases');
  });

  it('renames an attachment\'s sidecar note with it and records the original name there', async () => {
    const { app, fixer } = await fixture({ 'x|y.png': '', 'x|y.png.md': 'Notes' });
    await fixer.fix();
    expect(paths(app)).toEqual(['x-y.png', 'x-y.png.md']);
    expect(await app.vault.read(ensureNonNullable(app.vault.getFileByPath('x-y.png.md')))).toContain('title: x|y.png');
  });

  it('creates a sidecar note only when asked to', async () => {
    const plain = await fixture({ 'x|y.png': '' });
    await plain.fixer.fix();
    expect(paths(plain.app)).toEqual(['x-y.png']);
    const creating = await fixture({ 'x|y.png': '' }, { preservation: { shouldCreateNoteToPreserveOriginalName: true } });
    await creating.fixer.fix();
    expect(paths(creating.app)).toEqual(['x-y.png', 'x-y.png.md']);
  });

  it('renames nothing when the review is cancelled', async () => {
    const { app, fixer, review, runBulkOperation } = await fixture({ 'a?b.md': '' });
    review.mockResolvedValue(null);
    await fixer.fix();
    expect(paths(app)).toEqual(['a?b.md']);
    expect(runBulkOperation).not.toHaveBeenCalled();
  });

  it('renames only the ticked items', async () => {
    const { app, fixer, review, showNotice } = await fixture({ 'a?b.md': '', 'c?d.md': '' });
    review.mockResolvedValue(new Set(['c?d.md']));
    await fixer.fix();
    expect(paths(app)).toEqual(['a?b.md', 'c-d.md']);
    review.mockResolvedValue(new Set());
    await fixer.fix();
    expect(showNotice).toHaveBeenLastCalledWith('No incompatible path to repair.');
  });

  it('hands Always keep to the settings', async () => {
    const { fixer, keepPath, review } = await fixture({ 'a?b.md': '' });
    review.mockImplementation(async (params) => {
      await params.keepPath('a?b.md');
      return null;
    });
    await fixer.fix();
    expect(keepPath).toHaveBeenCalledWith('a?b.md');
  });

  it('shortens the name when a collision suffix pushes it over a limit', async () => {
    const rootLength = findRootLengthWhere((length) => doesFit('a-b.md', length) && !doesFit('a-b 1.md', length));
    const { app, fixer } = await fixture({ 'a-b.md': '', 'a?b.md': '' }, { scope: { maxVaultRootPathLength: rootLength } });
    await fixer.fix();
    const repaired = paths(app).filter((path) => path !== 'a-b.md');
    expect(repaired).toHaveLength(1);
    expect(doesFit(ensureNonNullable(repaired[0]), rootLength)).toBe(true);
  });

  it('stores a name that is only decomposed in Unicode NFC on disk, and reports a collision', async () => {
    const { component, fixer, showNotice } = await fixture({ 'a.md': '', 'b.md': '' }, { scope: { shouldNormalizeUnicodeNames: true } });
    vi.spyOn(component, 'findViolations').mockReturnValue([{ platform: null, type: PathCompatibilityViolationType.UnicodeNotNormalized }]);
    vi.spyOn(component, 'normalizeUnicodeName')
      .mockResolvedValueOnce(UnicodeNormalizationOutcome.Normalized)
      .mockResolvedValueOnce(UnicodeNormalizationOutcome.Collision);
    await fixer.fix();
    expect(showNotice).toHaveBeenCalledWith('Repaired 1 incompatible path(s).');
    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('1 name(s) were not stored in Unicode NFC'));
  });

  it('judges each item again at fix time and skips one that no longer needs a repair', async () => {
    const { app, component, fixer, review, showNotice } = await fixture({ 'a?b.md': '', 'c?d.md': '' });
    const original = component.findViolations.bind(component);
    review.mockImplementation((params) => {
      vi.spyOn(component, 'findViolations').mockImplementation((file) => file.path === 'a?b.md' ? [] : original(file));
      return Promise.resolve(new Set(params.entries.map((entry) => entry.path)));
    });
    await fixer.fix();
    expect(paths(app)).toEqual(['a?b.md', 'c-d.md']);
    expect(showNotice).toHaveBeenCalledWith('Repaired 1 incompatible path(s).');
  });

  it('reports an item no name survives the rules for', async () => {
    const rootLength = findRootLengthWhere((length) => !doesFit('a.md', length));
    const { app, fixer, review, showNotice } = await fixture({ 'a?b.md': '' }, { scope: { maxVaultRootPathLength: rootLength } });
    let offered: readonly IncompatiblePathEntry[] = [];
    review.mockImplementation((params) => {
      offered = params.entries;
      return Promise.resolve(new Set(params.entries.map((entry) => entry.path)));
    });
    await fixer.fix();
    expect(offered.map((entry) => entry.newPath)).toEqual([null]);
    expect(paths(app)).toEqual(['a?b.md']);
    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('1 path(s) could not be repaired'));
  });
});

describe('IncompatiblePathFixer original name of a folder', () => {
  it('writes it into a created folder note inside the folder by default', async () => {
    const { app, fixer } = await fixture({ 'a|b/c.txt': '' }, { preservation: { shouldCreateNoteToPreserveOriginalName: true } });
    await fixer.fix();
    expect(await app.vault.read(ensureNonNullable(app.vault.getFileByPath('a-b/a-b.md')))).toContain('title: a|b');
  });

  it('writes it into a created note beside the folder for a parent-folder setup', async () => {
    folderNoteConfig.value = { extensions: ['md'], isHidden: false, location: FolderNoteLocation.ParentFolder, resolveName: (folder): string => folder.name };
    const { app, fixer } = await fixture({ 'a|b/c.txt': '' }, { preservation: { shouldCreateNoteToPreserveOriginalName: true } });
    await fixer.fix();
    expect(await app.vault.read(ensureNonNullable(app.vault.getFileByPath('a-b.md')))).toContain('title: a|b');
  });

  it.each(
    [
      ['no folder notes', { extensions: ['md'], isHidden: false, location: FolderNoteLocation.None, resolveName: (): string => 'x' }],
      ['a blank name', { extensions: ['md'], isHidden: false, location: FolderNoteLocation.InsideFolder, resolveName: (): string => ' ' }],
      ['no extension', { extensions: [], isHidden: false, location: FolderNoteLocation.InsideFolder, resolveName: (): string => 'x' }]
    ] as const
  )('creates nothing with %s', async (_name, config) => {
    folderNoteConfig.value = config;
    const { app, fixer } = await fixture({ 'a|b/c.txt': '' }, { preservation: { shouldCreateNoteToPreserveOriginalName: true } });
    await fixer.fix();
    expect(paths(app)).toEqual(['a-b', 'a-b/c.txt']);
  });
});

describe('IncompatiblePathFixer sidecar patterns and edge cases', () => {
  it('reads the basename and extension tokens, and leaves a sidecar whose name does not change', async () => {
    const { app, fixer } = await fixture({ 'png.md': 'Notes', 'x|y.png': '' }, { preservation: { sidecarNoteNamePattern: '{{extension}}.md' } });
    await fixer.fix();
    expect(paths(app)).toEqual(['png.md', 'x-y.png']);
    expect(await app.vault.read(ensureNonNullable(app.vault.getFileByPath('png.md')))).toContain('title: x|y.png');
    const other = await fixture({ 'x|y.png': '', 'x|y.png.notes.md': '' }, { preservation: { sidecarNoteNamePattern: '{{basename}}.{{extension}}.notes.md' } });
    await other.fixer.fix();
    expect(paths(other.app)).toEqual(['x-y.png', 'x-y.png.notes.md']);
  });

  it('gives up when the name shrinks to nothing', async () => {
    const rootLength = findRootLengthWhere((length) => doesFit('-.md', length) && !doesFit('- 1.md', length));
    const { app, fixer, showNotice } = await fixture({ '-.md': '', '?.md': '' }, { scope: { maxVaultRootPathLength: rootLength } });
    await fixer.fix();
    expect(paths(app)).toEqual(['-.md', '?.md']);
    expect(showNotice).toHaveBeenCalledWith(expect.stringContaining('1 path(s) could not be repaired'));
  });

  it('does not call an entry with no violation a collision', () => {
    expect(isCollisionOnly({ newPath: null, path: 'a.md', violations: [] })).toBe(false);
  });
});

function doesFit(path: string, rootLength: number): boolean {
  return findPathCompatibilityViolations({ isFolder: false, maxVaultRootPathLength: rootLength, path, platforms: [PathCompatibilityPlatform.Windows] }).length === 0;
}

function findRootLengthWhere(isMatch: (length: number) => boolean): number {
  const MAX_ROOT_LENGTH = 300;
  for (let length = 0; length < MAX_ROOT_LENGTH; length++) {
    if (isMatch(length)) {
      return length;
    }
  }
  throw new Error('No root length matches.');
}
