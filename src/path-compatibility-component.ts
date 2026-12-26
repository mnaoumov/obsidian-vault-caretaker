import type {
  PathCompatibilityPlatform,
  PathCompatibilityViolation
} from '@mnaoumov/obsidian-lib/path-compatibility';
import type {
  App,
  TAbstractFile,
  TFolder
} from 'obsidian';

import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { isFolder } from '@mnaoumov/obsidian-lib/file-system';
import {
  findNameCollisions,
  findPathCompatibilityViolations,
  PathCompatibilityViolationType
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { LinkEngine } from './link-engine.ts';

import { AdaptiveBatchSize } from './adaptive-batch-size.ts';
import {
  STARTUP_SCAN_BATCH_SIZE,
  StartupScanScheduler
} from './startup-scan-scheduler.ts';
import {
  UnicodeNameNormalizer,
  UnicodeNormalizationOutcome
} from './unicode-name-normalizer.ts';

// eslint-disable-next-line no-control-regex -- Every ASCII character, control characters included.
const ASCII_REG_EXP = /^[\u{0}-\u{7F}]*$/u;

/**
The collision violations of the entries of one folder, by path.
*/
export type CollisionViolations = ReadonlyMap<string, readonly PathCompatibilityViolation[]>;

/**
Lifecycle dependencies for path checks.
*/
export interface PathCompatibilityComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  Read for every check, so a settings change applies from the next one; {@link PathCompatibilityComponent.refresh} applies it
  to the whole vault.
  */
  readonly getScope: () => PathCompatibilityScope;
  /**
  Runs the start scan beside the plugin's other whole-vault scans; one of its own by default.
  */
  readonly scheduler?: StartupScanScheduler;
}

/**
The rules every name is held to.
*/
export interface PathCompatibilityScope {
  /**
  Whether the names under a path are left as they are: never reported, never repaired. Nothing is excluded when absent.
  */
  readonly isPathExcluded?: (path: string, isFolder: boolean) => boolean;
  /**
  The length of the longest vault root path the vault is expected to live under, in characters.
  */
  readonly maxVaultRootPathLength: number;
  /**
  The platforms whose naming rules are enforced; empty turns the check off.
  */
  readonly platforms: readonly PathCompatibilityPlatform[];
  /**
  Whether a name stored on disk in a Unicode form other than NFC is reported.
  */
  readonly shouldNormalizeUnicodeNames: boolean;
}

/**
Feeds the engine path problems: every file and folder name at layout ready, then each name a create or rename brings.

Name collisions are judged per folder, so a create, rename or delete also re-checks the other entries of each folder it
touches.
*/
export class PathCompatibilityComponent extends ComponentEx {
  private readonly app: App;
  private readonly engine: LinkEngine;
  private readonly getScope: () => PathCompatibilityScope;
  private isReady = false;
  private readonly normalizer: UnicodeNameNormalizer;
  private scanGeneration = 0;
  private readonly scheduler: StartupScanScheduler;

  public constructor(params: PathCompatibilityComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.getScope = params.getScope;
    this.normalizer = new UnicodeNameNormalizer({ app: params.app });
    this.scheduler = params.scheduler ?? new StartupScanScheduler({ app: params.app });
  }

  /**
  Checks a file name, or a folder name and every name under it, now, whatever the check mode.

  A folder's path is a prefix of every path under it, so a rename of the folder changes them all.
  */
  public checkTree(file: TAbstractFile): void {
    this.checkTreeWith(file, this.findCollisionViolations(file.parent));
  }

  /**
  Checks a file name, or a folder name and every name under it, whatever the check mode, in slices sized by time, each
  in a task of its own, so a whole-vault walk never holds the main thread for long: in one pass it was a task of 1.2 s
  on a vault of 76,807 files and 14,688 folders.

  @param root - The item to check with everything under it.
  @param abortSignal - Stops the walk before its next slice.
  @returns Whether the walk reached its end; `false` when it was stopped.
  */
  public async checkTreeInSlices(root: TAbstractFile, abortSignal?: AbortSignal): Promise<boolean> {
    const items = collectTree(root);
    const walker = this.createTreeWalker(root);
    const batchSize = new AdaptiveBatchSize({ maxSize: STARTUP_SCAN_BATCH_SIZE });
    for (let start = 0; start < items.length;) {
      await yieldToEventLoop();
      if (abortSignal?.aborted) {
        return false;
      }
      const slice = items.slice(start, start + batchSize.size);
      start += slice.length;
      await batchSize.measure(() => {
        walker(slice);
      });
    }
    return !abortSignal?.aborted;
  }

  /**
  The entries of one folder whose stored names resolve to one name on an enabled platform, by path. Excluded entries
  take no part.
  */
  public findCollisionViolations(folder: null | TFolder): CollisionViolations {
    const violationsByPath = new Map<string, readonly PathCompatibilityViolation[]>();
    if (!folder) {
      return violationsByPath;
    }
    const scope = this.getScope();
    const pathsByName = new Map<string, string>();
    for (const child of folder.children) {
      if (!isExcluded(scope, child)) {
        pathsByName.set(this.normalizer.getStoredName(child), child.path);
      }
    }
    const names = [...pathsByName.keys()];
    if (scope.platforms.length === 0 || !canCollide(names)) {
      return violationsByPath;
    }
    for (const collision of findNameCollisions({ names, platforms: scope.platforms })) {
      // A collision names only names it was given.
      for (const name of collision.names) {
        violationsByPath.set(ensureNonNullable(pathsByName.get(name)), collision.violations);
      }
    }
    return violationsByPath;
  }

  /**
  What the current rules object to in the name of one item, name collisions aside; empty for an excluded item.
  */
  public findViolations(file: TAbstractFile): PathCompatibilityViolation[] {
    // The vault root has no name of its own.
    if (file.path === '/') {
      return [];
    }
    const scope = this.getScope();
    if (isExcluded(scope, file)) {
      return [];
    }
    const violations = findPathCompatibilityViolations({ isFolder: isFolder(file), maxVaultRootPathLength: scope.maxVaultRootPathLength, path: file.path, platforms: scope.platforms });
    // `file.path` is NFC whatever the disk holds, so only the stored name can show this.
    if (scope.shouldNormalizeUnicodeNames && !this.normalizer.isNormalized(file)) {
      violations.push({ platform: null, type: PathCompatibilityViolationType.UnicodeNotNormalized });
    }
    return violations;
  }

  /**
  Whether the name of an item, as stored on disk, is in Unicode NFC.
  */
  public isUnicodeNormalized(file: TAbstractFile): boolean {
    return this.normalizer.isNormalized(file);
  }

  /**
  Stores the name of an item, and of each folder above it, in Unicode NFC on disk, outermost first, then checks the item
  again. The vault path does not change, so nothing else sees a rename.

  @returns {@link UnicodeNormalizationOutcome.Collision} when a folder on the way already holds the NFC spelling as a
  separate entry; nothing under that folder is changed then.
  */
  public async normalizeUnicodeName(file: TAbstractFile): Promise<UnicodeNormalizationOutcome> {
    const chain: TAbstractFile[] = [];
    for (let current: null | TAbstractFile = file; current && current.path !== '/'; current = current.parent) {
      chain.unshift(current);
    }
    let outcome = UnicodeNormalizationOutcome.NotNeeded;
    for (const item of chain) {
      const itemOutcome = await this.normalizer.normalize(item);
      if (itemOutcome === UnicodeNormalizationOutcome.Collision) {
        outcome = itemOutcome;
        break;
      }
      if (itemOutcome === UnicodeNormalizationOutcome.Normalized) {
        outcome = itemOutcome;
      }
    }
    for (const item of chain) {
      this.checkTree(item);
    }
    return outcome;
  }

  public override onload(): void {
    this.app.workspace.onLayoutReady(() => {
      // Obsidian replays a create event for every file while it loads the vault; the scan below covers those.
      this.registerEvent(this.app.vault.on('create', (file) => {
        if (this.engine.isContinuous('paths')) {
          this.checkTree(file);
        }
        this.checkSiblings(file.parent);
      }));
      this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
        const clearedPaths = this.engine.clearPathViolations(oldPath);
        if (this.engine.isContinuous('paths') || clearedPaths.length > 0) {
          this.checkTree(file);
        }
        this.checkSiblings(this.app.vault.getFolderByPath(getParentPath(oldPath)));
        this.checkSiblings(file.parent);
      }));
      this.registerEvent(this.app.vault.on('delete', (file) => {
        this.engine.clearPathViolations(file.path);
        this.checkSiblings(this.app.vault.getFolderByPath(getParentPath(file.path)));
      }));
      this.isReady = true;
      this.refresh();
    });
  }

  public override onunload(): void {
    // A scan still queued or running ends at its next batch.
    this.scanGeneration++;
  }

  /**
  Checks every name again, after a setting changed; on demand, only the names already listed.
  */
  public refresh(): void {
    if (!this.isReady) {
      return;
    }
    const generation = ++this.scanGeneration;
    const clearedPaths = this.engine.clearPathViolations(null);
    if (this.engine.isContinuous('paths')) {
      this.scheduleScan(generation);
      return;
    }
    for (const path of clearedPaths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file) {
        this.check(file, this.findCollisionViolations(file.parent));
      }
    }
  }

  private check(file: TAbstractFile, collisionViolations: CollisionViolations): void {
    // The vault root has no name of its own.
    if (file.path === '/') {
      return;
    }
    const violations = this.findViolations(file);
    violations.push(...(collisionViolations.get(file.path) ?? []));
    this.engine.setPathViolations(file.path, violations);
  }

  /**
  Re-checks the direct entries of a folder, whose collisions an entry arriving or leaving may have changed: all of them
  in continuous mode, on demand only those listing a path problem.
  */
  private checkSiblings(folder: null | TFolder): void {
    if (!folder) {
      return;
    }
    const collisionViolations = this.findCollisionViolations(folder);
    const isContinuous = this.engine.isContinuous('paths');
    for (const child of folder.children) {
      if (isContinuous || this.engine.getProblems(child.path).some((problem) => problem.pathViolation)) {
        this.check(child, collisionViolations);
      }
    }
  }

  private checkTreeWith(file: TAbstractFile, collisionViolations: CollisionViolations): void {
    this.check(file, collisionViolations);
    if (!isFolder(file)) {
      return;
    }
    const childCollisionViolations = this.findCollisionViolations(file);
    for (const child of file.children) {
      this.checkTreeWith(child, childCollisionViolations);
    }
  }

  /**
  Returns a judge of items of the tree under `root`, which computes the collisions of each folder once, the first time
  one of its entries comes, and skips an item that left the vault since the walk listed it.
  */
  private createTreeWalker(root: TAbstractFile): (items: readonly TAbstractFile[]) => void {
    const collisionViolationsByFolder = new Map<TFolder, CollisionViolations>();
    const rootCollisionViolations = this.findCollisionViolations(root.parent);
    return (items) => {
      for (const item of items) {
        if (this.app.vault.getAbstractFileByPath(item.path) !== item) {
          continue;
        }
        let collisionViolations = rootCollisionViolations;
        if (item !== root && item.parent) {
          const parent = item.parent;
          collisionViolations = collisionViolationsByFolder.get(parent) ?? this.findCollisionViolations(parent);
          collisionViolationsByFolder.set(parent, collisionViolations);
        }
        this.check(item, collisionViolations);
      }
    };
  }

  /**
  The start scan, and the one after a setting changed: every name, in the scheduler's batches.
  */
  private scheduleScan(generation: number): void {
    const root = this.app.vault.getRoot();
    const walker = this.createTreeWalker(root);
    const isCancelled = (): boolean => !this.isReady || this.scanGeneration !== generation || !this.engine.isContinuous('paths');
    invokeAsyncSafely(() =>
      this.scheduler.schedule({
        isCancelled,
        // The vault root has no name of its own, so its own judgement is left out.
        items: () => collectTree(root).slice(1),
        processBatch: walker
      })
    );
  }
}

/**
Whether two of the distinct names of one folder may collide on some platform; `false` only when they provably cannot.

Two names whose case folds are equal are equal upper-cased too, for every Unicode code point (the test checks each one),
so names in NFC that stay distinct upper-cased collide nowhere. Folding every name code point by code point was most of
the path walk's own time on the owner's vault, whose names are mostly not ASCII.
*/
export function canCollide(names: readonly string[]): boolean {
  if (names.length <= 1) {
    return false;
  }
  // Plain ASCII is already NFC.
  const upperCasedNames = new Set(names.map((name) => (ASCII_REG_EXP.test(name) ? name : name.normalize('NFC')).toUpperCase()));
  return upperCasedNames.size < names.length;
}

/**
Every item of a tree, the root first and each folder before what it holds.
*/
function collectTree(root: TAbstractFile): TAbstractFile[] {
  const items: TAbstractFile[] = [];
  const pending: TAbstractFile[] = [root];
  for (let item = pending.pop(); item; item = pending.pop()) {
    items.push(item);
    if (isFolder(item)) {
      for (let index = item.children.length - 1; index >= 0; index--) {
        pending.push(ensureNonNullable(item.children[index]));
      }
    }
  }
  return items;
}

function getParentPath(path: string): string {
  const slashIndex = path.lastIndexOf('/');
  return slashIndex === -1 ? '/' : path.slice(0, slashIndex);
}

function isExcluded(scope: PathCompatibilityScope, file: TAbstractFile): boolean {
  return scope.isPathExcluded?.(file.path, isFolder(file)) ?? false;
}
