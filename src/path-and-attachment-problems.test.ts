import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  CachedMetadata,
  Pos,
  Reference,
  TAbstractFile
} from 'obsidian';

import { getCaseInsensitiveFileIndex } from '@mnaoumov/obsidian-lib/case-insensitive-file-index';
import { CaseInsensitiveFileIndexComponent } from '@mnaoumov/obsidian-lib/components/case-insensitive-file-index-component';
import { ensureMetadataCacheReady } from '@mnaoumov/obsidian-lib/metadata-cache';
import {
  NameCollisionKind,
  PathCompatibilityPlatform,
  PathCompatibilityViolationType
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { ResourceLockComponent } from '@mnaoumov/obsidian-lib/resource-lock';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { getDataAdapterEx } from '@obsidian-typings/obsidian-public-latest/implementations';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { PathRepairScope } from './problem-fixes.ts';

import { AutoRepairComponent } from './auto-repair-component.ts';
import { LinkEngine } from './link-engine.ts';
import { MisplacedAttachmentComponent } from './misplaced-attachment-component.ts';
import {
  ExternalAttachmentLinkMode,
  MisplacedAttachmentIndex
} from './misplaced-attachment.ts';
import { PathCompatibilityComponent } from './path-compatibility-component.ts';
import { PROBLEM_KIND_LABELS } from './problem-filter.ts';
import {
  describePlanExtent,
  ProblemFixes
} from './problem-fixes.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  getProblemSeverity,
  ProblemSeverity
} from './problem-severity.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';
import {
  UnicodeNameNormalizer,
  UnicodeNormalizationOutcome
} from './unicode-name-normalizer.ts';

interface Fixture {
  readonly app: AppOriginal;
  readonly caches: Map<string, CachedMetadata>;
  readonly engine: LinkEngine;
  readonly fixes: ProblemFixes;
  readonly getScope: () => PathRepairScope;
  readonly notify: ReturnType<typeof vi.fn<(message: string, undo: () => Promise<void>) => void>>;
  readonly ready: () => Promise<void>;
  readonly setScope: (scope: PathRepairScope) => void;
}

// `й` composed (U+0439); its decomposed form is U+0438 U+0306.
const NFC_NAME = 'й.md';
const WINDOWS: PathRepairScope = { forbiddenCharacterReplacement: '-', maxVaultRootPathLength: 10, platforms: [PathCompatibilityPlatform.Windows], shouldNormalizeUnicodeNames: false };

interface WatchedScheduler {
  readonly scheduler: StartupScanScheduler;
  /**
  Resolves once a scan has started its first batch, which by then awaits its first note's judgement.
  */
  readonly whenScanStarted: Promise<void>;
}

async function fixture(files: Readonly<Record<string, string>> = {}): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  // Obsidian's adapter keeps each name as stored on disk here; the mock has no such index.
  Object.assign(app.vault.adapter, { files: {} });
  const caches = new Map<string, CachedMetadata>();
  for (const [path, content] of Object.entries(files)) {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    if (parent && !app.vault.getFolderByPath(parent)) {
      await app.vault.createFolder(parent);
    }
    await app.vault.create(path, content);
    if (path.endsWith('.md')) {
      caches.set(path, metadata(content));
    }
  }
  vi.spyOn(app.metadataCache, 'getFileCache').mockImplementation((file) => caches.get(file.path) ?? {});
  vi.spyOn(app.metadataCache, 'getFirstLinkpathDest').mockImplementation((path) => app.vault.getFileByPath(path) ?? app.vault.getFileByPath(`${path}.md`));
  app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  let ready: (() => void) | undefined;
  vi.spyOn(app.workspace, 'onLayoutReady').mockImplementation((callback) => {
    ready = callback;
  });
  const engine = new LinkEngine({ app, notify: vi.fn() });
  engine.initialize();
  const notify = vi.fn<(message: string, undo: () => Promise<void>) => void>();
  let scope = WINDOWS;
  function getScope(): PathRepairScope {
    return scope;
  }
  function setScope(value: PathRepairScope): void {
    scope = value;
  }
  const repairs = new AutoRepairComponent({ app, engine, isEnabled: (): boolean => false, notify, resourceLockComponent: new ResourceLockComponent(app, 'vault-caretaker') });
  const fixes = new ProblemFixes({ addAcceptedWord: vi.fn(), addExternalUrlIgnorePattern: vi.fn(), app, getNameSuggestions: (): readonly string[] => [], getPathRepairScope: getScope, getProblems: (): readonly LinkProblem[] => engine.getAllProblems(), normalizeUnicodeName: vi.fn(), notify, repairs });
  return {
    app,
    caches,
    engine,
    fixes,
    getScope,
    notify,
    ready: async (): Promise<void> => {
      ensureNonNullable(ready)();
      // The components wait for the clean metadata cache first; this wait settles after theirs.
      await ensureMetadataCacheReady(app);
    },
    setScope
  };
}

function kindProblems(engine: LinkEngine, kind: LinkProblem['row']['kind']): LinkProblem[] {
  return engine.getAllProblems().filter((problem) => problem.row.kind === kind);
}

function metadata(content: string): CachedMetadata {
  return {
    embeds: [...content.matchAll(/!\[\[(?<link>[^\]]+)\]\]/gu)].map((match) => ({ link: ensureNonNullable(match.groups?.['link']), original: match[0], position: position(match.index, match.index + match[0].length) }))
  };
}

function position(start: number, end: number): Pos {
  return { end: { col: end, line: 0, offset: end }, start: { col: start, line: 0, offset: start } };
}

function watchScheduler(app: AppOriginal, batchSize?: number): WatchedScheduler {
  const scheduler = new StartupScanScheduler({ app, ...(batchSize !== undefined && { batchSize }) });
  const startedCallbacks: (() => void)[] = [];
  const whenScanStarted = new Promise<void>((resolve) => {
    startedCallbacks.push(resolve);
  });
  vi.spyOn(scheduler, 'schedule').mockImplementation((params) =>
    StartupScanScheduler.prototype.schedule.call(scheduler, {
      ...params,
      processBatch: (batch, yieldIfDue): Promise<void> | void => {
        for (const callback of startedCallbacks) {
          callback();
        }
        return params.processBatch(batch, yieldIfDue);
      }
    })
  );
  return { scheduler, whenScanStarted };
}

describe('Path problem labels', () => {
  it('names both new kinds and treats a misplaced attachment as a warning', () => {
    expect(PROBLEM_KIND_LABELS.path).toBe('Path compatibility');
    expect(PROBLEM_KIND_LABELS['misplaced-attachment']).toBe('Misplaced attachments');
    expect(getProblemSeverity(castTo<LinkProblem>({ misplacedAttachment: { attachmentPath: 'a.png', properAttachmentFolderPath: '/' } }), DEFAULT_SEVERITY_SETTINGS) === ProblemSeverity.Warning).toBe(true);
    expect(getProblemSeverity(castTo<LinkProblem>({ row: { targetPath: null } }), DEFAULT_SEVERITY_SETTINGS) === ProblemSeverity.Warning).toBe(false);
  });
});

describe('LinkEngine path problems', () => {
  it.each([
    [{ characters: [':'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ForbiddenCharacter }, 'Windows cannot store a name holding ":"'],
    [{ measurement: { isInBytes: true, length: 300, limit: 255, vaultRootLength: null }, platform: PathCompatibilityPlatform.Linux, type: PathCompatibilityViolationType.NameTooLong }, 'cannot store a name this long: 300 of at most 255 bytes'],
    [{ characters: ['#'], platform: null, type: PathCompatibilityViolationType.ObsidianForbiddenCharacter }, 'Obsidian links do not work with a name holding "#"'],
    [{ measurement: { isInBytes: false, length: 270, limit: 260, vaultRootLength: 10 }, platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.PathTooLong }, 'counting the vault root: 270 of at most 260 characters'],
    [{ platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ReservedName }, 'reserves this name for a device'],
    [{ platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.TrailingCharacter }, 'ending in a dot or a space'],
    [{ collidingNames: ['a.md', 'A.md'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.NameCollision }, 'Windows cannot keep this name beside "a.md", "A.md"'],
    [{ platform: null, type: PathCompatibilityViolationType.NameCollision }, 'cannot keep this name'],
    [{ collidingNames: ['x', 'y'], collisionKind: NameCollisionKind.UnicodeForm, platform: null, type: PathCompatibilityViolationType.NameCollision }, 'differ only in Unicode form, so most tools see one name: "x", "y"'],
    [{ platform: null, type: PathCompatibilityViolationType.UnicodeNotNormalized }, 'Unicode NFC']
  ])('describes %j', async (violation, message) => {
    const { engine } = await fixture({ 'Note.md': '' });
    engine.setPathViolations('Note.md', [violation]);
    const [problem] = engine.getProblems('Note.md');
    expect(problem?.row.kind).toBe('path');
    expect(problem?.message).toContain(message);
  });

  it('refuses a violation type it does not know', async () => {
    const { engine } = await fixture({ 'Note.md': '' });
    expect(() => {
      engine.setPathViolations('Note.md', [{ platform: null, type: castTo<PathCompatibilityViolationType>('Unknown') }]);
    }).toThrow();
  });

  it('clears a path and everything under it, or every path', async () => {
    const { engine } = await fixture({ 'A/B.md': '', 'C.md': '' });
    const violation = { platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ReservedName };
    engine.setPathViolations('A', [violation]);
    engine.setPathViolations('A/B.md', [violation]);
    engine.setPathViolations('C.md', [violation]);
    engine.clearPathViolations('A');
    expect(kindProblems(engine, 'path').map((problem) => problem.row.sourcePath)).toEqual(['C.md']);
    engine.clearPathViolations('Missing');
    engine.clearPathViolations(null);
    expect(kindProblems(engine, 'path')).toEqual([]);
  });
});

describe('PathCompatibilityComponent', () => {
  it('neither reports nor counts in collisions a name under an excluded path', async () => {
    const { app, engine, getScope, ready, setScope } = await fixture({ 'Bad:name.md': '', 'Calibre/Bad:book.epub': '', 'Calibre/X.md': '', 'Calibre/x.md': '' });
    setScope({ ...WINDOWS, isPathExcluded: (path) => path === 'Calibre' || path.startsWith('Calibre/') });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.load();
    await ready();
    expect(kindProblems(engine, 'path').map((problem) => problem.row.sourcePath)).toEqual(['Bad:name.md']);
    expect(component.findViolations(ensureNonNullable(app.vault.getFileByPath('Calibre/Bad:book.epub')))).toEqual([]);
    // Obsidian's vault root is `/`, and has no name of its own.
    expect(component.findViolations(castTo<TAbstractFile>({ path: '/' }))).toEqual([]);
  });

  it('checks every name at layout ready, then each create, rename and delete, and again on refresh', async () => {
    const { app, engine, getScope, ready, setScope } = await fixture({ 'Bad:name.md': '', 'Folder./Inner.md': '', 'Good.md': '' });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.refresh();
    component.load();
    expect(kindProblems(engine, 'path')).toEqual([]);
    await ready();
    expect(new Set(kindProblems(engine, 'path').map((problem) => problem.row.sourcePath))).toEqual(new Set(['Bad:name.md', 'Folder.']));
    const created = await app.vault.create('New?.md', '');
    expect(engine.getProblems(created.path)).toHaveLength(1);
    await app.vault.rename(ensureNonNullable(app.vault.getFolderByPath('Folder.')), 'Folder');
    expect(engine.getProblems('Folder.')).toEqual([]);
    expect(engine.getProblems('Folder')).toEqual([]);
    await app.vault.delete(created);
    expect(engine.getProblems('New?.md')).toEqual([]);
    setScope({ ...WINDOWS, platforms: [], shouldNormalizeUnicodeNames: false });
    component.refresh();
    expect(kindProblems(engine, 'path')).toEqual([]);
    component.unload();
  });

  it('reports names of one folder that differ only in letter case, and clears the survivor when one goes', async () => {
    const { app, engine, getScope, ready } = await fixture({ 'Sub/A.md': '', 'Sub/a.md': '', 'Sub/b.md': '' });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.load();
    await ready();
    function collisions(): string[] {
      return kindProblems(engine, 'path').filter((problem) => problem.pathViolation?.type === PathCompatibilityViolationType.NameCollision).map((problem) => problem.row.sourcePath).sort();
    }
    expect(collisions()).toEqual(['Sub/A.md', 'Sub/a.md']);
    expect(engine.getProblems('Sub/a.md')[0]?.message).toBe('Windows cannot keep this name beside "A.md", "a.md"');
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Sub/A.md')));
    expect(collisions()).toEqual([]);
    const created = await app.vault.create('Sub/B.md', '');
    expect(collisions()).toEqual(['Sub/B.md', 'Sub/b.md']);
    await app.vault.rename(created, 'Other.md');
    expect(collisions()).toEqual([]);
    // A child of a renamed folder reports an old path whose folder is gone.
    app.vault.trigger('rename', ensureNonNullable(app.vault.getFileByPath('Other.md')), 'Gone/Other.md');
    expect(collisions()).toEqual([]);
    component.unload();
  });

  it('on demand, re-checks only the entries already listed when another entry of the folder changes', async () => {
    const { app, getScope, ready } = await fixture({ 'A.md': '', 'a.md': '' });
    const engine = new LinkEngine({ app, isContinuous: (): boolean => false, notify: vi.fn() });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.load();
    await ready();
    expect(kindProblems(engine, 'path')).toEqual([]);
    component.checkTree(ensureNonNullable(app.vault.getFileByPath('a.md')));
    expect(kindProblems(engine, 'path').map((problem) => problem.row.sourcePath)).toEqual(['a.md']);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('A.md')));
    expect(kindProblems(engine, 'path')).toEqual([]);
    component.unload();
  });

  it('checks a tree in slices as checkTree does, skipping an item gone since the walk listed it, and stops when aborted', async () => {
    const { app, getScope, ready } = await fixture({ 'Bad:name.md': '', 'Sub/A.md': '', 'Sub/a.md': '', 'Sub/Deep/Bad?.md': '' });
    const engine = new LinkEngine({ app, isContinuous: (): boolean => false, notify: vi.fn() });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.load();
    await ready();
    const root = app.vault.getRoot();
    component.checkTree(root);
    const expected = kindProblems(engine, 'path').map((problem) => [problem.row.sourcePath, problem.message]);
    expect(expected.map(([path]) => path).sort()).toEqual(['Bad:name.md', 'Sub/A.md', 'Sub/Deep/Bad?.md', 'Sub/a.md']);
    engine.clearPathViolations(null);
    await component.checkTreeInSlices(root);
    expect(kindProblems(engine, 'path').map((problem) => [problem.row.sourcePath, problem.message])).toEqual(expected);

    engine.clearPathViolations(null);
    const controller = new AbortController();
    controller.abort();
    await component.checkTreeInSlices(root, controller.signal);
    expect(kindProblems(engine, 'path')).toEqual([]);

    // A subtree is judged with its root's own siblings.
    await component.checkTreeInSlices(ensureNonNullable(app.vault.getFileByPath('Sub/a.md')));
    expect(kindProblems(engine, 'path').map((problem) => problem.row.sourcePath)).toEqual(['Sub/a.md']);

    engine.clearPathViolations(null);
    const gone = ensureNonNullable(app.vault.getFileByPath('Bad:name.md'));
    const getAbstractFileByPath = app.vault.getAbstractFileByPath.bind(app.vault);
    vi.spyOn(app.vault, 'getAbstractFileByPath').mockImplementation((path) => path === gone.path ? null : getAbstractFileByPath(path));
    await component.checkTreeInSlices(root);
    expect(engine.getProblems(gone.path)).toEqual([]);
    expect(engine.getProblems('Sub/Deep/Bad?.md')).toHaveLength(1);
    component.unload();
  });

  it('ends a start scan that a refresh or an unload overtook, without judging its next batch', async () => {
    const { app, engine, getScope, ready } = await fixture({ 'A?.md': '', 'B?.md': '', 'C?.md': '' });
    const { scheduler, whenScanStarted } = watchScheduler(app, 1);
    const component = new PathCompatibilityComponent({ app, engine, getScope, scheduler });
    component.load();
    await ready();
    await whenScanStarted;
    component.unload();
    await vi.waitFor(() => {
      expect(scheduler.pendingTaskCount).toBe(0);
    });
    expect(kindProblems(engine, 'path')).toHaveLength(1);
  });

  it('reports a case collision of names that are not plain ASCII, and none for distinct ASCII names', async () => {
    const { app, engine, getScope, ready } = await fixture({ 'Plain/One.md': '', 'Plain/Two.md': '', 'Sub/Й.md': '', 'Sub/й.md': '' });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.load();
    await ready();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'path').map((problem) => problem.row.sourcePath).sort()).toEqual(['Sub/Й.md', 'Sub/й.md']);
    });
    component.unload();
  });

  it('reports a name stored on disk in another Unicode form, while the setting is on', async () => {
    const { app, engine, getScope, ready, setScope } = await fixture({ [NFC_NAME]: '' });
    getDataAdapterEx(app).files[NFC_NAME] = { realpath: NFC_NAME.normalize('NFD'), type: 'file' };
    setScope({ ...WINDOWS, platforms: [], shouldNormalizeUnicodeNames: true });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.load();
    await ready();
    const file = ensureNonNullable(app.vault.getFileByPath(NFC_NAME));
    expect(component.isUnicodeNormalized(file)).toBe(false);
    expect(engine.getProblems(NFC_NAME).map((problem) => problem.pathViolation?.type)).toEqual([PathCompatibilityViolationType.UnicodeNotNormalized]);
    setScope({ ...WINDOWS, platforms: [], shouldNormalizeUnicodeNames: false });
    component.refresh();
    expect(engine.getProblems(NFC_NAME)).toEqual([]);
    component.unload();
  });

  it('stores the name and the folders above it in NFC outermost first, stopping at a collision, then checks again', async () => {
    const { app, engine, getScope, ready } = await fixture({ 'Sub/Note.md': '' });
    const component = new PathCompatibilityComponent({ app, engine, getScope });
    component.load();
    await ready();
    const normalize = vi.spyOn(UnicodeNameNormalizer.prototype, 'normalize').mockResolvedValueOnce(UnicodeNormalizationOutcome.Normalized).mockResolvedValueOnce(UnicodeNormalizationOutcome.NotNeeded);
    const file = ensureNonNullable(app.vault.getFileByPath('Sub/Note.md'));
    expect(await component.normalizeUnicodeName(file)).toBe(UnicodeNormalizationOutcome.Normalized);
    expect(normalize.mock.calls.map(([item]) => item.path)).toEqual(['Sub', 'Sub/Note.md']);
    normalize.mockReset().mockResolvedValueOnce(UnicodeNormalizationOutcome.Collision);
    expect(await component.normalizeUnicodeName(file)).toBe(UnicodeNormalizationOutcome.Collision);
    expect(normalize).toHaveBeenCalledTimes(1);
    normalize.mockReset().mockResolvedValue(UnicodeNormalizationOutcome.NotNeeded);
    expect(await component.normalizeUnicodeName(file)).toBe(UnicodeNormalizationOutcome.NotNeeded);
    normalize.mockRestore();
    component.unload();
  });
});

describe('ProblemFixes Unicode form fix', () => {
  it('stores the name in NFC, reports a collision on disk, and offers nothing for a name collision', async () => {
    const { app, engine, getScope, notify } = await fixture({ [NFC_NAME]: '' });
    const normalizeUnicodeName = vi.fn<(file: TAbstractFile) => Promise<UnicodeNormalizationOutcome>>().mockResolvedValueOnce(UnicodeNormalizationOutcome.Normalized).mockResolvedValueOnce(UnicodeNormalizationOutcome.Collision);
    const fixes = new ProblemFixes({ addAcceptedWord: vi.fn(), addExternalUrlIgnorePattern: vi.fn(), app, getNameSuggestions: (): readonly string[] => [], getPathRepairScope: getScope, getProblems: (): readonly LinkProblem[] => engine.getAllProblems(), normalizeUnicodeName, notify, repairs: castTo({}) });
    engine.setPathViolations(NFC_NAME, [
      { platform: null, type: PathCompatibilityViolationType.UnicodeNotNormalized },
      { collidingNames: [NFC_NAME, 'Й.md'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.NameCollision }
    ]);
    const [unicodeProblem, collisionProblem] = engine.getProblems(NFC_NAME);
    const [fix] = await fixes.getFixes(ensureNonNullable(unicodeProblem));
    expect(fix?.label).toBe('Store the name in Unicode NFC');
    await ensureNonNullable(fix).run();
    expect(normalizeUnicodeName).toHaveBeenCalledWith(app.vault.getFileByPath(NFC_NAME));
    await expect(ensureNonNullable(fix).run()).rejects.toThrow('already holds that spelling');
    expect(await fixes.getFixes(ensureNonNullable(collisionProblem))).toEqual([]);
  });
});

describe('ProblemFixes path fix', () => {
  it('renames to the repaired name inside the same folder, and undoes the rename', async () => {
    const { app, engine, fixes, notify } = await fixture({ 'Sub/Bad:name.md': '' });
    engine.setPathViolations('Sub/Bad:name.md', [{ characters: [':'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ForbiddenCharacter }]);
    const [fix] = await fixes.getFixes(ensureNonNullable(engine.getProblems('Sub/Bad:name.md')[0]));
    expect(fix?.label).toBe('Rename to Bad-name.md');
    await ensureNonNullable(fix).run();
    expect(app.vault.getFileByPath('Sub/Bad-name.md')).not.toBeNull();
    const undo = ensureNonNullable(notify.mock.calls[0])[1];
    await undo();
    expect(app.vault.getFileByPath('Sub/Bad:name.md')).not.toBeNull();
    await expect(undo()).rejects.toThrow('Cannot undo');
  });

  it('renames a folder, keeping no extension', async () => {
    const { app, engine, fixes } = await fixture({ 'Bad:dir/Note.md': '' });
    engine.setPathViolations('Bad:dir', [{ characters: [':'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ForbiddenCharacter }]);
    const [fix] = await fixes.getFixes(ensureNonNullable(engine.getProblems('Bad:dir')[0]));
    expect(fix?.label).toBe('Rename to Bad-dir');
    await ensureNonNullable(fix).run();
    expect(app.vault.getFolderByPath('Bad-dir')).not.toBeNull();
  });

  it('offers nothing for a gone path or a name the current platforms accept, and refuses a taken target', async () => {
    const { app, engine, fixes, setScope } = await fixture({ 'Bad-name.md': '', 'Bad:name.md': '' });
    engine.setPathViolations('Bad:name.md', [{ characters: [':'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ForbiddenCharacter }]);
    const problem = ensureNonNullable(engine.getProblems('Bad:name.md')[0]);
    const [fix] = await fixes.getFixes(problem);
    await expect(ensureNonNullable(fix).run()).rejects.toThrow('already exists');
    setScope({ ...WINDOWS, platforms: [], shouldNormalizeUnicodeNames: false });
    expect(await fixes.getFixes(problem)).toEqual([]);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Bad:name.md')));
    expect(await fixes.getFixes(problem)).toEqual([]);
  });
});

describe('MisplacedAttachmentComponent', () => {
  it('leaves attachments in shared paths alone, judges notes with a listed ending as attachments, and keeps another index', async () => {
    const { app, engine, ready } = await fixture({ 'Elsewhere/Drawing.board.md': '', 'Elsewhere/image.png': '', 'Note.md': '![[Elsewhere/image.png]] ![[Shared/logo.png]] ![[Elsewhere/Drawing.board.md]]', 'Shared/logo.png': '' });
    const otherIndex = new CaseInsensitiveFileIndexComponent(app);
    otherIndex.load();
    const component = new MisplacedAttachmentComponent({
      app,
      engine,
      getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report,
      getTreatAsAttachmentExtensions: (): readonly string[] => ['.BOARD.md'],
      isSharedAttachmentPath: (path): boolean => path.startsWith('Shared/')
    });
    component.load();
    await ready();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment').map((problem) => problem.misplacedAttachment?.attachmentPath).sort()).toEqual(['Elsewhere/Drawing.board.md', 'Elsewhere/image.png']);
    });
    component.beginCheck();
    await component.check('Note.md');
    component.endCheck(['Note.md']);
    expect(getCaseInsensitiveFileIndex(app)).not.toBeNull();
    component.unload();
    otherIndex.unload();
  });

  it('reports an embed of an attachment outside the note\'s attachment folder, and moves it there', async () => {
    const { app, engine, fixes, notify, ready } = await fixture({ 'Elsewhere/image.png': '', 'Note.md': '![[Elsewhere/image.png]]' });
    const mode = { value: ExternalAttachmentLinkMode.Report };
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => mode.value });
    component.load();
    component.refresh();
    await ready();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toHaveLength(1);
    });
    const problem = ensureNonNullable(kindProblems(engine, 'misplaced-attachment')[0]);
    expect(problem.row.sourcePath).toBe('Note.md');
    expect(problem.misplacedAttachment).toEqual({ attachmentPath: 'Elsewhere/image.png', properAttachmentFolderPath: '/' });
    const [fix] = await fixes.getFixes(problem);
    expect(fix?.label).toBe('Move image.png to /');
    await ensureNonNullable(fix).run();
    expect(app.vault.getFileByPath('image.png')).not.toBeNull();
    expect(await fixes.getFixes(problem)).toEqual([]);
    await ensureNonNullable(notify.mock.calls[0])[1]();
    expect(app.vault.getFileByPath('Elsewhere/image.png')).not.toBeNull();
    mode.value = ExternalAttachmentLinkMode.Ignore;
    component.refresh();
    expect(kindProblems(engine, 'misplaced-attachment')).toEqual([]);
    component.unload();
  });

  it('re-judges a note when its rows change, and leaves an attachment in its proper folder alone', async () => {
    const { app, caches, engine, ready } = await fixture({ 'Elsewhere/image.png': '', 'Note.md': '', 'photo.png': '' });
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report });
    component.load();
    await ready();
    const note = ensureNonNullable(app.vault.getFileByPath('Note.md'));
    caches.set(note.path, metadata('![[photo.png]] ![[Elsewhere/image.png]]'));
    engine.update({ kind: 'changed', path: note.path });
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment').map((problem) => problem.misplacedAttachment?.attachmentPath)).toEqual(['Elsewhere/image.png']);
    });
    caches.set(note.path, metadata(''));
    engine.update({ kind: 'changed', path: note.path });
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toEqual([]);
    });
    component.unload();
  });

  it('rebuilds the index once for many notes judged again back to back, and publishes a later change after the throttle', async () => {
    const NOTE_COUNT = 50;
    const files: Record<string, string> = { 'Elsewhere/image.png': '', 'photo.png': '' };
    const notePaths = Array.from({ length: NOTE_COUNT }, (_, index) => `Note ${String(index)}.md`);
    for (const path of notePaths) {
      files[path] = '![[photo.png]]';
    }
    const { app, caches, engine, ready } = await fixture(files);
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report });
    component.load();
    await ready();
    const rebuilds = vi.spyOn(MisplacedAttachmentIndex.prototype, 'getReported');
    await vi.waitFor(() => {
      expect(rebuilds).toHaveBeenCalledTimes(1);
    });
    rebuilds.mockClear();
    for (const path of notePaths) {
      caches.set(path, metadata('![[Elsewhere/image.png]]'));
    }
    engine.updateMany(notePaths.map((path) => ({ kind: 'changed', path })));
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toHaveLength(NOTE_COUNT);
    });
    expect(rebuilds).toHaveBeenCalledTimes(1);
    const [firstPath = ''] = notePaths;
    caches.set(firstPath, metadata('![[photo.png]]'));
    engine.update({ kind: 'changed', path: firstPath });
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toHaveLength(NOTE_COUNT - 1);
    });
    expect(rebuilds).toHaveBeenCalledTimes(2);
    component.unload();
  });

  it('skips links to notes, and keeps only the latest judgement when a note changes during a scan', async () => {
    const { app, caches, engine, ready } = await fixture({ 'Elsewhere/image.png': '', 'Note.md': '![[Other]] ![[Elsewhere/image.png]]', 'Other.md': '' });
    // One note per batch, so the scan keeps its file index across batches.
    const { scheduler, whenScanStarted } = watchScheduler(app, 1);
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report, scheduler });
    component.load();
    const note = ensureNonNullable(app.vault.getFileByPath('Note.md'));
    await ready();
    await whenScanStarted;
    // The scan is awaiting the first note's placement; two changes start two newer checks of the same note.
    caches.set(note.path, metadata('![[Elsewhere/image.png]]'));
    engine.update({ kind: 'changed', path: note.path });
    engine.update({ kind: 'changed', path: note.path });
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment').map((problem) => problem.row.link)).toEqual(['Elsewhere/image.png']);
    });
    component.unload();
  });

  it('ignores unresolved links, and drops a deleted note\'s problems', async () => {
    const { app, engine, ready } = await fixture({ 'Elsewhere/image.png': '', 'Note.md': '![[Missing.png]] ![[Elsewhere/image.png]]' });
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report });
    component.load();
    await ready();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment').map((problem) => problem.row.link)).toEqual(['Elsewhere/image.png']);
    });
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Note.md')));
    engine.update({ kind: 'delete', path: 'Note.md' });
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toEqual([]);
    });
    component.unload();
  });

  it('stops a scan and a judgement that finish after it is unloaded', async () => {
    const { app, engine, ready } = await fixture({ 'Elsewhere/image.png': '', 'Note.md': '![[Elsewhere/image.png]]' });
    const { scheduler, whenScanStarted } = watchScheduler(app);
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report, scheduler });
    component.load();
    await ready();
    await whenScanStarted;
    engine.update({ kind: 'changed', path: 'Note.md' });
    component.unload();
    await new Promise((resolve) => {
      window.setTimeout(resolve, 50);
    });
    expect(kindProblems(engine, 'misplaced-attachment')).toEqual([]);
  });

  it('stops following on reset, judges again on restart, and queues nothing once unloaded', async () => {
    const { app, caches, engine, ready } = await fixture({ 'Elsewhere/image.png': '', 'Elsewhere/other.png': '', 'Note.md': '![[Elsewhere/image.png]]' });
    const { scheduler } = watchScheduler(app);
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report, scheduler });
    component.load();
    await ready();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toHaveLength(1);
    });
    component.reset();
    engine.reset();
    caches.set('Note.md', metadata('![[Elsewhere/image.png]] ![[Elsewhere/other.png]]'));
    engine.initialize();
    await new Promise((resolve) => {
      window.setTimeout(resolve, 50);
    });
    expect(kindProblems(engine, 'misplaced-attachment')).toEqual([]);
    component.restart();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toHaveLength(2);
    });
    component.unload();
    const enqueue = vi.spyOn(scheduler, 'enqueue');
    component.restart();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('judges nothing when it is unloaded before the metadata cache is ready', async () => {
    const { app, engine, ready } = await fixture({ 'Elsewhere/image.png': '', 'Note.md': '![[Elsewhere/image.png]]' });
    app.metadataCache.inProgressTaskCount = 1;
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report });
    component.load();
    const readyPromise = ready();
    component.unload();
    app.metadataCache.inProgressTaskCount = 0;
    app.metadataCache.trigger('resolved');
    await readyPromise;
    await new Promise((resolve) => {
      window.setTimeout(resolve, 50);
    });
    expect(kindProblems(engine, 'misplaced-attachment')).toEqual([]);
  });
});

describe('ProblemFixes misplaced-attachment fix', () => {
  it('offers nothing once the attachment is gone, and refuses to move a file that disappeared after the offer', async () => {
    const { app, engine, fixes, ready } = await fixture({ 'Elsewhere/image.png': '', 'Note.md': '![[Elsewhere/image.png]]' });
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report });
    component.load();
    await ready();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toHaveLength(1);
    });
    const problem = ensureNonNullable(kindProblems(engine, 'misplaced-attachment')[0]);
    // The proper folder is asked again when the fixes are offered, so a changed setting is honoured.
    app.vault.setConfig('attachmentFolderPath', 'Files');
    const [fix] = await fixes.getFixes(problem);
    expect(fix?.label).toBe('Move image.png to Files');
    app.vault.setConfig('attachmentFolderPath', 'Elsewhere');
    expect(await fixes.getFixes(problem)).toEqual([]);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Elsewhere/image.png')));
    await expect(ensureNonNullable(fix).run()).rejects.toThrow('changed since');
    expect(await fixes.getFixes(problem)).toEqual([]);
    component.unload();
  });
});

describe('ProblemFixes batched misplaced-attachment moves', () => {
  function misplaced(notePath: string, attachmentPath: string): LinkProblem {
    return castTo<LinkProblem>({ misplacedAttachment: { attachmentPath, properAttachmentFolderPath: '/' }, row: { kind: 'embed', link: attachmentPath, sourcePath: notePath } });
  }

  it('plans one move per attachment found by the check, applies them as one step and undoes them', async () => {
    const { app, engine, fixes, notify, ready } = await fixture({ 'A/one.png': '', 'B/two.png': '', 'Note.md': '![[A/one.png]] ![[B/two.png]] ![[A/one.png]]' });
    const component = new MisplacedAttachmentComponent({ app, engine, getMode: (): ExternalAttachmentLinkMode => ExternalAttachmentLinkMode.Report });
    component.load();
    await ready();
    await vi.waitFor(() => {
      expect(kindProblems(engine, 'misplaced-attachment')).toHaveLength(3);
    });
    const plan = await fixes.planUnambiguousFixes(kindProblems(engine, 'misplaced-attachment'));
    expect(plan.edits).toEqual([]);
    expect(plan.moves).toEqual([{ newPath: 'one.png', oldPath: 'A/one.png' }, { newPath: 'two.png', oldPath: 'B/two.png' }]);
    expect(plan.fixes.map((fix) => fix.label)).toEqual(['Move one.png to /', 'Move one.png to /', 'Move two.png to /']);
    await fixes.applyPlan(plan);
    expect(app.vault.getFileByPath('one.png')).not.toBeNull();
    expect(app.vault.getFileByPath('two.png')).not.toBeNull();
    const [message, undo] = ensureNonNullable(notify.mock.calls[0]);
    expect(message).toBe('Applied 3 quick fix(es) by moving 2 attachment(s).');
    await undo();
    expect(app.vault.getFileByPath('A/one.png')).not.toBeNull();
    expect(app.vault.getFileByPath('B/two.png')).not.toBeNull();
    component.unload();
  });

  it('leaves out an attachment with two destinations, a taken destination, a shared name, a placed or a gone attachment', async () => {
    const { app, fixes } = await fixture({
      'A/Note.md': '',
      'B/Note.md': '',
      'Gone/x.png': '',
      'Here/placed.png': '',
      'Note.md': '',
      'P/dup.png': '',
      'Q/dup.png': '',
      'S/split.png': '',
      'T/taken.png': '',
      'taken.png': ''
    });
    app.vault.setConfig('attachmentFolderPath', './');
    const problems = [
      misplaced('A/Note.md', 'S/split.png'),
      misplaced('B/Note.md', 'S/split.png'),
      misplaced('Note.md', 'T/taken.png'),
      misplaced('Note.md', 'P/dup.png'),
      misplaced('Note.md', 'Q/dup.png'),
      misplaced('Here/Note.md', 'Here/placed.png'),
      misplaced('Note.md', 'Gone/x.png')
    ];
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Gone/x.png')));
    const plan = await fixes.planUnambiguousFixes(problems);
    expect(plan).toEqual({ edits: [], fixes: [], moves: [], normalizations: [], pluginRemovals: [], renames: [] });
  });

  it('skips a move whose attachment changed after the plan, says so, and refuses to undo over a taken path', async () => {
    const { app, fixes, notify } = await fixture({ 'A/one.png': '', 'B/two.png': '', 'Note.md': '' });
    const plan = await fixes.planUnambiguousFixes([misplaced('Note.md', 'A/one.png'), misplaced('Note.md', 'B/two.png')]);
    expect(plan.moves).toHaveLength(2);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('B/two.png')));
    await fixes.applyPlan(plan);
    const [message, undo] = ensureNonNullable(notify.mock.calls[0]);
    expect(message).toBe('Applied 2 quick fix(es) by moving 2 attachment(s). 1 attachment(s) changed since the plan and were left where they are.');
    await app.vault.create('A/one.png', '');
    await expect(undo()).rejects.toThrow('Cannot undo the move of one.png');
  });

  it('moves into a folder it creates', async () => {
    const { app, fixes } = await fixture({ 'A/one.png': '', 'Note.md': '' });
    app.vault.setConfig('attachmentFolderPath', 'Files');
    const plan = await fixes.planUnambiguousFixes([misplaced('Note.md', 'A/one.png')]);
    await fixes.applyPlan(plan);
    expect(app.vault.getFileByPath('Files/one.png')).not.toBeNull();
  });

  it('names notes and moves in its extent', () => {
    const edit = { after: 'b', before: 'a', path: 'N.md' };
    const move = { newPath: 'a.png', oldPath: 'A/a.png' };
    expect(describePlanExtent({ edits: [], moves: [], normalizations: [], pluginRemovals: [], renames: [] })).toBe('in 0 note(s)');
    expect(describePlanExtent({ edits: [edit], moves: [], normalizations: [], pluginRemovals: [], renames: [] })).toBe('in 1 note(s)');
    expect(describePlanExtent({ edits: [edit], moves: [move], normalizations: [], pluginRemovals: [], renames: [] })).toBe('in 1 note(s) and by moving 1 attachment(s)');
    expect(describePlanExtent({ edits: [], moves: [], normalizations: ['a.md'], pluginRemovals: [], renames: [] })).toBe('by storing 1 name(s) in Unicode NFC');
    expect(describePlanExtent({ edits: [edit], moves: [move], normalizations: ['a.md'], pluginRemovals: [], renames: [] })).toBe('in 1 note(s) and by moving 1 attachment(s) and by storing 1 name(s) in Unicode NFC');
    expect(describePlanExtent({ edits: [], moves: [], normalizations: [], pluginRemovals: ['gone'], renames: [move] })).toBe('by renaming 1 item(s) and by removing 1 id(s) from the enabled community plugins');
  });
});

interface UnicodeFixture extends Fixture {
  readonly normalizeUnicodeName: ReturnType<typeof vi.fn<(file: TAbstractFile) => Promise<UnicodeNormalizationOutcome>>>;
}

describe('ProblemFixes batched Unicode form fixes', () => {
  async function setup(): Promise<UnicodeFixture> {
    const base = await fixture({ 'A/b.md': '', 'Gone.md': '', [NFC_NAME]: '', 'Note.md': '' });
    const normalizeUnicodeName = vi.fn<(file: TAbstractFile) => Promise<UnicodeNormalizationOutcome>>().mockResolvedValue(UnicodeNormalizationOutcome.Normalized);
    const fixes = new ProblemFixes({ addAcceptedWord: vi.fn(), addExternalUrlIgnorePattern: vi.fn(), app: base.app, getNameSuggestions: (): readonly string[] => [], getPathRepairScope: base.getScope, getProblems: (): readonly LinkProblem[] => base.engine.getAllProblems(), normalizeUnicodeName, notify: base.notify, repairs: castTo({}) });
    for (const path of [NFC_NAME, 'A/b.md', 'A', 'Gone.md']) {
      base.engine.setPathViolations(path, [{ platform: null, type: PathCompatibilityViolationType.UnicodeNotNormalized }]);
    }
    base.engine.setPathViolations('Note.md', [{ collidingNames: ['Note.md', 'note.md'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.NameCollision }]);
    await base.app.vault.delete(ensureNonNullable(base.app.vault.getFileByPath('Gone.md')));
    return { ...base, fixes, normalizeUnicodeName };
  }

  it('plans one name per path still in the vault, outermost first, and leaves name collisions out', async () => {
    const { engine, fixes } = await setup();
    const plan = await fixes.planUnambiguousFixes(kindProblems(engine, 'path'));
    expect(plan.normalizations).toEqual(['A', 'A/b.md', NFC_NAME]);
    expect(plan.fixes.map((fix) => [fix.problem.row.sourcePath, fix.label])).toEqual([
      ['A', 'Store the name in Unicode NFC'],
      ['A/b.md', 'Store the name in Unicode NFC'],
      [NFC_NAME, 'Store the name in Unicode NFC']
    ]);
    expect(plan.edits).toEqual([]);
    expect(plan.moves).toEqual([]);
  });

  it('stores each name, says Undo leaves them, and counts a collision or a gone item as left alone', async () => {
    const { app, engine, fixes, normalizeUnicodeName, notify } = await setup();
    const plan = await fixes.planUnambiguousFixes(kindProblems(engine, 'path'));
    normalizeUnicodeName.mockResolvedValueOnce(UnicodeNormalizationOutcome.NotNeeded).mockResolvedValueOnce(UnicodeNormalizationOutcome.Collision);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath(NFC_NAME)));
    await fixes.applyPlan(plan);
    expect(normalizeUnicodeName.mock.calls.map(([file]) => file.path)).toEqual(['A', 'A/b.md']);
    const [message, undo] = ensureNonNullable(notify.mock.calls[0]);
    expect(message).toBe('Applied 3 quick fix(es) by storing 3 name(s) in Unicode NFC. 2 name(s) were left as they are: each changed since the plan, or its folder on disk already holds the NFC spelling. Undo does not revert the 1 name(s) stored in Unicode NFC.');
    await expect(undo()).resolves.toBeUndefined();
  });
});

describe('ProblemFixes batched renames', () => {
  function forbidden(engine: LinkEngine, path: string): void {
    engine.setPathViolations(path, [{ characters: [':'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ForbiddenCharacter }]);
  }

  it('plans one rename per item, deepest first, and leaves out a taken name, a shared name, an accepted name, a gone item and a collision', async () => {
    const { app, engine, fixes } = await fixture({ 'A:b/c:d.md': '', 'Gone:x.md': '', 'Ok.md': '', 'Shared-x.md': '', 'Shared:x.md': '', 'Two:y.md': '', 'Two?y.md': '' });
    for (const path of ['A:b', 'A:b/c:d.md', 'Gone:x.md', 'Ok.md', 'Shared:x.md', 'Two:y.md', 'Two?y.md']) {
      forbidden(engine, path);
    }
    engine.setPathViolations('Ok.md', [
      { characters: [':'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.ForbiddenCharacter },
      { collidingNames: ['Ok.md', 'ok.md'], platform: PathCompatibilityPlatform.Windows, type: PathCompatibilityViolationType.NameCollision }
    ]);
    await app.vault.delete(ensureNonNullable(app.vault.getFileByPath('Gone:x.md')));
    const plan = await fixes.planUnambiguousFixes(kindProblems(engine, 'path'));
    expect(plan.renames).toEqual([{ newPath: 'A:b/c-d.md', oldPath: 'A:b/c:d.md' }, { newPath: 'A-b', oldPath: 'A:b' }]);
    expect(plan.fixes.map((fix) => [fix.problem.row.sourcePath, fix.label])).toEqual([['A:b/c:d.md', 'Rename to c-d.md'], ['A:b', 'Rename to A-b']]);
  });

  it('renames as one step, counts an item changed since the plan, and undoes the renames', async () => {
    const { app, engine, fixes, notify } = await fixture({ 'A:b/c:d.md': '', 'E:f.md': '' });
    for (const path of ['A:b', 'A:b/c:d.md', 'E:f.md']) {
      forbidden(engine, path);
    }
    const plan = await fixes.planUnambiguousFixes(kindProblems(engine, 'path'));
    await app.vault.create('E-f.md', '');
    await fixes.applyPlan(plan);
    expect(app.vault.getFileByPath('A-b/c-d.md')).not.toBeNull();
    expect(app.vault.getFileByPath('E:f.md')).not.toBeNull();
    const [message, undo] = ensureNonNullable(notify.mock.calls[0]);
    expect(message).toBe('Applied 3 quick fix(es) by renaming 3 item(s). 1 item(s) changed since the plan, or their new name got taken, and kept their names.');
    await undo();
    expect(app.vault.getFileByPath('A:b/c:d.md')).not.toBeNull();
    expect(app.vault.getFolderByPath('A-b')).toBeNull();
  });
});
