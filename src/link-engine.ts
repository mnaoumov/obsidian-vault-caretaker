import type { PathCompatibilityViolation } from '@mnaoumov/obsidian-lib/path-compatibility';
import type { AsyncEventRef } from '@mnaoumov/typescript-lib/async-events';
import type {
  App,
  CachedMetadata,
  Pos
} from 'obsidian';

import {
  NameCollisionKind,
  PATH_COMPATIBILITY_PLATFORM_LABELS,
  PathCompatibilityViolationType
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { AsyncEventsBase } from '@mnaoumov/typescript-lib/async-events';
import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import {
  assertNever,
  ensureNonNullable
} from '@mnaoumov/typescript-lib/type-guards';
import {
  parseLinktext,
  resolveSubpath
} from 'obsidian';

import type { CheckGroup } from './check-run-mode.ts';
import type { FrontmatterSchemaViolation } from './frontmatter-schema.ts';
import type { HtmlFinding } from './html-resources.ts';
import type {
  ExternalUrlFinding,
  LinkChange,
  LinkEngineChange,
  LinkEngineEventMap,
  LinkProblem,
  LinkRow,
  LinkTarget,
  MisplacedAttachment
} from './link-model.ts';
import type { NameSpellingFinding } from './name-spelling.ts';
import type { StartupScanScheduler } from './startup-scan-scheduler.ts';
import type { SyntaxIssue } from './syntax-checks.ts';

import {
  AdaptiveBatchSize,
  BATCH_TIME_SLICE_IN_MILLISECONDS
} from './adaptive-batch-size.ts';
import { isFollowedBy } from './check-run-mode.ts';
import { SCHEMA_FAILURE_KEYWORD } from './frontmatter-schema.ts';
import { LinkpathResolver } from './linkpath-resolver.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  getProblemSeverity,
  ProblemSeverity
} from './problem-severity.ts';
import { URL_STATUS_LABELS } from './url-checker.ts';

/**
The largest slice of notes {@link LinkEngine.updateManyInSlices} judges in one task; the slices shrink to the time budget.
*/
const SLICED_RECOMPUTE_MAX_SIZE = 200;

/**
The notes a set of changes can touch, and the cause to give what broke.
*/
interface PreparedChanges {
  readonly cause: LinkChange;
  readonly paths: readonly string[];
}

/**
Longest tag source quoted in a problem message; a long tag is cut, never rewritten.
*/
const MAX_HTML_MESSAGE_LENGTH = 80;

/**
One external address in a note, and what checking it found.
*/
export interface ExternalUrlEntry {
  readonly finding: ExternalUrlFinding;
  readonly position: Pos;
}

/**
Collaborators for a metadata-backed link engine.
*/
export interface LinkEngineConstructorParams {
  readonly app: App;
  /**
  The level a problem is reported at, read whenever problems are listed; an `Off` problem is kept but never listed.

  @default Each check's default level.
  */
  readonly getSeverity?: (problem: LinkProblem) => ProblemSeverity;
  /**
  Whether every change is followed for a group of checks; `false` follows only the paths that already list a problem of
  that group. Read at every change.

  @default `() => true`
  */
  readonly isContinuous?: (group: CheckGroup) => boolean;
  readonly notify: (problems: readonly LinkProblem[]) => void;
  /**
  The clock that times a synchronous comparison against {@link BATCH_TIME_SLICE_IN_MILLISECONDS}.

  @default `performance.now`
  */
  readonly now?: () => number;
}

/**
One misplaced reference: the engine row that reaches the attachment, and where the attachment belongs.
*/
export interface MisplacedAttachmentEntry {
  readonly misplacedAttachment: MisplacedAttachment;
  readonly row: LinkRow;
}

interface LinkReference {
  readonly key: null | string;
  readonly kind: LinkRow['kind'];
  readonly link: string;
  readonly position: null | Pos;
}

/**
A live snapshot shared by the problems view, repairs and editor diagnostics.

When checks run on demand, nothing is scanned and only the paths that already list a problem are followed, so a fixed
problem disappears and nothing else costs anything. {@link LinkEngine.checkLinks} then fills the snapshot.
*/
export class LinkEngine extends AsyncEventsBase<LinkEngineEventMap> {
  /**
  Whether the engine follows changes: from the first batch of its snapshot, or at once when links run on demand. A change
  before that is not compared, since the snapshot reads every note as it is.
  */
  public get isInitialized(): boolean {
    return this.initialized;
  }

  /**
  How many comparisons that outgrew one task are still judging their notes in slices.
  */
  public get slicedComparisonCount(): number {
    return this._slicedComparisonCount;
  }

  private _slicedComparisonCount = 0;
  private readonly app: App;
  private batchDepth = 0;
  private readonly communityPluginProblems = new Map<string, readonly LinkProblem[]>();
  private readonly externalUrlProblems = new Map<string, readonly LinkProblem[]>();
  private readonly getSeverityCallback: (problem: LinkProblem) => ProblemSeverity;
  private readonly htmlProblems = new Map<string, readonly LinkProblem[]>();
  private initialized = false;
  /**
  Bumped by {@link LinkEngine.reset}, so a batched start that is still walking the vault ends.
  */
  private initializeGeneration = 0;
  private readonly isContinuousCallback: (group: CheckGroup) => boolean;
  private isInitializing = false;
  /**
  Resolves each link as Obsidian does, without walking every file that shares its name: that walk was 21.4 s of a 28 s
  whole-vault check on the benchmark vault.
  */
  private readonly linkpathResolver: LinkpathResolver;
  private readonly misplacedProblems = new Map<string, readonly LinkProblem[]>();
  private readonly nameSpellingProblems = new Map<string, readonly LinkProblem[]>();
  private readonly notify: (problems: readonly LinkProblem[]) => void;
  private readonly now: () => number;
  private readonly pathProblems = new Map<string, readonly LinkProblem[]>();
  private readonly pending: LinkChange[] = [];
  private readonly problems = new Map<string, readonly LinkProblem[]>();
  private readonly rows = new Map<string, readonly LinkRow[]>();
  private readonly schemaProblems = new Map<string, readonly LinkProblem[]>();
  private readonly syntaxProblems = new Map<string, readonly LinkProblem[]>();
  private readonly targets = new Map<string, Set<string>>();
  /**
  The notes holding a link that resolves to no file, by the name the link ends in. Only such a link can change when a
  file takes that name without the engine being told about the note: Obsidian re-resolves every note with a link ending
  in a name that a file takes or gives up (`updateRelatedLinks`) and fires `resolve` for each, which judges a note whose
  resolved link moves to the new file. Indexing every link here made a new note named after a name 2,400 notes of the
  benchmark vault link to judge them all at its create, beside the `resolve` events that judge them again.
  */
  private readonly unresolvedNames = new Map<string, Set<string>>();

  public constructor(params: LinkEngineConstructorParams) {
    super();
    this.app = params.app;
    this.linkpathResolver = new LinkpathResolver(params.app);
    this.isContinuousCallback = params.isContinuous ?? ((): boolean => true);
    this.getSeverityCallback = params.getSeverity ?? ((problem): ProblemSeverity => getProblemSeverity(problem, DEFAULT_SEVERITY_SETTINGS));
    this.notify = params.notify;
    this.now = params.now ?? ((): number => performance.now());
  }

  /**
  Opens a batch that another component ends, such as a provider's bulk-operation lifecycle.

  @returns An idempotent end; the outermost end compares every deferred change once.
  */
  public beginBatch(): () => void {
    this.batchDepth++;
    let isEnded = false;
    return (): void => {
      if (isEnded) {
        return;
      }
      isEnded = true;
      this.batchDepth--;
      if (this.batchDepth === 0) {
        this.applyChanges(this.pending.splice(0));
      }
    };
  }

  /**
  Judges the links of the given notes now, whatever the check mode, without claiming that anything just broke.
  */
  public checkLinks(paths: readonly string[]): void {
    this.recompute(paths, null);
  }

  /**
  Drops every external address problem, when the check is turned off.
  */
  public clearExternalUrlProblems(): void {
    this.clearStore(this.externalUrlProblems, () => true);
  }

  /**
  Drops every HTML problem, when their provider goes away; a later scan publishes them again.
  */
  public clearHtmlDiagnostics(): void {
    const sourcePaths = [...this.htmlProblems.keys()];
    if (sourcePaths.length === 0) {
      return;
    }
    this.htmlProblems.clear();
    this.trigger('changed', { newProblems: [], sourcePaths } satisfies LinkEngineChange);
  }

  /**
  Drops every misplaced-attachment problem, when the check is turned off.
  */
  public clearMisplacedAttachments(): void {
    this.clearStore(this.misplacedProblems, () => true);
  }

  /**
  Drops the spelling problems of a name and of every name under it, after a delete or before a rename is checked again.

  @param path - The file or folder path, or `null` for every path.
  @returns The paths that listed a spelling problem.
  */
  public clearNameSpellings(path: null | string): readonly string[] {
    return this.clearStore(this.nameSpellingProblems, (key) => path === null || key === path || key.startsWith(`${path}/`));
  }

  /**
  Drops the path problems of a path and of everything under it, after a delete or before a rename is checked again.

  @param path - The file or folder path, or `null` for every path.
  @returns The paths that listed a path problem.
  */
  public clearPathViolations(path: null | string): readonly string[] {
    return this.clearStore(this.pathProblems, (key) => path === null || key === path || key.startsWith(`${path}/`));
  }

  /**
  Drops every frontmatter schema problem, before the schemas are loaded again.

  @returns The paths that listed one.
  */
  public clearSchemaViolations(): readonly string[] {
    return this.clearStore(this.schemaProblems, () => true);
  }

  /**
  Drops what notes that left the vault still list, such as a note whose delete event was missed or is still queued.

  @returns The paths dropped.
  */
  public dropVanishedSources(): readonly string[] {
    const paths = new Set([this.rows, this.problems, this.syntaxProblems, this.htmlProblems, this.misplacedProblems, this.externalUrlProblems].flatMap((store) => [...store.keys()]));
    const vanished = [...paths].filter((path) => !this.app.vault.getAbstractFileByPath(path));
    if (vanished.length > 0) {
      this.recompute(vanished, null);
    }
    return vanished;
  }

  /**
  All current problems, without another vault scan.
  */
  public getAllProblems(): readonly LinkProblem[] {
    return this.getStoredProblems().filter((problem) => this.isReported(problem));
  }

  /**
  The notes that list an external address problem.
  */
  public getExternalUrlSourcePaths(): readonly string[] {
    return [...this.externalUrlProblems.keys()];
  }

  /**
  Every path that lists a spelling problem, one whose problems are all `Off` included.
  */
  public getNameSpellingPaths(): readonly string[] {
    return [...this.nameSpellingProblems.keys()];
  }

  /**
  Every path a problem is kept for, one whose problems are all `Off` included. A path with problems of several kinds comes
  up once for each.
  */
  public *getProblemPaths(): Generator<string, void> {
    for (const store of [this.problems, ...this.getTextStores()]) {
      for (const [path, problems] of store) {
        if (problems.length > 0) {
          yield path;
        }
      }
    }
  }

  /**
  Current problems for a path: link problems in metadata order, then syntax and HTML problems in source order, then
  misplaced attachments and the path's own name.
  */
  public getProblems(sourcePath: string): readonly LinkProblem[] {
    return [...this.getLinkProblems(sourcePath), ...this.getTextStores().flatMap((store) => store.get(sourcePath) ?? [])].filter((problem) => this.isReported(problem));
  }

  /**
  Current rows for a note, in metadata order.
  */
  public getRows(sourcePath: string): readonly LinkRow[] {
    return this.rows.get(sourcePath) ?? [];
  }

  /**
  The level a problem is reported at under the current settings.
  */
  public getSeverity(problem: LinkProblem): ProblemSeverity {
    return this.getSeverityCallback(problem);
  }

  /**
  Sources retained for a target, including links whose subpath just disappeared.
  */
  public getSourcesForTarget(targetPath: string): readonly string[] {
    return [...(this.targets.get(targetPath) ?? [])];
  }

  /**
  Takes the only vault-wide snapshot; repeated layout callbacks are harmless.
  */
  public initialize(): void {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    if (!this.isContinuous('links')) {
      return;
    }
    const paths = this.app.vault.getMarkdownFiles().map((file) => file.path);
    this.recompute(paths, null);
  }

  /**
  Takes the vault-wide snapshot through the scheduler: after Obsidian's indexing, in batches that give the main thread
  back. Changes before the first batch are not compared, since the walk then reads every note as it is; a
  {@link LinkEngine.reset} ends the walk.

  @returns Whether the snapshot was taken to its end.
  */
  public async initializeInBatches(scheduler: StartupScanScheduler): Promise<boolean> {
    if (this.initialized || this.isInitializing) {
      return false;
    }
    if (!this.isContinuous('links')) {
      this.initialized = true;
      return true;
    }
    this.isInitializing = true;
    const generation = this.initializeGeneration;
    const isCancelled = (): boolean => this.initializeGeneration !== generation || !this.isContinuous('links');
    try {
      return await scheduler.schedule({
        isCancelled,
        items: () => this.app.vault.getMarkdownFiles().map((file) => file.path),
        processBatch: (paths) => {
          this.initialized = true;
          this.recompute(paths, null);
        }
      });
    } finally {
      // A reset during the walk owns the state from then on.
      if (this.initializeGeneration === generation) {
        this.isInitializing = false;
        this.initialized = true;
      }
    }
  }

  /**
  Forgets how files were indexed for link resolution, after a file was created, deleted or renamed.
  */
  public invalidateLinkResolution(): void {
    this.linkpathResolver.invalidate();
  }

  /**
  Whether every change is followed for a group of checks, rather than only the listed paths.
  */
  public isContinuous(group: CheckGroup): boolean {
    return this.isContinuousCallback(group);
  }

  /**
  Whether a change of this path is followed by a group of checks: always while the group runs continuously, otherwise
  only while the path lists a problem of that group.
  */
  public isWatched(path: string, group: CheckGroup): boolean {
    return this.isContinuous(group) || this.getProblems(path).some((problem) => isFollowedBy(problem, group));
  }

  /**
  Subscribes to atomic changes, including repairs and removed source notes.
  */
  public onChanged(callback: (change: LinkEngineChange) => void): AsyncEventRef {
    return this.on('changed', callback);
  }

  /**
  Publishes listed paths again, after the levels changed, so each view and editor shows the problems the new levels
  report. Nothing is judged again.

  @param paths - The paths whose levels changed, such as a note whose severity property changed; every path by default.
  */
  public refreshSeverities(paths?: readonly string[]): void {
    const changedPaths = paths && new Set(paths);
    const sourcePaths = new Set(
      this.getStoredProblems().map((problem) => problem.row.sourcePath).filter((path) => !changedPaths || changedPaths.has(path))
    );
    if (sourcePaths.size === 0) {
      return;
    }
    this.trigger('changed', { newProblems: [], sourcePaths: [...sourcePaths] } satisfies LinkEngineChange);
  }

  /**
  Drops the whole snapshot, so {@link LinkEngine.initialize} starts over under the current check mode.
  */
  public reset(): void {
    const sourcePaths = new Set([...this.rows.keys(), ...this.getStoredProblems().map((problem) => problem.row.sourcePath)]);
    for (const store of [this.problems, this.rows, this.targets, this.unresolvedNames, ...this.getTextStores()]) {
      store.clear();
    }
    this.initialized = false;
    this.isInitializing = false;
    this.initializeGeneration++;
    this.trigger('changed', { newProblems: [], sourcePaths: [...sourcePaths] } satisfies LinkEngineChange);
  }

  /**
  Defers all comparisons until the outermost operation finishes, even on failure.
  */
  public async runInBatch(operation: () => Promise<void>): Promise<void> {
    const end = this.beginBatch();
    try {
      await operation();
    } finally {
      end();
    }
  }

  /**
  Replaces a note's external address problems, one per address written in it, and publishes the change when it differs.
  */
  public setExternalUrlProblems(sourcePath: string, entries: readonly ExternalUrlEntry[]): void {
    const problems = entries.map(({ finding, position }): LinkProblem => ({
      cause: null,
      externalUrl: finding,
      message: describeExternalUrlFinding(finding),
      row: {
        id: `external-url:${String(position.start.offset)}`,
        key: null,
        kind: 'external-url',
        link: finding.url,
        position,
        sourcePath,
        target: null,
        targetPath: null
      },
      status: 'standing'
    }));
    this.replaceNoteProblems(this.externalUrlProblems, sourcePath, problems, (problem) => [problem.row.position?.start.offset, problem.externalUrl]);
  }

  /**
  Replaces a note's HTML problems, as the shared HTML index reported them, and publishes the change when it differs.
  */
  public setHtmlDiagnostics(sourcePath: string, diagnostics: readonly HtmlFinding[]): void {
    const problems = [...diagnostics]
      .sort((left, right) => left.range.position.start.offset - right.range.position.start.offset || left.kind.localeCompare(right.kind))
      .map((diagnostic): LinkProblem => ({
        cause: null,
        html: diagnostic,
        message: describeHtmlDiagnostic(diagnostic),
        row: {
          id: `html:${diagnostic.kind}:${String(diagnostic.range.position.start.offset)}`,
          key: null,
          kind: 'html',
          link: diagnostic.range.html,
          position: diagnostic.range.position,
          sourcePath,
          target: null,
          targetPath: null
        },
        status: 'standing'
      }));
    this.replaceNoteProblems(this.htmlProblems, sourcePath, problems, (problem) => problem.html);
  }

  /**
  Replaces a note's misplaced-attachment problems, one per reference, and publishes the change when it differs.

  @param sourcePath - The referencing note.
  @param entries - Each reference's row and the folder its attachment belongs in.
  */
  public setMisplacedAttachments(sourcePath: string, entries: readonly MisplacedAttachmentEntry[]): void {
    const problems = entries.map(({ misplacedAttachment, row }): LinkProblem => ({
      cause: null,
      message: `${misplacedAttachment.attachmentPath} is outside this note's attachment folder ${misplacedAttachment.properAttachmentFolderPath}`,
      misplacedAttachment,
      row: { ...row, id: `misplaced-attachment:${row.id}`, kind: 'misplaced-attachment' },
      status: 'standing'
    }));
    this.replaceNoteProblems(this.misplacedProblems, sourcePath, problems, (problem) => [problem.row.id, problem.misplacedAttachment]);
  }

  /**
  Replaces the community-plugin problems: one per enabled id with no installed plugin, which Obsidian skips silently.

  @param configPath - The config file that lists the enabled ids, `<configDir>/community-plugins.json`. It is outside
  the vault's file index, so it is not required to exist there.
  @param missingIds - The enabled ids with no installed plugin, in the order to show them.
  */
  public setMissingCommunityPlugins(configPath: string, missingIds: readonly string[]): void {
    const problems = missingIds.map((id): LinkProblem => ({
      cause: null,
      message: `${id} is enabled but not installed, so Obsidian skips it silently. It is often left over after a plugin changed its id, or after its folder was deleted by hand`,
      missingCommunityPluginId: id,
      row: {
        id: `community-plugin:${id}`,
        key: id,
        kind: 'community-plugin',
        link: id,
        position: null,
        sourcePath: configPath,
        target: null,
        targetPath: null
      },
      status: 'standing'
    }));
    // A config folder renamed in settings moves the list to another path; the old one lists nothing any more.
    for (const path of this.communityPluginProblems.keys()) {
      if (path !== configPath) {
        this.replaceProblems(this.communityPluginProblems, path, [], (problem) => problem.missingCommunityPluginId);
      }
    }
    this.replaceProblems(this.communityPluginProblems, configPath, problems, (problem) => problem.missingCommunityPluginId);
  }

  /**
  Replaces the spelling problems of one file or folder name, and publishes the change when it differs.

  @param path - The file or folder path.
  @param findings - The words of the name written wrong.
  */
  public setNameSpellings(path: string, findings: readonly NameSpellingFinding[]): void {
    const problems = findings.map((finding): LinkProblem => ({
      cause: null,
      message: describeNameSpelling(finding),
      nameSpelling: finding,
      row: {
        id: `spelling:${finding.word}`,
        key: null,
        kind: 'spelling',
        link: path,
        position: null,
        sourcePath: path,
        target: null,
        targetPath: null
      },
      status: 'standing'
    }));
    this.replaceNoteProblems(this.nameSpellingProblems, path, problems, (problem) => problem.nameSpelling);
  }

  /**
  Replaces the path problems of one file or folder name, and publishes the change when it differs.

  @param path - The file or folder path.
  @param violations - What the enabled platforms object to in it.
  */
  public setPathViolations(path: string, violations: readonly PathCompatibilityViolation[]): void {
    const problems = violations.map((violation): LinkProblem => ({
      cause: null,
      message: describePathViolation(violation),
      pathViolation: violation,
      row: {
        id: `path:${violation.type}:${violation.platform ?? ''}`,
        key: null,
        kind: 'path',
        link: path,
        position: null,
        sourcePath: path,
        target: null,
        targetPath: null
      },
      status: 'standing'
    }));
    this.replaceNoteProblems(this.pathProblems, path, problems, (problem) => problem.pathViolation);
  }

  /**
  Replaces the frontmatter schema problems listed on a path: a note's violations, or the failure of a schema file that
  cannot be used. Publishes the change when it differs. A schema file's failure is listed even when the file does not
  exist, since a missing file is one such failure; the schemas' next load replaces it.
  */
  public setSchemaViolations(sourcePath: string, violations: readonly FrontmatterSchemaViolation[]): void {
    const problems = violations.map((violation, index): LinkProblem => ({
      cause: null,
      message: violation.message,
      row: {
        id: `schema:${violation.schemaPath}:${violation.keyword}:${String(index)}`,
        key: violation.key,
        kind: 'schema',
        link: violation.schemaPath,
        position: null,
        sourcePath,
        target: null,
        targetPath: null
      },
      schemaViolation: violation,
      status: 'standing'
    }));
    const isSchemaFailure = violations.length > 0 && violations.every((violation) => violation.keyword === SCHEMA_FAILURE_KEYWORD);
    if (isSchemaFailure || this.schemaProblems.has(sourcePath)) {
      this.replaceProblems(this.schemaProblems, sourcePath, problems, (problem) => problem.schemaViolation);
    } else {
      this.replaceNoteProblems(this.schemaProblems, sourcePath, problems, (problem) => problem.schemaViolation);
    }
  }

  /**
  Replaces a note's syntax problems, computed from its text, and publishes the change when it differs.
  */
  public setSyntaxIssues(sourcePath: string, issues: readonly SyntaxIssue[]): void {
    const problems = issues.map((issue): LinkProblem => ({
      cause: null,
      message: issue.message,
      row: {
        id: `syntax:${issue.code}:${String(issue.position.start.offset)}`,
        key: null,
        kind: 'syntax',
        link: issue.code,
        position: issue.position,
        sourcePath,
        target: null,
        targetPath: null
      },
      status: 'standing',
      syntax: issue
    }));
    this.replaceNoteProblems(this.syntaxProblems, sourcePath, problems, (problem) => problem.syntax);
  }

  /**
  Refreshes a note and the sources whose resolution the operation can change.
  */
  public update(change: LinkChange): void {
    this.updateMany([change]);
  }

  /**
  Applies a settled metadata cycle as one comparison.
  */
  public updateMany(changes: readonly LinkChange[]): void {
    if (!this.initialized) {
      return;
    }
    if (this.batchDepth > 0) {
      this.pending.push(...changes);
      return;
    }
    this.applyChanges(changes);
  }

  /**
  Applies a settled burst of changes as one comparison, like {@link LinkEngine.updateMany}, but judges the affected
  notes in time-sized slices that give the main thread back, and announces what broke once, at the end.
  */
  public async updateManyInSlices(changes: readonly LinkChange[]): Promise<void> {
    if (!this.initialized) {
      return;
    }
    if (this.batchDepth > 0) {
      this.pending.push(...changes);
      return;
    }
    const prepared = this.prepareChanges(changes);
    if (!prepared) {
      return;
    }
    await this.recomputeInSlices(prepared.paths, prepared.cause, []);
  }

  /**
  Finds the notes linking to any of the paths in one pass over Obsidian's resolved links, whatever their number. A core
  `getBacklinksForFile` resolves every link of every note again: one took about 1.5 s on the 37,750-note benchmark vault,
  whose 1,250 notes named `file-<n>` each give a resolution a long list of candidates, against about 20 ms for this pass.
  */
  private addBacklinkSources(paths: ReadonlySet<string>, affected: Set<string>): void {
    for (const [source, destinations] of Object.entries(this.app.metadataCache.resolvedLinks)) {
      for (const destination of Object.keys(destinations)) {
        if (paths.has(destination)) {
          affected.add(source);
          break;
        }
      }
    }
  }

  private addIndexes(sourcePath: string): void {
    for (const row of this.getRows(sourcePath)) {
      if (row.targetPath) {
        addIndex(this.targets, row.targetPath, sourcePath);
      } else {
        addIndex(this.unresolvedNames, nameKey(parseLinktext(decodeLink(row.link)).path), sourcePath);
      }
    }
  }

  /**
  Compares a set of changes in this task while it fits {@link BATCH_TIME_SLICE_IN_MILLISECONDS}, and judges the notes
  left over in time-sized slices of later tasks, announcing what broke once, at the end. The notes judged at once are
  published at once, so a small change still lists its problems before the call returns. Renaming 500 notes back from
  outside Obsidian made one task of `resolve` events touch enough notes to hold the main thread for 2.2 s here.
  */
  private applyChanges(changes: readonly LinkChange[]): void {
    const prepared = this.prepareChanges(changes);
    if (!prepared) {
      return;
    }
    const { cause, paths } = prepared;
    const startedAt = this.now();
    const newProblems: LinkProblem[] = [];
    let index = 0;
    while (index < paths.length) {
      newProblems.push(...this.recomputePaths([ensureNonNullable(paths[index])], cause));
      index++;
      if (this.now() - startedAt > BATCH_TIME_SLICE_IN_MILLISECONDS) {
        break;
      }
    }
    const judgedPaths = paths.slice(0, index);
    if (index === paths.length) {
      this.publish(judgedPaths, newProblems);
      return;
    }
    this.trigger('changed', { newProblems: newProblems.filter((problem) => this.isReported(problem)), sourcePaths: judgedPaths } satisfies LinkEngineChange);
    this._slicedComparisonCount++;
    invokeAsyncSafely(async () => {
      try {
        await yieldToEventLoop();
        await this.recomputeInSlices(paths.slice(index), cause, newProblems);
      } finally {
        this._slicedComparisonCount--;
      }
    });
  }

  private clearStore(store: Map<string, readonly LinkProblem[]>, isCleared: (path: string) => boolean): readonly string[] {
    const sourcePaths = [...store.keys()].filter((path) => isCleared(path));
    if (sourcePaths.length === 0) {
      return [];
    }
    for (const path of sourcePaths) {
      store.delete(path);
    }
    this.trigger('changed', { newProblems: [], sourcePaths } satisfies LinkEngineChange);
    return sourcePaths;
  }

  private getLinkProblems(sourcePath: string): readonly LinkProblem[] {
    return this.problems.get(sourcePath) ?? [];
  }

  private getStoredProblems(): readonly LinkProblem[] {
    return [...this.problems.values(), ...this.getTextStores().flatMap((store) => [...store.values()])].flat();
  }

  private getTextStores(): readonly Map<string, readonly LinkProblem[]>[] {
    return [this.syntaxProblems, this.schemaProblems, this.htmlProblems, this.externalUrlProblems, this.misplacedProblems, this.pathProblems, this.nameSpellingProblems, this.communityPluginProblems];
  }

  private isReported(problem: LinkProblem): boolean {
    return this.getSeverity(problem) !== ProblemSeverity.Off;
  }

  /**
  Carries renamed notes' rows to their new paths and collects every note the changes can touch.

  @returns The notes to judge and the cause to give what broke; `null` when there is nothing left to judge, as in
  on-demand mode, where the followed notes are judged here.
  */
  private prepareChanges(changes: readonly LinkChange[]): null | PreparedChanges {
    if (changes.length === 0) {
      return null;
    }
    const isContinuous = this.isContinuous('links');
    const affected = new Set<string>();
    const changedPaths = new Set<string>();
    for (const change of changes) {
      /*
      A name decides what a link resolves to only when a file takes it: a create or a rename's new path. An edit of a
      note the snapshot already holds keeps its name (on the speed benchmark vault, whose 37,750 notes share 30 names,
      the notes linking to that name were about 2,400 for one edit, judged again in one task of about 54 s). A file
      giving a name up (a delete, a rename's old path) changes only the links that resolved to it, which `targets`
      holds: Obsidian ranks the files of a name by folder and path, so dropping one that no link chose moves no link.
      Of the notes linking to a name a file takes, only an unresolved link is looked up here; a resolved one that the
      new file now wins is judged by the `resolve` event Obsidian fires for its note.
      */
      const isEditOfKnownNote = (change.kind === 'changed' || change.kind === 'resolved') && this.rows.has(change.path);
      for (const path of [change.path, change.oldPath]) {
        if (path === undefined) {
          continue;
        }
        affected.add(path);
        changedPaths.add(path);
        for (const source of this.targets.get(path) ?? []) {
          affected.add(source);
        }
        if (isEditOfKnownNote || change.kind === 'delete' || path === change.oldPath) {
          continue;
        }
        for (const source of this.unresolvedNames.get(nameKey(path)) ?? []) {
          affected.add(source);
        }
      }
      if (change.oldPath === undefined) {
        continue;
      }
      // Carry identities across a source rename, so its existing damage does not become new damage.
      const oldRows = this.getRows(change.oldPath);
      const oldProblems = this.getLinkProblems(change.oldPath);
      this.removeIndexes(change.oldPath);
      this.rows.delete(change.oldPath);
      this.problems.delete(change.oldPath);
      this.rows.set(change.path, oldRows);
      this.problems.set(change.path, oldProblems);
      for (const store of [this.syntaxProblems, this.schemaProblems, this.htmlProblems, this.misplacedProblems, this.externalUrlProblems]) {
        const oldNoteProblems = store.get(change.oldPath);
        store.delete(change.oldPath);
        if (oldNoteProblems) {
          store.set(change.path, oldNoteProblems.map((problem) => ({ ...problem, row: { ...problem.row, sourcePath: change.path } })));
        }
      }
    }
    // Core finds backlinks by scanning the vault, a cost on-demand mode never pays on its own.
    if (isContinuous) {
      this.addBacklinkSources(changedPaths, affected);
    } else {
      // A removed note is dropped even when it listed nothing, so its rows do not outlive it.
      const followed = [...affected].filter((path) => this.isWatched(path, 'links') || !this.app.vault.getFileByPath(path));
      if (followed.length > 0) {
        this.recompute(followed, null);
      }
      return null;
    }
    return { cause: getCause(changes), paths: [...affected] };
  }

  /**
  Publishes notes judged again and announces what broke.
  */
  private publish(paths: readonly string[], newProblems: readonly LinkProblem[]): void {
    // A break of a check set to Off is kept, so it lists again once the check is back on, but never announced.
    const reportedProblems = newProblems.filter((problem) => this.isReported(problem));
    this.trigger('changed', { newProblems: reportedProblems, sourcePaths: paths } satisfies LinkEngineChange);
    if (reportedProblems.length === 0) {
      return;
    }
    this.notify(reportedProblems);
  }

  private readRows(sourcePath: string, cache: CachedMetadata): LinkRow[] {
    const rows: LinkRow[] = [];
    const counts = new Map<string, number>();
    const add = (reference: LinkReference): void => {
      const { key, kind, link, position } = reference;
      // External destinations belong to their protocol handler, not to the vault resolver.
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(link)) {
        return;
      }
      const identity = JSON.stringify([kind, link, key]);
      const occurrence = counts.get(identity) ?? 0;
      counts.set(identity, occurrence + 1);
      const { path, subpath } = parseLinktext(decodeLink(link));
      const file = path ? this.linkpathResolver.resolveLinkpath(path, sourcePath) : this.app.vault.getFileByPath(sourcePath);
      let target: LinkTarget | null = null;
      if (file && this.app.vault.getFileByPath(file.path)) {
        // Only a note's subpath names a heading or block. Obsidian reads the subpath of any other file as
        // its own viewer state (a PDF `#page=`, a Bases view name), and opens the file whatever it says.
        if (subpath && file.extension === 'md') {
          const targetCache = this.app.metadataCache.getFileCache(file);
          const resolved = targetCache && resolveSubpath(targetCache, subpath);
          if (resolved) {
            target = { kind: resolved.type === 'block' ? 'block' : 'heading', path: file.path, subpath };
          }
        } else {
          target = { kind: 'file', path: file.path, subpath };
        }
      }
      rows.push({ id: `${identity}:${String(occurrence)}`, key, kind, link, position, sourcePath, target, targetPath: file?.path ?? null });
    };
    for (const reference of cache.links ?? []) {
      add({ key: null, kind: 'link', link: reference.link, position: reference.position });
    }
    for (const reference of cache.embeds ?? []) {
      add({ key: null, kind: 'embed', link: reference.link, position: reference.position });
    }
    for (const reference of cache.frontmatterLinks ?? []) {
      add({ key: reference.key, kind: 'frontmatter', link: reference.link, position: null });
    }
    // Obsidian calls reference-style link occurrences `referenceLinks` in its public cache.
    for (const reference of cache.referenceLinks ?? []) {
      add({ key: reference.id, kind: 'reference', link: reference.link, position: reference.position });
    }
    return rows;
  }

  private recompute(paths: readonly string[], cause: LinkChange | null): void {
    this.publish(paths, this.recomputePaths(paths, cause));
  }

  /**
  Judges notes again in time-sized slices that give the main thread back, publishing each slice, and announces once, at
  the end, what broke and is still listed.

  @param paths - The notes to judge.
  @param cause - The cause to give what broke.
  @param newProblems - What already broke with this cause in notes judged before; it collects the slices' breaks too.
  */
  private async recomputeInSlices(paths: readonly string[], cause: LinkChange | null, newProblems: LinkProblem[]): Promise<void> {
    const generation = this.initializeGeneration;
    const batchSize = new AdaptiveBatchSize({ maxSize: SLICED_RECOMPUTE_MAX_SIZE });
    let index = 0;
    while (index < paths.length) {
      // A reset owns the snapshot from then on.
      if (this.initializeGeneration !== generation) {
        return;
      }
      const slice = paths.slice(index, index + batchSize.size);
      index += slice.length;
      await batchSize.measure(() => {
        const sliceProblems = this.recomputePaths(slice, cause);
        newProblems.push(...sliceProblems);
        this.trigger('changed', { newProblems: sliceProblems.filter((problem) => this.isReported(problem)), sourcePaths: slice } satisfies LinkEngineChange);
      });
      if (index < paths.length) {
        await yieldToEventLoop();
      }
    }
    // A later change may have repaired a break of an earlier slice; announce only what is still listed.
    const reportedProblems = newProblems.filter((problem) => this.isReported(problem) && this.getLinkProblems(problem.row.sourcePath).includes(problem));
    if (reportedProblems.length > 0) {
      this.notify(reportedProblems);
    }
  }

  /**
  Judges the given notes again without publishing anything.

  @returns The problems that broke with this cause.
  */
  private recomputePaths(paths: readonly string[], cause: LinkChange | null): LinkProblem[] {
    const newProblems: LinkProblem[] = [];
    for (const path of paths) {
      const previousRows = new Map(this.getRows(path).map((row) => [row.id, row]));
      const previousProblems = new Map(this.getLinkProblems(path).map((problem) => [problem.row.id, problem]));
      this.removeIndexes(path);
      const file = this.app.vault.getFileByPath(path);
      const cache = file ? this.app.metadataCache.getFileCache(file) : null;
      // A newly created file may not have metadata yet. Preserve its snapshot until its changed event.
      if (file && !cache) {
        this.addIndexes(path);
        continue;
      }
      const rows = cache ? this.readRows(path, cache) : [];
      const currentIds = new Set(rows.map((row) => row.id));
      const problems: LinkProblem[] = [];
      for (const row of rows) {
        if (row.target) {
          continue;
        }
        const previous = previousProblems.get(row.id);
        // An edited destination retains its source anchor. Avoid claiming an inserted link whose old
        // neighbor merely moved down: that neighbor's identity still appears in the current rows.
        const previousRow = previousRows.get(row.id) ?? [...previousRows.values()].find((candidate) =>
          !currentIds.has(candidate.id)
          && candidate.kind === row.kind
          && candidate.key === row.key
          && candidate.position?.start.offset === row.position?.start.offset
        );
        const isNew = Boolean(cause && previousRow?.target);
        const problem: LinkProblem = {
          cause: isNew ? cause : previous?.cause ?? null,
          message: `Cannot resolve ${row.link}`,
          row,
          status: isNew ? 'new' : previous?.status ?? 'standing'
        };
        problems.push(problem);
        if (isNew) {
          newProblems.push(problem);
        }
      }
      if (file) {
        this.rows.set(path, rows);
        this.problems.set(path, problems);
        this.addIndexes(path);
      } else {
        this.rows.delete(path);
        this.problems.delete(path);
        this.syntaxProblems.delete(path);
        this.schemaProblems.delete(path);
        this.htmlProblems.delete(path);
        this.misplacedProblems.delete(path);
        this.externalUrlProblems.delete(path);
      }
    }
    return newProblems;
  }

  private removeIndexes(sourcePath: string): void {
    for (const row of this.getRows(sourcePath)) {
      if (row.targetPath) {
        removeIndex(this.targets, row.targetPath, sourcePath);
      } else {
        removeIndex(this.unresolvedNames, nameKey(parseLinktext(decodeLink(row.link)).path), sourcePath);
      }
    }
  }

  /**
  Replaces one note's problems in a text-derived store, publishing only a real difference.
  */
  private replaceNoteProblems(
    store: Map<string, readonly LinkProblem[]>,
    sourcePath: string,
    problems: readonly LinkProblem[],
    getDetail: (problem: LinkProblem) => unknown
  ): void {
    if (!this.app.vault.getAbstractFileByPath(sourcePath)) {
      return;
    }
    this.replaceProblems(store, sourcePath, problems, getDetail);
  }

  /**
  Replaces one path's problems in a store, publishing only a real difference.
  */
  private replaceProblems(
    store: Map<string, readonly LinkProblem[]>,
    sourcePath: string,
    problems: readonly LinkProblem[],
    getDetail: (problem: LinkProblem) => unknown
  ): void {
    const previous = store.get(sourcePath) ?? [];
    if (JSON.stringify(previous.map((problem) => getDetail(problem))) === JSON.stringify(problems.map((problem) => getDetail(problem)))) {
      return;
    }
    if (problems.length === 0) {
      store.delete(sourcePath);
    } else {
      store.set(sourcePath, problems);
    }
    this.trigger('changed', { newProblems: [], sourcePaths: [sourcePath] } satisfies LinkEngineChange);
  }
}

/**
Names what one platform, or Obsidian, objects to in a name, with the numbers a reader can check.
*/
export function describePathViolation(violation: PathCompatibilityViolation): string {
  const owner = violation.platform === null ? 'Obsidian' : PATH_COMPATIBILITY_PLATFORM_LABELS[violation.platform];
  const characters = (violation.characters ?? []).map((character) => JSON.stringify(character)).join(' ');
  const measurement = violation.measurement;
  const length = measurement ? `: ${String(measurement.length)} of at most ${String(measurement.limit)} ${measurement.isInBytes ? 'bytes' : 'characters'}` : '';
  switch (violation.type) {
    case PathCompatibilityViolationType.ForbiddenCharacter: {
      return `${owner} cannot store a name holding ${characters}`;
    }
    case PathCompatibilityViolationType.NameCollision: {
      const names = (violation.collidingNames ?? []).map((name) => JSON.stringify(name)).join(', ');
      return violation.collisionKind === NameCollisionKind.UnicodeForm
        ? `These names differ only in Unicode form, so most tools see one name: ${names}`
        : `${owner} cannot keep this name beside ${names}`;
    }
    case PathCompatibilityViolationType.NameTooLong: {
      return `${owner} cannot store a name this long${length}`;
    }
    case PathCompatibilityViolationType.ObsidianForbiddenCharacter: {
      return `Obsidian links do not work with a name holding ${characters}`;
    }
    case PathCompatibilityViolationType.PathTooLong: {
      return `${owner} cannot store a path this long, counting the vault root${length}`;
    }
    case PathCompatibilityViolationType.ReservedName: {
      return `${owner} reserves this name for a device`;
    }
    case PathCompatibilityViolationType.TrailingCharacter: {
      return `${owner} cannot store a name ending in a dot or a space`;
    }
    case PathCompatibilityViolationType.UnicodeNotNormalized: {
      return 'The name is not stored in Unicode NFC, so tools outside Obsidian see a different name';
    }
    default: {
      return assertNever(violation.type);
    }
  }
}

function addIndex(index: Map<string, Set<string>>, key: string, sourcePath: string): void {
  const sources = index.get(key) ?? new Set<string>();
  sources.add(sourcePath);
  index.set(key, sources);
}

function decodeLink(link: string): string {
  try {
    return decodeURI(link);
  } catch {
    return link;
  }
}

/**
Says what was found at an address, and what a reader can do when the check could not tell.
*/
function describeExternalUrlFinding(finding: ExternalUrlFinding): string {
  const label = URL_STATUS_LABELS[finding.status];
  switch (finding.status) {
    case 'needs-login': {
      return `${label}: ${finding.url}. ${finding.detail}. Open it in a browser where you are signed in to check it`;
    }
    case 'unreachable': {
      return `${label}: ${finding.url}. ${finding.detail}. It may need a VPN, a proxy or a network this device is not on`;
    }
    default: {
      return `${label}: ${finding.url}. ${finding.detail}`;
    }
  }
}

/**
Names what Obsidian does to the tag when it renders the note, or the file it cannot find; the source is never changed.
*/
function describeHtmlDiagnostic(diagnostic: HtmlFinding): string {
  const html = diagnostic.range.html.length > MAX_HTML_MESSAGE_LENGTH
    ? `${diagnostic.range.html.slice(0, MAX_HTML_MESSAGE_LENGTH)}…`
    : diagnostic.range.html;
  switch (diagnostic.kind) {
    case 'missing': {
      return `<${String(diagnostic.range.tagName)}> points at a missing file: ${diagnostic.src}`;
    }
    case 'unknown': {
      return `Unknown HTML tag ${html}: Obsidian renders it as an element no browser knows`;
    }
    default: {
      return `Obsidian's sanitizer changes or removes ${html} when it renders this note`;
    }
  }
}

/**
Names what is wrong with one word of a name.
*/
function describeNameSpelling(finding: NameSpellingFinding): string {
  const word = JSON.stringify(finding.word);
  if (finding.kind === 'accent') {
    return `${word} is written without its accents: ${finding.replacements.join(', ')}`;
  }
  return finding.kind === 'misspelled' ? `No chosen dictionary knows ${word}` : `${word} mixes Latin and Cyrillic letters that look alike`;
}

/**
The cause to give what a comparison of `changes` broke. Obsidian follows an edit of a note with a `resolve` event of
that note in the same task, and the component compares one task's changes together, so a `resolved` change of a path
that also has a `changed` change says nothing more and is left out: one edited note stays a `changed` cause.
*/
function getCause(changes: readonly LinkChange[]): LinkChange {
  const editedPaths = new Set(changes.filter((change) => change.kind === 'changed').map((change) => change.path));
  const causes = changes.filter((change) => change.kind !== 'resolved' || !editedPaths.has(change.path));
  const first = ensureNonNullable(causes[0]);
  return causes.length === 1 ? first : { changes: causes, kind: 'batch', path: first.path };
}

function nameKey(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/iu, '').toLowerCase();
}

function removeIndex(index: Map<string, Set<string>>, key: string, sourcePath: string): void {
  const sources = index.get(key);
  if (!sources) {
    return;
  }
  sources.delete(sourcePath);
  if (sources.size === 0) {
    index.delete(key);
  }
}
