import type {
  App,
  Reference,
  TFile
} from 'obsidian';

import { getCaseInsensitiveFileIndex } from '@mnaoumov/obsidian-lib/case-insensitive-file-index';
import { CaseInsensitiveFileIndexComponent } from '@mnaoumov/obsidian-lib/components/case-insensitive-file-index-component';
import { ComponentEx } from '@mnaoumov/obsidian-lib/components/component-ex';
import { isNote } from '@mnaoumov/obsidian-lib/file-system';
import { ensureMetadataCacheReady } from '@mnaoumov/obsidian-lib/metadata-cache';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { noop } from '@mnaoumov/typescript-lib/function';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type {
  LinkEngine,
  MisplacedAttachmentEntry
} from './link-engine.ts';
import type { LinkRow } from './link-model.ts';

import {
  buildBacklinkIndex,
  findLinkingNotePaths
} from './backlink-index.ts';
import {
  ExternalAttachmentLinkMode,
  getAttachmentPlacement,
  MisplacedAttachmentIndex
} from './misplaced-attachment.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';

/**
The note-shaped files that travel as attachments, as `Consistent Attachments and Links` treats them by default.
*/
const DEFAULT_TREAT_AS_ATTACHMENT_EXTENSIONS: readonly string[] = ['.excalidraw.md'];

/**
The shortest time between two publishes of re-judged notes. A publish rebuilds the index from every verdict held (about
28 ms on a 37,750-note vault), and a batch of outside renames re-judges about a thousand notes back to back, which held
one task of 31-89 s when each judgement published by itself.
*/
export const MISPLACED_ATTACHMENT_PUBLISH_THROTTLE_IN_MILLISECONDS = 250;

/**
Lifecycle dependencies for misplaced-attachment checks.
*/
export interface MisplacedAttachmentComponentConstructorParams {
  readonly app: App;
  readonly engine: LinkEngine;
  /**
  Read at every publish; {@link MisplacedAttachmentComponent.refresh} applies a change to the whole vault.
  */
  readonly getMode: () => ExternalAttachmentLinkMode;
  /**
  The full-name endings, such as `.excalidraw.md`, of notes judged as attachments; `.excalidraw.md` when absent.
  */
  readonly getTreatAsAttachmentExtensions?: () => readonly string[];
  /**
  Whether an attachment sits where any note may keep attachments, so no reference to it is misplaced. None when absent.
  */
  readonly isSharedAttachmentPath?: (path: string) => boolean;
  /**
  Starts the startup scan after Obsidian's indexing and the scans queued before it, such as the link snapshot whose rows
  it judges, and walks it in batches; one of its own when absent.
  */
  readonly scheduler?: StartupScanScheduler;
  /**
  Read at every judgement: whether an attachment in a subfolder of the proper folder is in place too. Never when absent.
  */
  readonly shouldAcceptSubfolders?: () => boolean;
}

/**
One resolved reference to an attachment, and the verdict on the folder it sits in.
*/
interface Verdict {
  readonly attachmentPath: string;
  /**
  Another note that keeps the attachment in its own attachment folder, looked up only where the other notes are not
  judged.
  */
  readonly homeNotePath: null | string;
  readonly isInProperFolder: boolean;
  readonly properAttachmentFolderPath: string;
  readonly row: LinkRow;
}

/**
Feeds the engine misplaced-attachment problems.

In continuous mode a note is judged again whenever the engine recomputes its rows, which covers an edit of the note, its rename, and a
rename or delete of a file it links. Whether a reference is reported can depend on the OTHER notes that use the same
attachment, so every publish rebuilds the index from all the verdicts held, which needs no further question to the
attachment-path seam. Re-judged notes are therefore published together, at most once per
{@link MISPLACED_ATTACHMENT_PUBLISH_THROTTLE_IN_MILLISECONDS}.

On demand, only the checked notes are judged, so the notes that could own an attachment are found through its backlinks
instead, from one pass over Obsidian's resolved links per check (or per attachment outside a check), never through a
core `getBacklinksForFile`.
*/
export class MisplacedAttachmentComponent extends ComponentEx {
  private active = false;
  private readonly app: App;
  private readonly changedDuringCheck = new Set<string>();
  /**
  The notes linking each file, built at the first lookup of an open check and kept until a note's links resolve again or
  the check ends.
  */
  private checkBacklinkIndex: null | ReadonlyMap<string, readonly string[]> = null;
  private readonly engine: LinkEngine;
  private readonly generations = new Map<string, number>();
  private readonly getMode: () => ExternalAttachmentLinkMode;
  private readonly getTreatAsAttachmentExtensions: () => readonly string[];
  private isChecking = false;
  private isReady = false;
  private readonly isSharedAttachmentPath: (path: string) => boolean;
  private readonly judgedRows = new Map<string, readonly LinkRow[]>();
  private lastPublishAt = -Infinity;
  private readonly pendingAttachmentPaths = new Set<string>();
  private readonly pendingNotePaths = new Set<string>();
  private pendingPublishTimeoutId: null | number = null;
  private releaseFileIndex: () => void = noop;
  private scanGeneration = 0;
  private readonly scheduler: StartupScanScheduler;
  private readonly shouldAcceptSubfolders: () => boolean;
  private readonly verdicts = new Map<string, readonly Verdict[]>();

  public constructor(params: MisplacedAttachmentComponentConstructorParams) {
    super();
    this.app = params.app;
    this.engine = params.engine;
    this.getMode = params.getMode;
    this.getTreatAsAttachmentExtensions = params.getTreatAsAttachmentExtensions ?? ((): readonly string[] => DEFAULT_TREAT_AS_ATTACHMENT_EXTENSIONS);
    this.isSharedAttachmentPath = params.isSharedAttachmentPath ?? ((): boolean => false);
    this.scheduler = params.scheduler ?? new StartupScanScheduler({ app: params.app });
    this.shouldAcceptSubfolders = params.shouldAcceptSubfolders ?? ((): boolean => false);
  }

  /**
  Opens a check: until {@link MisplacedAttachmentComponent.endCheck}, notes are judged only as the check reaches them.
  */
  public beginCheck(): void {
    this.isChecking = true;
    this.checkBacklinkIndex = null;
    this.releaseFileIndex = this.installFileIndex();
  }

  /**
  Judges one note of an open check.
  */
  public async check(notePath: string): Promise<void> {
    if (this.getMode() === ExternalAttachmentLinkMode.Ignore) {
      return;
    }
    const verdicts = await this.judge(notePath);
    if (verdicts !== null && this.active) {
      this.setVerdicts(notePath, verdicts);
    }
  }

  /**
  Closes a check: publishes its notes at once, then judges those that changed behind it.
  */
  public endCheck(notePaths: readonly string[]): void {
    this.releaseFileIndex();
    this.releaseFileIndex = noop;
    this.publish(notePaths, []);
    this.isChecking = false;
    this.checkBacklinkIndex = null;
    const changedPaths = [...this.changedDuringCheck];
    this.changedDuringCheck.clear();
    for (const path of changedPaths) {
      if (this.isFollowed(path) && this.judgedRows.get(path) !== this.engine.getRows(path)) {
        invokeAsyncSafely(() => this.judgeAndPublish(path));
      }
    }
  }

  public override onload(): void {
    this.active = true;
    const ref = this.engine.onChanged((change) => {
      if (!this.isReady || this.getMode() === ExternalAttachmentLinkMode.Ignore) {
        return;
      }
      for (const path of change.sourcePaths) {
        if (this.isChecking) {
          this.changedDuringCheck.add(path);
          continue;
        }
        if (!this.isFollowed(path)) {
          continue;
        }
        // A publish of this component's own, or of the syntax and HTML checks, leaves the rows as they were.
        if (this.app.vault.getFileByPath(path) && this.judgedRows.get(path) === this.engine.getRows(path)) {
          continue;
        }
        invokeAsyncSafely(() => this.judgeAndPublish(path));
      }
    });
    this.register(() => {
      this.active = false;
      this.engine.offref(ref);
      this.cancelPendingPublish();
    });
    this.registerEvent(this.app.metadataCache.on('resolve', () => {
      this.checkBacklinkIndex = null;
    }));
    this.app.workspace.onLayoutReady(() => {
      // Queued behind the link snapshot, so the notes are judged once, from its rows, rather than once per batch of it.
      invokeAsyncSafely(() => this.scheduler.enqueue(() => this.startWhenMetadataCacheReady()));
    });
  }

  /**
  Judges every note again, after the mode changed; on demand, only the notes that were judged before.
  */
  public refresh(): void {
    if (!this.isReady) {
      return;
    }
    this.scanGeneration++;
    const judgedPaths = [...this.verdicts.keys()];
    this.verdicts.clear();
    this.judgedRows.clear();
    this.engine.clearMisplacedAttachments();
    if (this.getMode() === ExternalAttachmentLinkMode.Ignore) {
      return;
    }
    const notePaths = this.engine.isContinuous('misplaced-attachments') ? this.app.vault.getMarkdownFiles().map((note) => note.path) : judgedPaths;
    const generation = this.scanGeneration;
    invokeAsyncSafely(() => this.scan(notePaths, generation));
  }

  /**
  Forgets every verdict and stops following the engine, when it starts over, until {@link restart} judges the vault again.

  Following it meanwhile would judge every note of the engine's reset and of each batch of its new snapshot, one by one,
  and then every note again in the scan: on a 37,750-note vault that restart took ten times a start.
  */
  public reset(): void {
    this.isReady = false;
    this.scanGeneration++;
    this.cancelPendingPublish();
    this.pendingNotePaths.clear();
    this.pendingAttachmentPaths.clear();
    this.verdicts.clear();
    this.judgedRows.clear();
  }

  /**
  Judges the vault again after {@link reset}, queued behind the scans already queued, the link snapshot first, as at start.
  */
  public restart(): void {
    if (!this.active) {
      return;
    }
    invokeAsyncSafely(() => this.scheduler.enqueue(() => this.startWhenMetadataCacheReady()));
  }

  private cancelPendingPublish(): void {
    if (this.pendingPublishTimeoutId === null) {
      return;
    }
    window.clearTimeout(this.pendingPublishTimeoutId);
    this.pendingPublishTimeoutId = null;
  }

  /**
  Finds a note other than the given one that keeps the attachment in its own attachment folder.

  Asked only under {@link ExternalAttachmentLinkMode.ReportUnowned} on demand; continuous mode holds every note's verdict.
  */
  private async findHomeNotePath(attachmentFile: TFile, notePath: string): Promise<null | string> {
    if (this.engine.isContinuous('misplaced-attachments') || this.getMode() !== ExternalAttachmentLinkMode.ReportUnowned) {
      return null;
    }
    for (const otherPath of this.getLinkingNotePaths(attachmentFile.path)) {
      if (otherPath === notePath) {
        continue;
      }
      const placement = await getAttachmentPlacement({ app: this.app, attachmentFile, notePath: otherPath, shouldAcceptSubfolders: this.shouldAcceptSubfolders() });
      if (placement.isInProperFolder) {
        return otherPath;
      }
    }
    return null;
  }

  /**
  Installs the library's case-insensitive file index for a pass over many notes, unless something else already did.

  Each reference asks for its note's attachment folder, and on a case-insensitive adapter a folder that does not exist
  is a case-insensitive lookup Obsidian answers by scanning the whole vault. The index answers it at once.

  @returns What removes the index again; nothing when it was not installed here.
  */
  /**
  Finds the notes linking a file. Inside a check, from the check's own index, built at the first lookup (about 40 ms on a
  synthetic vault of the benchmark's shape); outside one, from one pass for that file alone (about 17 ms), since a
  judgement outside a check is one note's.
  */
  private getLinkingNotePaths(attachmentPath: string): readonly string[] {
    if (this.isChecking) {
      this.checkBacklinkIndex ??= buildBacklinkIndex(this.app.metadataCache.resolvedLinks);
      return this.checkBacklinkIndex.get(attachmentPath) ?? [];
    }
    return findLinkingNotePaths(this.app.metadataCache.resolvedLinks, attachmentPath);
  }

  private installFileIndex(): () => void {
    if (getCaseInsensitiveFileIndex(this.app)) {
      return noop;
    }
    const component = this.addChild(new CaseInsensitiveFileIndexComponent(this.app));
    return (): void => {
      this.removeChild(component);
    };
  }

  private isAttachment(file: TFile): boolean {
    const path = file.path.toLowerCase();
    return !isNote(file) || this.getTreatAsAttachmentExtensions().some((extension) => path.endsWith(extension.toLowerCase()));
  }

  /**
  Whether a note is judged by itself when it changes.
  */
  private isFollowed(notePath: string): boolean {
    return this.engine.isWatched(notePath, 'misplaced-attachments') || !this.app.vault.getFileByPath(notePath);
  }

  private async judge(notePath: string): Promise<null | readonly Verdict[]> {
    const generation = (this.generations.get(notePath) ?? 0) + 1;
    this.generations.set(notePath, generation);
    const rows = this.engine.getRows(notePath);
    this.judgedRows.set(notePath, rows);
    const verdicts: Verdict[] = [];
    for (const row of rows) {
      const attachmentFile = row.target?.kind === 'file' ? this.app.vault.getFileByPath(row.target.path) : null;
      // A shared location is any note's folder, so no reference into it is misplaced.
      if (!attachmentFile || !this.isAttachment(attachmentFile) || this.isSharedAttachmentPath(attachmentFile.path)) {
        continue;
      }
      const placement = await getAttachmentPlacement({ app: this.app, attachmentFile, notePath, shouldAcceptSubfolders: this.shouldAcceptSubfolders() });
      const homeNotePath = placement.isInProperFolder ? null : await this.findHomeNotePath(attachmentFile, notePath);
      verdicts.push({ attachmentPath: attachmentFile.path, homeNotePath, ...placement, row });
    }
    // A later judgement of the same note has started; its answer is the current one.
    return this.generations.get(notePath) === generation ? verdicts : null;
  }

  private async judgeAndPublish(notePath: string): Promise<void> {
    const previous = this.verdicts.get(notePath) ?? [];
    const verdicts = this.app.vault.getFileByPath(notePath) ? await this.judge(notePath) : [];
    if (verdicts === null || !this.active) {
      return;
    }
    this.setVerdicts(notePath, verdicts);
    this.queuePublish(notePath, [...previous, ...verdicts].map((verdict) => verdict.attachmentPath));
  }

  /**
  Publishes the given notes, and every other note that uses one of the given attachments, since under
  {@link ExternalAttachmentLinkMode.ReportUnowned} one note's verdict decides whether another's reference is reported.
  */
  private publish(notePaths: readonly string[], attachmentPaths: readonly string[]): void {
    // A direct publish takes the queued notes along, so the timer has nothing left to do.
    this.cancelPendingPublish();
    const allNotePaths = [...notePaths, ...this.pendingNotePaths];
    const allAttachmentPaths = [...attachmentPaths, ...this.pendingAttachmentPaths];
    this.pendingNotePaths.clear();
    this.pendingAttachmentPaths.clear();
    this.lastPublishAt = Date.now();
    const index = new MisplacedAttachmentIndex(this.getMode());
    const rowsByReference = new Map<Reference, LinkRow>();
    for (const [notePath, verdicts] of this.verdicts) {
      for (const verdict of verdicts) {
        if (verdict.isInProperFolder) {
          index.markHomed(verdict.attachmentPath, notePath);
          continue;
        }
        if (verdict.homeNotePath !== null) {
          index.markHomed(verdict.attachmentPath, verdict.homeNotePath);
        }
        // The index keeps a reference only to hand it back; the row is what the engine reports.
        const reference: Reference = { link: verdict.row.link, original: verdict.row.link };
        rowsByReference.set(reference, verdict.row);
        index.add(notePath, { attachmentPath: verdict.attachmentPath, properAttachmentFolderPath: verdict.properAttachmentFolderPath, reference });
      }
    }
    const affected = new Set(allNotePaths);
    for (const attachmentPath of new Set(allAttachmentPaths)) {
      for (const notePath of index.getOtherUserNotePaths(attachmentPath, '')) {
        if (this.isFollowed(notePath)) {
          affected.add(notePath);
        }
      }
    }
    const reported = index.getReported();
    for (const notePath of affected) {
      const entries = (reported.get(notePath) ?? []).map((entry): MisplacedAttachmentEntry => ({
        misplacedAttachment: { attachmentPath: entry.attachmentPath, properAttachmentFolderPath: entry.properAttachmentFolderPath },
        row: ensureNonNullable(rowsByReference.get(entry.reference))
      }));
      this.engine.setMisplacedAttachments(notePath, entries);
    }
  }

  /**
  Queues a re-judged note for the next publish: at the end of the current task after a quiet window, otherwise
  {@link MISPLACED_ATTACHMENT_PUBLISH_THROTTLE_IN_MILLISECONDS} after the last one, so judgments that resolve back to
  back share one rebuild of the index.
  */
  private queuePublish(notePath: string, attachmentPaths: readonly string[]): void {
    this.pendingNotePaths.add(notePath);
    for (const attachmentPath of attachmentPaths) {
      this.pendingAttachmentPaths.add(attachmentPath);
    }
    if (this.pendingPublishTimeoutId !== null) {
      return;
    }
    const wait = Math.max(0, this.lastPublishAt + MISPLACED_ATTACHMENT_PUBLISH_THROTTLE_IN_MILLISECONDS - Date.now());
    this.pendingPublishTimeoutId = window.setTimeout(() => {
      // Unloading clears the timer, so it fires only while the component is loaded.
      this.pendingPublishTimeoutId = null;
      this.publish([], []);
    }, wait);
  }

  /**
  Judges notes one at a time and publishes once, so a large vault asks the attachment-path seam once per reference.
  */
  private async scan(paths: readonly string[], generation: number): Promise<void> {
    const isContinuous = this.engine.isContinuous('misplaced-attachments');
    // A mode change starts a scan of its own.
    const isCancelled = (): boolean =>
      !this.active
      || this.scanGeneration !== generation
      || this.getMode() === ExternalAttachmentLinkMode.Ignore
      || this.engine.isContinuous('misplaced-attachments') !== isContinuous;
    const notePaths: string[] = [];
    // Installed at the first batch rather than while the scan waits its turn, and kept across batches, since it indexes the whole vault.
    let releaseFileIndex: () => void = noop;
    let isFileIndexInstalled = false;
    let isFinished: boolean;
    try {
      isFinished = await this.scheduler.schedule({
        isCancelled,
        items: () => paths,
        processBatch: async (batch, yieldIfDue) => {
          if (!isFileIndexInstalled) {
            isFileIndexInstalled = true;
            releaseFileIndex = this.installFileIndex();
          }
          for (const path of batch) {
            const verdicts = await this.judge(path);
            if (isCancelled()) {
              return;
            }
            if (verdicts !== null) {
              this.setVerdicts(path, verdicts);
              notePaths.push(path);
            }
            await yieldIfDue();
          }
        }
      });
    } finally {
      releaseFileIndex();
    }
    if (isFinished) {
      this.publish(notePaths, []);
    }
  }

  private setVerdicts(notePath: string, verdicts: readonly Verdict[]): void {
    if (verdicts.length === 0) {
      this.verdicts.delete(notePath);
    } else {
      this.verdicts.set(notePath, verdicts);
    }
  }

  /**
  Starts judging once the metadata cache is ready, since every verdict reads it.
  */
  private async startWhenMetadataCacheReady(): Promise<void> {
    await ensureMetadataCacheReady(this.app);
    if (!this.active) {
      return;
    }
    this.isReady = true;
    this.refresh();
  }
}
