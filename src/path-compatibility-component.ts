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
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { LinkEngine } from './link-engine.ts';

import {
  UnicodeNameNormalizer,
  UnicodeNormalizationOutcome
} from './unicode-name-normalizer.ts';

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

  public constructor(params: PathCompatibilityComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.getScope = params.getScope;
    this.normalizer = new UnicodeNameNormalizer({ app: params.app });
  }

  /**
  Checks a file name, or a folder name and every name under it, now, whatever the check mode.

  A folder's path is a prefix of every path under it, so a rename of the folder changes them all.
  */
  public checkTree(file: TAbstractFile): void {
    this.checkTreeWith(file, this.findCollisionViolations(file.parent));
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
    for (const collision of findNameCollisions({ names: [...pathsByName.keys()], platforms: scope.platforms })) {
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

  /**
  Checks every name again, after a setting changed; on demand, only the names already listed.
  */
  public refresh(): void {
    if (!this.isReady) {
      return;
    }
    const clearedPaths = this.engine.clearPathViolations(null);
    if (this.engine.isContinuous('paths')) {
      this.checkTreeWith(this.app.vault.getRoot(), new Map());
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
}

function getParentPath(path: string): string {
  const slashIndex = path.lastIndexOf('/');
  return slashIndex === -1 ? '/' : path.slice(0, slashIndex);
}

function isExcluded(scope: PathCompatibilityScope, file: TAbstractFile): boolean {
  return scope.isPathExcluded?.(file.path, isFolder(file)) ?? false;
}
