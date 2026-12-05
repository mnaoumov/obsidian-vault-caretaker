/**
 * @file
 *
 * `Fix incompatible paths`: one bulk command that renames every file and folder whose name the enabled platforms
 * cannot store, after a review of every planned rename. Ported from `Consistent Attachments and Links` (MIT).
 *
 * Renames go through `renameSafe`, which renames via `app.fileManager.renameFile`, so Obsidian rewrites every link to
 * the item and `Advanced Rename and Delete Handler` moves its attachments.
 */

import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type { PathCompatibilityViolation } from '@mnaoumov/obsidian-lib/path-compatibility';
import type { ResourceLockComponent } from '@mnaoumov/obsidian-lib/resource-lock';
import type {
  App,
  TAbstractFile,
  TFile,
  TFolder
} from 'obsidian';

import {
  addAlias,
  processFrontmatter
} from '@mnaoumov/obsidian-lib/file-manager';
import {
  asFile,
  getFileOrNull,
  getOrCreateFile,
  isFolder,
  isMarkdownFile
} from '@mnaoumov/obsidian-lib/file-system';
import {
  FolderNoteLocation,
  resolveFolderNote,
  resolveFolderNoteConfig
} from '@mnaoumov/obsidian-lib/folder-note';
import { loop } from '@mnaoumov/obsidian-lib/loop';
import {
  findPathCompatibilityViolations,
  PathCompatibilityViolationType
} from '@mnaoumov/obsidian-lib/path-compatibility';
import {
  getSafeRenamePath,
  renameSafe
} from '@mnaoumov/obsidian-lib/vault';

import type { PathCompatibilityComponent } from './path-compatibility-component.ts';
import type { PathRepairScope } from './problem-fixes.ts';

import {
  getItemParentPath,
  joinPath,
  repairItemName,
  splitItemName
} from './path-name-repair.ts';
import { UnicodeNormalizationOutcome } from './unicode-name-normalizer.ts';

enum FixOutcome {
  Collision = 'Collision',
  NotNeeded = 'NotNeeded',
  Repaired = 'Repaired',
  Unrepairable = 'Unrepairable'
}

/**
One offending file or folder, as the review shows it.
*/
export interface IncompatiblePathEntry {
  /**
  The path the repair would produce, or `null` when no name survives the repair.
  */
  readonly newPath: null | string;
  /**
  The offending vault-relative path.
  */
  readonly path: string;
  /**
  Everything wrong with it, across every enabled platform.
  */
  readonly violations: readonly PathCompatibilityViolation[];
}

/**
Dependencies of {@link IncompatiblePathFixer}.
*/
export interface IncompatiblePathFixerConstructorParams {
  readonly abortSignal: AbortSignal;
  readonly app: App;
  /**
  Holds the engine's diff until the whole run has finished, so a run is one change.
  */
  readonly beginBatch: () => () => void;
  /**
  Read once per run.
  */
  readonly getPreservation: () => OriginalNamePreservation;
  /**
  Read once per run, and again for each item, which a parent's rename may have changed.
  */
  readonly getScope: () => PathRepairScope;
  /**
  Leaves one item out of the path checks for good and saves the settings.
  */
  readonly keepPath: (path: string) => Promise<void>;
  readonly pathCompatibilityComponent: PathCompatibilityComponent;
  readonly pluginNoticeComponent: PluginNoticeComponent;
  readonly resourceLockComponent: null | ResourceLockComponent;
  readonly reviewRepairs: IncompatiblePathReviewer;
  /**
  Runs the renames as one bulk operation, committed to git when the setting asks for it.
  */
  readonly runBulkOperation: (summary: string, operation: () => Promise<void>) => Promise<void>;
  readonly showNotice: (message: string) => void;
}

/**
Shows the planned renames and answers which of them to apply: the paths of the ticked entries, or `null` when the user
cancelled.
*/
export type IncompatiblePathReviewer = (params: IncompatiblePathReviewParams) => Promise<null | ReadonlySet<string>>;

/**
What the fixer hands the review before it renames anything.
*/
export interface IncompatiblePathReviewParams {
  readonly app: App;
  /**
  Every repairable item, parents first.
  */
  readonly entries: readonly IncompatiblePathEntry[];
  /**
  Leaves one item out of the path checks for good.
  */
  readonly keepPath: (path: string) => Promise<void>;
}

/**
How a renamed item keeps its original name.
*/
export interface OriginalNamePreservation {
  readonly shouldAddOriginalNameAsAlias: boolean;
  readonly shouldCreateNoteToPreserveOriginalName: boolean;
  readonly sidecarNoteNamePattern: string;
}

/**
One offending item, with the object it was found as: renaming a parent changes every path under it, while Obsidian
keeps each `TAbstractFile` and updates its `path` in place.
*/
interface FoundEntry {
  readonly entry: IncompatiblePathEntry;
  readonly file: TAbstractFile;
}

const UNICODE_NORMALIZATION_OUTCOMES: Readonly<Record<UnicodeNormalizationOutcome, FixOutcome>> = {
  [UnicodeNormalizationOutcome.Collision]: FixOutcome.Collision,
  [UnicodeNormalizationOutcome.Normalized]: FixOutcome.Repaired,
  [UnicodeNormalizationOutcome.NotNeeded]: FixOutcome.NotNeeded
};

/**
Renames every incompatible file and folder the user leaves ticked in the review.
*/
export class IncompatiblePathFixer {
  private readonly params: IncompatiblePathFixerConstructorParams;

  public constructor(params: IncompatiblePathFixerConstructorParams) {
    this.params = params;
  }

  /**
  Every offending item in the vault, parents first, with the path the repair would give it. Changes nothing.
  */
  public findEntries(): IncompatiblePathEntry[] {
    return this.findFoundEntries(this.params.getScope()).map(({ entry }) => entry);
  }

  /**
  Shows the planned renames, then repairs the items the user left ticked. Nothing is renamed before the review answers,
  and every repairable item starts ticked.
  */
  public async fix(): Promise<void> {
    const scope = this.params.getScope();
    if (scope.platforms.length === 0 && !scope.shouldNormalizeUnicodeNames) {
      this.params.showNotice('No path rule is on: turn on a platform or the Unicode name form check in the settings.');
      return;
    }
    const allFoundEntries = this.findFoundEntries(scope);
    // Which of the colliding names to keep is the user's call, so a collision is only reported.
    const collisionOnlyPaths = allFoundEntries.filter(({ entry }) => isCollisionOnly(entry)).map(({ entry }) => entry.path);
    const foundEntries = allFoundEntries.filter(({ entry }) => !isCollisionOnly(entry));
    if (collisionOnlyPaths.length > 0) {
      this.params.showNotice(`${String(collisionOnlyPaths.length)} name collision(s) left for you to resolve: ${collisionOnlyPaths.join(', ')}`);
    }
    if (foundEntries.length === 0) {
      this.params.showNotice('No incompatible path to repair.');
      return;
    }
    const tickedPaths = await this.params.reviewRepairs({ app: this.params.app, entries: foundEntries.map(({ entry }) => entry), keepPath: this.params.keepPath });
    if (tickedPaths === null) {
      return;
    }
    // Picked by object, before any rename: see `FoundEntry`.
    const tickedFiles = foundEntries.filter(({ entry }) => tickedPaths.has(entry.path)).map(({ file }) => file);
    if (tickedFiles.length === 0) {
      this.params.showNotice('No incompatible path to repair.');
      return;
    }
    await this.fixFiles(tickedFiles);
  }

  private findFoundEntries(scope: PathRepairScope): FoundEntry[] {
    const component = this.params.pathCompatibilityComponent;
    // Ascending path order puts a parent folder before everything inside it.
    const files = this.params.app.vault.getAllLoadedFiles().filter((file) => !(isFolder(file) && file.isRoot())).sort((a, b) => a.path.localeCompare(b.path));
    const collisionsByFolder = new Map<null | TFolder, ReadonlyMap<string, readonly PathCompatibilityViolation[]>>();
    const foundEntries: FoundEntry[] = [];
    for (const file of files) {
      let collisions = collisionsByFolder.get(file.parent);
      if (!collisions) {
        collisions = component.findCollisionViolations(file.parent);
        collisionsByFolder.set(file.parent, collisions);
      }
      const violations = [...component.findViolations(file), ...(collisions.get(file.path) ?? [])];
      if (violations.length === 0) {
        continue;
      }
      const newName = violations.every((violation) => isNameCollision(violation)) ? null : repairItemName(file, scope);
      foundEntries.push({ entry: { newPath: newName === null ? null : joinPath(getItemParentPath(file), newName), path: file.path, violations }, file });
    }
    return foundEntries;
  }

  private async fixFile(file: TAbstractFile, scope: PathRepairScope, preservation: OriginalNamePreservation): Promise<FixOutcome> {
    // Re-judged, not trusted from the review: repairing a parent can shorten a ticked child's path under its limit.
    const violations = this.params.pathCompatibilityComponent.findViolations(file);
    if (violations.length === 0) {
      return FixOutcome.NotNeeded;
    }
    /*
    A name that breaks a platform rule too goes through the vault rename, which writes the NFC name anyway. Only a name
    whose one problem is its Unicode form needs the on-disk rename, because its vault path does not change.
    */
    if (violations.every((violation) => violation.type === PathCompatibilityViolationType.UnicodeNotNormalized)) {
      return UNICODE_NORMALIZATION_OUTCOMES[await this.params.pathCompatibilityComponent.normalizeUnicodeName(file)];
    }
    const newName = repairItemName(file, scope);
    return newName === null ? FixOutcome.Unrepairable : await this.renameToName(file, scope, preservation, newName);
  }

  private async fixFiles(files: TAbstractFile[]): Promise<void> {
    const scope = this.params.getScope();
    const preservation = this.params.getPreservation();
    let repairedCount = 0;
    const collidingPaths: string[] = [];
    const unrepairablePaths: string[] = [];
    const endBatch = this.params.beginBatch();
    try {
      await this.params.runBulkOperation(`Fix ${String(files.length)} incompatible path(s) ticked in the review`, async () => {
        await loop({
          abortSignal: this.params.abortSignal,
          buildNoticeMessage: ({ item, iterationString }) => `Fixing incompatible path ${iterationString}: ${item.path}`,
          // Still parents first, so a folder is repaired before what is inside it.
          items: files,
          pluginNoticeComponent: null,
          processItem: async (file) => {
            const outcome = await this.fixFile(file, scope, preservation);
            switch (outcome) {
              case FixOutcome.Collision: {
                collidingPaths.push(file.path);

                break;
              }
              case FixOutcome.Repaired: {
                repairedCount++;

                break;
              }
              case FixOutcome.Unrepairable: {
                unrepairablePaths.push(file.path);

                break;
              }
                // No default
            }
          },
          progressBarTitle: 'Vault Caretaker: Fixing incompatible paths',
          shouldContinueOnError: true,
          shouldShowProgressBar: true
        });
      });
    } finally {
      endBatch();
    }
    this.params.showNotice(repairedCount === 0 ? 'No incompatible path to repair.' : `Repaired ${String(repairedCount)} incompatible path(s).`);
    if (unrepairablePaths.length > 0) {
      this.params.showNotice(`${String(unrepairablePaths.length)} path(s) could not be repaired, because no name survives the rules: ${unrepairablePaths.join(', ')}`);
    }
    if (collidingPaths.length > 0) {
      this.params.showNotice(
        `${String(collidingPaths.length)} name(s) were not stored in Unicode NFC, because their folder on disk already holds that spelling as a separate entry: ${collidingPaths.join(', ')}`
      );
    }
  }

  /**
  Renames an attachment's sidecar note so it keeps matching the pattern that names it.

  @param sidecar - The sidecar resolved before the rename, or `null` when there was none.
  */
  private async followWithSidecar(file: TAbstractFile, sidecar: null | TFile, preservation: OriginalNamePreservation): Promise<void> {
    if (sidecar === null || isFolder(file)) {
      return;
    }
    const newSidecarPath = joinPath(getItemParentPath(file), renderSidecarName(asFile(file), preservation.sidecarNoteNamePattern));
    if (newSidecarPath !== sidecar.path) {
      await renameSafe({ app: this.params.app, newPath: newSidecarPath, oldPathOrAbstractFile: sidecar });
    }
  }

  /**
  Writes the original name into the note that describes the item: the note itself, the folder note of a folder, the
  sidecar note of anything else. `title` is written only when the note has none.
  */
  private async preserveOriginalName(file: TAbstractFile, originalName: string, preservation: OriginalNamePreservation): Promise<void> {
    const note = await this.resolvePreservationNote(file, preservation);
    if (note === null) {
      return;
    }
    const { app, resourceLockComponent } = this.params;
    if (preservation.shouldAddOriginalNameAsAlias) {
      await addAlias({ alias: originalName, app, pathOrFile: note, resourceLockComponent });
    }
    await processFrontmatter({
      app,
      frontmatterFunction: (frontmatter) => {
        const title: unknown = frontmatter['title'];
        // `title:` with no value reads as `null`; it is as empty as a missing key.
        if ((title ?? '') === '') {
          frontmatter['title'] = originalName;
        }
      },
      pathOrFile: note,
      pluginNoticeComponent: this.params.pluginNoticeComponent,
      resourceLockComponent
    });
  }

  private async renameToName(file: TAbstractFile, scope: PathRepairScope, preservation: OriginalNamePreservation, newName: string): Promise<FixOutcome> {
    const { app } = this.params;
    const newPath = joinPath(getItemParentPath(file), newName);
    /*
    `renameSafe` resolves a collision by appending ` 1`, which can push the name back over the very limit it was just
    brought under. So the resolved path is checked again, and the name shrunk and retried until it fits.
    */
    const safePath = getSafeRenamePath({ app, newPath, oldPathOrAbstractFile: file });
    if (safePath !== newPath && findPathCompatibilityViolations({ isFolder: isFolder(file), maxVaultRootPathLength: scope.maxVaultRootPathLength, path: safePath, platforms: scope.platforms }).length > 0) {
      return await this.retryWithShorterName(file, scope, preservation, newName);
    }
    const oldName = file.name;
    const sidecar = this.resolveSidecarNote(file, preservation);
    await renameSafe({ app, newPath, oldPathOrAbstractFile: file });
    await this.followWithSidecar(file, sidecar, preservation);
    await this.preserveOriginalName(file, oldName, preservation);
    return FixOutcome.Repaired;
  }

  private async resolveFolderNoteToCreate(folder: TFolder): Promise<null | TFile> {
    const config = resolveFolderNoteConfig({ app: this.params.app });
    if (config.location === FolderNoteLocation.None) {
      return null;
    }
    const name = config.resolveName(folder);
    const extension = config.extensions[0];
    if (name.trim() === '' || extension === undefined) {
      return null;
    }
    const folderPath = config.location === FolderNoteLocation.InsideFolder ? folder.path : getItemParentPath(folder);
    return await getOrCreateFile(this.params.app, joinPath(folderPath, `${name}.${extension}`));
  }

  /**
  The note whose frontmatter carries the original name, created only when the user has opted in.
  */
  private async resolvePreservationNote(file: TAbstractFile, preservation: OriginalNamePreservation): Promise<null | TFile> {
    const { app } = this.params;
    const shouldCreate = preservation.shouldCreateNoteToPreserveOriginalName;
    if (isFolder(file)) {
      return resolveFolderNote({ app, folder: file }) ?? (shouldCreate ? await this.resolveFolderNoteToCreate(file) : null);
    }
    if (isMarkdownFile(file)) {
      return asFile(file);
    }
    const sidecarPath = joinPath(getItemParentPath(file), renderSidecarName(asFile(file), preservation.sidecarNoteNamePattern));
    return getFileOrNull({ app, pathOrFile: sidecarPath }) ?? (shouldCreate ? await getOrCreateFile(app, sidecarPath) : null);
  }

  private resolveSidecarNote(file: TAbstractFile, preservation: OriginalNamePreservation): null | TFile {
    return isFolder(file) || isMarkdownFile(file) ? null : getFileOrNull({ app: this.params.app, pathOrFile: joinPath(getItemParentPath(file), renderSidecarName(asFile(file), preservation.sidecarNoteNamePattern)) });
  }

  /**
  Retries a repair against a name one code point shorter, the only lever left once a collision suffix has pushed the
  repaired name back over a limit. Terminates because the basename shrinks every time.
  */
  private async retryWithShorterName(file: TAbstractFile, scope: PathRepairScope, preservation: OriginalNamePreservation, newName: string): Promise<FixOutcome> {
    const { basename } = splitItemName(file, newName);
    // eslint-disable-next-line @typescript-eslint/no-misused-spread -- Code points are the unit wanted: cutting by UTF-16 unit would split a surrogate pair.
    const codePoints = [...basename];
    codePoints.pop();
    const shorterName = codePoints.length === 0 ? null : repairItemName(file, scope, codePoints.join(''));
    return shorterName === null ? FixOutcome.Unrepairable : await this.renameToName(file, scope, preservation, shorterName);
  }
}

/**
Whether an entry's only problem is a name collision, which the repair leaves to the user.
*/
export function isCollisionOnly(entry: IncompatiblePathEntry): boolean {
  return entry.violations.length > 0 && entry.violations.every((violation) => isNameCollision(violation));
}

function isNameCollision(violation: PathCompatibilityViolation): boolean {
  return violation.type === PathCompatibilityViolationType.NameCollision;
}

/*
Replacer functions, not strings: a file named `a$&b` would otherwise have its `$&` expanded as a backreference.
*/
function renderSidecarName(file: TFile, pattern: string): string {
  return pattern
    .replaceAll('{{fileName}}', () => file.name)
    .replaceAll('{{basename}}', () => file.basename)
    .replaceAll('{{extension}}', () => file.extension);
}
