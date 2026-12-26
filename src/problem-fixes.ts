import type { PathCompatibilityViolation } from '@mnaoumov/obsidian-lib/path-compatibility';
import type {
  App,
  Reference,
  TAbstractFile,
  TFile
} from 'obsidian';

import { loadGitRenames } from '@mnaoumov/obsidian-lib/git-rename-history';
import {
  editReferencesInContent,
  generateMarkdownLink,
  LinkSyntax
} from '@mnaoumov/obsidian-lib/link';
import { parseMetadata } from '@mnaoumov/obsidian-lib/metadata-cache';
import { parseLink } from '@mnaoumov/obsidian-lib/parse-link';
import { PathCompatibilityViolationType } from '@mnaoumov/obsidian-lib/path-compatibility';
import {
  createFolderSafe,
  readSafe
} from '@mnaoumov/obsidian-lib/vault';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { encodeUrl } from '@mnaoumov/typescript-lib/url';
import { isReferenceCache } from '@obsidian-typings/obsidian-public-latest/implementations';
import {
  FileSystemAdapter,
  parseLinktext,
  Platform,
  resolveSubpath
} from 'obsidian';

import type {
  AutoRepairComponent,
  RepairFileEdit
} from './auto-repair-component.ts';
import type { GitRename } from './broken-link-candidates.ts';
import type {
  ExternalUrlFinding,
  LinkChange,
  LinkProblem,
  LinkRow,
  MisplacedAttachment
} from './link-model.ts';
import type { LinkProblemVerdict } from './link-problem-verification.ts';
import type { NameSpellingFinding } from './name-spelling.ts';
import type { PathCompatibilityScope } from './path-compatibility-component.ts';
import type {
  SyntaxFix,
  SyntaxIssue
} from './syntax-checks.ts';

import {
  BrokenLinkCandidateFinder,
  BrokenLinkEvidenceKind
} from './broken-link-candidates.ts';
import {
  findUnambiguousFragment,
  rankFragmentCandidates
} from './fragment-candidates.ts';
import { getAttachmentPlacement } from './misplaced-attachment.ts';
import {
  decodeLink,
  getMissingPath,
  LINK_ROW_KINDS,
  MissingTargetClassifier
} from './missing-targets.ts';
import { replaceNameWord } from './name-spelling.ts';
import { repairItemName } from './path-name-repair.ts';
import { removeReference } from './remove-reference.ts';
import {
  applySyntaxFix,
  findSyntaxIssues
} from './syntax-checks.ts';
import { UnicodeNormalizationOutcome } from './unicode-name-normalizer.ts';

const BLOCK_PREFIX_LENGTH = 2;
const BLOCK_PREVIEW_LENGTH = 60;
/**
The Wayback Machine serves its latest copy of the address that follows this prefix.
*/
const WAYBACK_MACHINE_PREFIX = 'https://web.archive.org/web/';

/**
The rules a repaired name is held to, and what replaces each forbidden character.
*/
export interface PathRepairScope extends PathCompatibilityScope {
  /**
  What each forbidden character is replaced with; empty deletes it.
  */
  readonly forbiddenCharacterReplacement: string;
  /**
  Per-character replacements applied before {@link forbiddenCharacterReplacement}; none when absent.
  */
  readonly forbiddenCharacterReplacements?: ReadonlyMap<string, string>;
}

/**
One problem's repair in a batch, as the preview names it.
*/
export interface PlannedFix {
  readonly label: string;
  readonly problem: LinkProblem;
}

/**
An attachment move a batch fix makes, through the file manager, so Obsidian updates every link to it.
*/
export interface PlannedMove {
  readonly newPath: string;
  readonly oldPath: string;
}

/**
An explicit, user-selected repair.
*/
export interface ProblemFix {
  readonly label: string;
  readonly run: () => Promise<void>;
}

/**
How a plan is written.
*/
export interface ProblemFixesApplyPlanOptions {
  /**
  The notice to show in place of the count of fixes, such as the list an automatic fix shows.
  */
  readonly message?: string;
}

/**
Dependencies shared by quick fixes and their single-operation undo.
*/
export interface ProblemFixesConstructorParams {
  /**
  Adds one word to the accepted words of the spelling check and saves the settings.
  */
  readonly addAcceptedWord: (word: string) => Promise<void>;
  /**
  Adds one line to the web address ignore list and saves the settings.
  */
  readonly addExternalUrlIgnorePattern: (pattern: string) => Promise<void>;
  readonly app: App;
  /**
  The file names a folder note is stored under; the built-in ones when absent.
  */
  readonly getFolderNoteFileNames?: () => readonly string[];
  /**
  The closest dictionary words to a misspelled one.
  */
  readonly getNameSuggestions: (word: string) => readonly string[];
  /**
  Read when the fixes are offered, so a repaired name follows the current settings.
  */
  readonly getPathRepairScope: () => PathRepairScope;
  readonly getProblems: () => readonly LinkProblem[];
  /**
  Stores the name of an item, and of each folder above it, in Unicode NFC on disk, then checks it again.
  */
  readonly normalizeUnicodeName: (file: TAbstractFile) => Promise<UnicodeNormalizationOutcome>;
  readonly notify: (message: string, undo: () => Promise<void>) => void;
  /**
  Called for a link problem {@link ProblemFixesConstructorParams.verifyLinkProblem} found out of date, so its note is
  judged again.
  */
  readonly onStaleProblem?: (problem: LinkProblem, verdict: Exclude<LinkProblemVerdict, 'current'>) => void;
  readonly repairs: AutoRepairComponent;
  /**
  Runs a batch of fixes as one bulk operation, committed to git when the setting asks for it; run directly when absent.
  */
  readonly runBulkOperation?: (summary: string, operation: () => Promise<void>) => Promise<void>;
  /**
  Whether an attachment in a subfolder of the proper folder is in place too, so it is offered no move; never when absent.
  */
  readonly shouldAcceptAttachmentSubfolders?: () => boolean;
  /**
  Whether candidates may come from the renames in the vault's `git` history, on desktop; yes when absent.
  */
  readonly shouldUseGitHistory?: () => boolean;
  /**
  Reads a link problem's note and target again before a fix is offered or planned, so a problem a batch of outside
  changes made untrue is never fixed on old data; no check when absent.
  */
  readonly verifyLinkProblem?: (problem: LinkProblem) => Promise<LinkProblemVerdict>;
}

/**
The repairs of every problem that has exactly one, ready to write as one Undo step.
*/
export interface UnambiguousFixPlan {
  /**
  One compare-and-swap edit per note.
  */
  readonly edits: readonly RepairFileEdit[];
  /**
  The fixes those edits, moves, renames, names and plugin ids carry: the edits' in note order, then the moves', the
  renames', the names' and the plugin ids'.
  */
  readonly fixes: readonly PlannedFix[];
  /**
  One move per misplaced attachment, written after the edits.
  */
  readonly moves: readonly PlannedMove[];
  /**
  The paths of the items whose name is stored in Unicode NFC, outermost first, after the renames. The vault path does
  not change, and Undo does not revert it.
  */
  readonly normalizations: readonly string[];
  /**
  The enabled community plugin ids with no installed plugin, removed from the list last.
  */
  readonly pluginRemovals: readonly string[];
  /**
  One rename per item whose name a checked platform refuses, to the name every checked platform accepts, deepest first
  so a folder is renamed after what it holds, written after the moves.
  */
  readonly renames: readonly PlannedMove[];
}

type FixIntent = RetargetIntent | SyntaxIntent;

interface FixTarget {
  readonly path: string;
  readonly subpath: string;
}

interface MoveCandidate {
  readonly label: string;
  readonly move: PlannedMove;
  readonly problems: readonly LinkProblem[];
}

interface RetargetIntent {
  readonly kind: 'retarget';
  readonly label: string;
  readonly problem: LinkProblem;
  readonly target: FixTarget;
}

interface RowSelection {
  readonly row: LinkRow;
  /**
  Where the link should point; none removes the link and keeps its text.
  */
  readonly target?: FixTarget;
}

interface SyntaxIntent {
  readonly fix: SyntaxFix;
  readonly issue: SyntaxIssue;
  readonly kind: 'syntax';
  readonly label: string;
  readonly problem: LinkProblem;
}

/**
Offers only repairs whose source and destination can be validated again at click time.
*/
export class ProblemFixes {
  private readonly params: ProblemFixesConstructorParams;

  public constructor(params: ProblemFixesConstructorParams) {
    this.params = params;
  }

  /**
  Writes a plan made by {@link planUnambiguousFixes} as one repair journal entry, with one notice and one Undo.

  Each note is written only if it still holds the content the plan was made from, so nothing typed since is lost.

  @param plan - The plan.
  @param options - How it is written.
  */
  public async applyPlan(plan: UnambiguousFixPlan, options: ProblemFixesApplyPlanOptions = {}): Promise<void> {
    if (isEmptyPlan(plan)) {
      return;
    }
    const moved: PlannedMove[] = [];
    const renamed: PlannedMove[] = [];
    const removedIds: string[] = [];
    let normalizedCount = 0;
    const apply = async (): Promise<void> => {
      if (plan.edits.length > 0) {
        await this.params.repairs.applyEdits(plan.edits);
      }
      moved.push(...(await this.applyMoves(plan.moves)));
      renamed.push(...(await this.applyMoves(plan.renames)));
      normalizedCount = await this.applyNormalizations(plan.normalizations);
      removedIds.push(...(await this.applyPluginRemovals(plan.pluginRemovals)));
    };
    const extent = describePlanExtent(plan);
    await (this.params.runBulkOperation ? this.params.runBulkOperation(`Fix ${String(plan.fixes.length)} unambiguous problem(s) ${extent}`, apply) : apply());
    const skipped = plan.moves.length - moved.length;
    const skippedText = skipped > 0 ? ` ${String(skipped)} attachment(s) changed since the plan and were left where they are.` : '';
    const skippedRenames = plan.renames.length - renamed.length;
    const skippedRenamesText = skippedRenames > 0 ? ` ${String(skippedRenames)} item(s) changed since the plan, or their new name got taken, and kept their names.` : '';
    const skippedNames = plan.normalizations.length - normalizedCount;
    const skippedNamesText = skippedNames > 0 ? ` ${String(skippedNames)} name(s) were left as they are: each changed since the plan, or its folder on disk already holds the NFC spelling.` : '';
    const skippedIds = plan.pluginRemovals.length - removedIds.length;
    const skippedIdsText = skippedIds > 0 ? ` ${String(skippedIds)} plugin id(s) changed since the plan and were left in the list.` : '';
    const noUndoText = normalizedCount > 0 ? ` Undo does not revert the ${String(normalizedCount)} name(s) stored in Unicode NFC.` : '';
    this.params.notify(options.message ?? `Applied ${String(plan.fixes.length)} quick fix(es) ${extent}.${skippedText}${skippedRenamesText}${skippedNamesText}${skippedIdsText}${noUndoText}`, async () => {
      // Last written, first undone: a rename may have taken a folder a move went into.
      await this.undoPluginRemovals(removedIds);
      await this.undoMoves(renamed);
      await this.undoMoves(moved);
      if (plan.edits.length > 0) {
        await this.params.repairs.undo(plan.edits);
      }
    });
  }

  public async getFixes(problem: LinkProblem): Promise<ProblemFix[]> {
    const { app } = this.params;
    const { row } = problem;
    if (problem.syntax) {
      return this.getSyntaxFixes(row.sourcePath, problem.syntax);
    }
    if (problem.pathViolation) {
      return this.getPathFixes(row.sourcePath, problem.pathViolation);
    }
    if (problem.nameSpelling) {
      return this.getNameSpellingFixes(row.sourcePath, problem.nameSpelling);
    }
    if (problem.misplacedAttachment) {
      return this.getMisplacedAttachmentFixes(row.sourcePath, problem.misplacedAttachment);
    }
    if (problem.missingCommunityPluginId !== undefined) {
      return this.getCommunityPluginFixes(problem.missingCommunityPluginId);
    }
    if (problem.externalUrl) {
      return this.getExternalUrlFixes(row, problem.externalUrl);
    }
    // An HTML candidate comes from a lexical index; deleting markup on its word could lose content. A schema rule says
    // what is wrong, never what the value should be.
    if (problem.html || problem.schemaViolation || !(await this.isCurrent(problem))) {
      return [];
    }
    const parsed = parseLinktext(decodeLink(row.link));
    const fixes: ProblemFix[] = [];
    const target = row.targetPath && app.vault.getFileByPath(row.targetPath);
    if (target) {
      fixes.push(...(await this.getFragmentFixes(row, target, parsed.subpath)));
    } else {
      fixes.push(...(await this.getFileFixes(problem, parsed.subpath)));
    }
    fixes.push({ label: 'Remove link, keep text', run: () => this.rewrite([row]) });
    return fixes;
  }

  /**
  Plans the one repair of every given problem that has exactly one, without writing anything.

  A problem qualifies when its repair is a content edit with no choice to make: a link to a missing file with exactly
  one candidate whose evidence is stronger than a near-miss name, a link to a missing heading or block with exactly one
  close match of its kind in the target note ({@link findUnambiguousFragment}), or a syntax issue that carries its fix.
  A misplaced attachment qualifies when every given problem about it names the same proper folder and nothing holds
  its path there; its repair is a move. A name not stored in Unicode NFC qualifies too; its repair stores the same name
  in NFC on disk, so the vault path does not change. A name a checked platform refuses qualifies when its repaired name
  is free and no other rename takes it; its repair is a rename. An enabled community plugin id with no installed plugin
  qualifies; its repair removes the id from the list. Nothing with several candidates is batched (a name collision, a
  web address, a link with two candidates); those stay in the Problems view for an explicit choice.

  @param problems - The problems to consider, such as those the Problems view shows.
  @returns One edit per note, and the fixes they carry.
  */
  public async planUnambiguousFixes(problems: readonly LinkProblem[]): Promise<UnambiguousFixPlan> {
    const { app } = this.params;
    const intents: FixIntent[] = [];
    const fileProblems: LinkProblem[] = [];
    const attachmentProblems: LinkProblem[] = [];
    const unicodeProblems: LinkProblem[] = [];
    const renameProblems: LinkProblem[] = [];
    const pluginProblems: LinkProblem[] = [];
    const verified = await this.keepCurrent(problems);
    for (const problem of verified) {
      if (problem.misplacedAttachment) {
        attachmentProblems.push(problem);
        continue;
      }
      if (problem.missingCommunityPluginId !== undefined) {
        pluginProblems.push(problem);
        continue;
      }
      if (problem.pathViolation) {
        switch (problem.pathViolation.type) {
          case PathCompatibilityViolationType.NameCollision: {
            // Which of the colliding names to keep is the user's choice.
            break;
          }
          case PathCompatibilityViolationType.UnicodeNotNormalized: {
            unicodeProblems.push(problem);
            break;
          }
          default: {
            renameProblems.push(problem);
            break;
          }
        }
        continue;
      }
      if (problem.syntax) {
        if (problem.syntax.fix) {
          intents.push({ fix: problem.syntax.fix, issue: problem.syntax, kind: 'syntax', label: problem.syntax.fix.label, problem });
        }
        continue;
      }
      if (!LINK_ROW_KINDS.has(problem.row.kind) || problem.html) {
        continue;
      }
      const { row } = problem;
      const { subpath } = parseLinktext(decodeLink(row.link));
      const target = row.targetPath && app.vault.getFileByPath(row.targetPath);
      if (target) {
        const cache = app.metadataCache.getFileCache(target) ?? {};
        // The candidate is one of the note's own headings or blocks, so it resolves.
        const fragment = findUnambiguousFragment(subpath, (cache.headings ?? []).map((heading) => heading.heading), Object.keys(cache.blocks ?? {}));
        if (fragment) {
          intents.push({ kind: 'retarget', label: `Use ${target.path}${fragment}`, problem, target: { path: target.path, subpath: fragment } });
        }
      } else if (getMissingPath(row)) {
        fileProblems.push(problem);
      }
    }
    intents.push(...(await this.planMissingFileFixes(fileProblems)));
    const contentPlan = await this.buildPlan(intents);
    const movePlan = await this.planAttachmentMoves(attachmentProblems);
    const renamePlan = this.planRenames(renameProblems);
    const normalizationPlan = this.planNormalizations(unicodeProblems);
    const pluginPlan = this.planPluginRemovals(pluginProblems);
    return {
      edits: contentPlan.edits,
      fixes: [...contentPlan.fixes, ...movePlan.fixes, ...renamePlan.fixes, ...normalizationPlan.fixes, ...pluginPlan.fixes],
      moves: movePlan.moves,
      normalizations: normalizationPlan.normalizations,
      pluginRemovals: pluginPlan.pluginRemovals,
      renames: renamePlan.renames
    };
  }

  /**
  Moves each planned attachment that is still where the plan found it, into a destination still free.

  @returns The moves made, in order.
  */
  private async applyMoves(moves: readonly PlannedMove[]): Promise<PlannedMove[]> {
    const { app } = this.params;
    const moved: PlannedMove[] = [];
    for (const move of moves) {
      const file = app.vault.getAbstractFileByPath(move.oldPath);
      // An item moved, deleted or replaced since the plan is left to an explicit choice.
      if (!file || app.vault.getAbstractFileByPath(move.newPath)) {
        continue;
      }
      const parentPath = getParentPath(move.newPath);
      if (parentPath) {
        await createFolderSafe(app, parentPath);
      }
      await app.fileManager.renameFile(file, move.newPath);
      moved.push(move);
    }
    return moved;
  }

  /**
  Stores each planned name in Unicode NFC, outermost first, skipping an item gone since the plan.

  @returns How many names were stored; a collision on disk leaves its name as it is.
  */
  private async applyNormalizations(paths: readonly string[]): Promise<number> {
    let count = 0;
    for (const path of paths) {
      const file = this.params.app.vault.getAbstractFileByPath(path);
      if (file && await this.params.normalizeUnicodeName(file) !== UnicodeNormalizationOutcome.Collision) {
        count++;
      }
    }
    return count;
  }

  /**
  Removes each planned id still enabled with no installed plugin, through the registry, and writes the list once.

  @returns The ids removed.
  */
  private async applyPluginRemovals(ids: readonly string[]): Promise<string[]> {
    const { app } = this.params;
    const removed: string[] = [];
    for (const id of ids) {
      if (!isMissingCommunityPlugin(app, id)) {
        continue;
      }
      await app.plugins.disablePluginAndSave(id);
      removed.push(id);
    }
    if (removed.length > 0) {
      // `disablePluginAndSave` saves on a debounce; write the list now, so the fix is on disk when it reports done.
      await app.plugins.saveConfig();
    }
    return removed;
  }

  private async buildPlan(intents: readonly FixIntent[]): Promise<Pick<UnambiguousFixPlan, 'edits' | 'fixes'>> {
    const { app } = this.params;
    const edits: RepairFileEdit[] = [];
    const fixes: PlannedFix[] = [];
    for (const path of new Set(intents.map((intent) => intent.problem.row.sourcePath))) {
      const file = app.vault.getFileByPath(path);
      // A note deleted since its problem was found has nothing left to fix.
      if (!file) {
        continue;
      }
      const before = ensureNonNullable(await readSafe(app, file));
      // In document order, so the preview reads down the note.
      const fileIntents = intents.filter((intent) => intent.problem.row.sourcePath === path)
        .sort((a, b) => getRowOffset(a.problem.row) - getRowOffset(b.problem.row));
      const applied = new Set<FixIntent>();
      const selections = new Map<RowSelection, FixIntent>();
      for (const intent of fileIntents) {
        if (intent.kind === 'retarget') {
          selections.set({ row: intent.problem.row, target: intent.target }, intent);
        }
      }
      let after = selections.size > 0
        ? await this.rewriteContent(file, before, [...selections.keys()], (selection) => {
          applied.add(ensureNonNullable(selections.get(selection)));
        })
        : before;
      after = applySyntaxFixes(after, fileIntents.filter((intent): intent is SyntaxIntent => intent.kind === 'syntax'), applied);
      if (after === before) {
        continue;
      }
      edits.push({ after, before, path });
      for (const intent of fileIntents) {
        if (applied.has(intent)) {
          fixes.push({ label: intent.label, problem: intent.problem });
        }
      }
    }
    return { edits, fixes };
  }

  private async commit(edits: readonly RepairFileEdit[]): Promise<void> {
    await this.params.repairs.applyEdits(edits);
    this.params.notify(`Applied quick fix in ${String(edits.length)} note(s)`, () => this.params.repairs.undo(edits));
  }

  private async createHeading(file: TFile, subpath: string): Promise<void> {
    const before = ensureNonNullable(await readSafe(this.params.app, file));
    const cache = await parseMetadata(this.params.app, before);
    if (resolveSubpath(cache, subpath)) {
      throw new Error('The heading already exists.');
    }
    await this.commit([{ after: `${before}\n\n# ${subpath.slice(1)}\n`, before, path: file.path }]);
  }

  private async createNote(path: string): Promise<void> {
    const folder = path.slice(0, path.lastIndexOf('/'));
    if (path.includes('/')) {
      await createFolderSafe(this.params.app, folder);
    }
    // Never overwrite a file that appeared after the menu opened.
    const file = await this.params.app.vault.create(path, '');
    this.params.notify(`Created ${file.path}`, async () => {
      if (await readSafe(this.params.app, file) !== '') {
        throw new Error('Cannot undo: the new note has been edited.');
      }
      await this.params.app.fileManager.trashFile(file);
    });
  }

  /**
  Removes the id through Obsidian's own registry, which rewrites `community-plugins.json`; the file is never edited by
  hand while Obsidian holds the list in memory.
  */
  private getCommunityPluginFixes(id: string): ProblemFix[] {
    const { plugins } = this.params.app;
    if (!isMissingCommunityPlugin(this.params.app, id)) {
      return [];
    }
    return [{
      label: `Remove ${id} from the enabled community plugins`,
      run: async (): Promise<void> => {
        // Re-check at click time: the plugin may have been installed, or the id removed, since the menu opened.
        if (!isMissingCommunityPlugin(this.params.app, id)) {
          throw new Error('The enabled community plugins changed since the problem was found. Open quick fixes again.');
        }
        await plugins.disablePluginAndSave(id);
        // `disablePluginAndSave` saves on a debounce; write the list now, so the fix is on disk when it reports done.
        await plugins.saveConfig();
        this.params.notify(`Removed ${id} from the enabled community plugins`, async () => {
          if (plugins.enabledPlugins.has(id) || Object.hasOwn(plugins.manifests, id)) {
            throw new Error(`Cannot undo: ${id} has been enabled or installed since.`);
          }
          plugins.enabledPlugins.add(id);
          await plugins.saveConfig();
          plugins.trigger('changed');
        });
      }
    }];
  }

  /**
  A moved address can take its new one, and a gone one its Wayback Machine copy. Any address the check could not tell
  about can go on the ignore list, alone or with its whole host.
  */
  private getExternalUrlFixes(row: LinkRow, finding: ExternalUrlFinding): ProblemFix[] {
    const fixes: ProblemFix[] = [];
    if (finding.status === 'moved' && finding.movedTo !== null) {
      const { movedTo } = finding;
      fixes.push({ label: `Use ${movedTo}`, run: () => this.replaceUrl(row, finding.url, movedTo) });
    }
    if (finding.status === 'gone') {
      const archived = `${WAYBACK_MACHINE_PREFIX}${finding.url}`;
      fixes.push({ label: `Use the Wayback Machine copy ${archived}`, run: () => this.replaceUrl(row, finding.url, archived) });
    }
    if (finding.status !== 'not-checked') {
      fixes.push({ label: 'Ignore this address in web address checks', run: () => this.params.addExternalUrlIgnorePattern(finding.url) });
      const host = getHostName(finding.url);
      if (host !== null) {
        fixes.push({ label: `Ignore every address on ${host} in web address checks`, run: () => this.params.addExternalUrlIgnorePattern(host) });
      }
    }
    return fixes;
  }

  private async getFileFixes(problem: LinkProblem, subpath: string): Promise<ProblemFix[]> {
    const { app } = this.params;
    const { row } = problem;
    const fixes: ProblemFix[] = [];
    const path = getMissingPath(row);
    if (path) {
      const gitRenames = await this.getGitRenames();
      // A live rename is stronger evidence than historical name similarity.
      for (const change of problem.cause?.kind === 'batch' ? problem.cause.changes ?? [] : (problem.cause ? [problem.cause] : [])) {
        if (change.oldPath === path && change.kind === 'rename') {
          gitRenames.set(path, { commit: 'the change that broke this link', newPath: change.path });
        }
      }
      const candidates = ensureNonNullable(new BrokenLinkCandidateFinder(new MissingTargetClassifier(app, this.params.getFolderNoteFileNames).collectSnapshot(gitRenames)).findAll([path]).get(path));
      for (const candidate of candidates) {
        fixes.push({ label: `Use ${candidate.path} — ${candidate.evidence.map((evidence) => evidence.description).join(' ')}`, run: () => this.retarget([row], candidate.path, subpath) });
        const related = this.params.getProblems().filter((other) => LINK_ROW_KINDS.has(other.row.kind) && getMissingPath(other.row) === path && parseLinktext(decodeLink(other.row.link)).subpath === subpath).map((other) => other.row);
        if (related.length > 1) {
          fixes.push({ label: `Update ${String(related.length)} links to ${candidate.path}${subpath}`, run: () => this.retarget(related, candidate.path, subpath) });
        }
      }
      if (path.endsWith('.md') && !subpath) {
        fixes.push({ label: `Create ${path}`, run: () => this.createNote(path) });
      }
    }
    return fixes;
  }

  private async getFragmentFixes(row: LinkRow, target: TFile, missingSubpath: string): Promise<ProblemFix[]> {
    const { app } = this.params;
    const fixes: ProblemFix[] = [];
    const cache = app.metadataCache.getFileCache(target);
    for (const subpath of rankFragmentCandidates(missingSubpath, (cache?.headings ?? []).map((heading) => heading.heading), Object.keys(cache?.blocks ?? {}))) {
      fixes.push({ label: `Use ${target.path}${subpath}`, run: () => this.retarget([row], target.path, subpath) });
    }
    if (missingSubpath.startsWith('#^')) {
      const id = missingSubpath.slice(BLOCK_PREFIX_LENGTH);
      if (/^[\w-]+$/u.test(id)) {
        const content = await readSafe(app, target);
        for (const section of cache?.sections ?? []) {
          if (section.type !== 'paragraph' || !content) {
            continue;
          }
          const end = section.position.end.offset;
          const text = content.slice(section.position.start.offset, end);
          if (/\^[\w-]+\s*$/u.test(text)) {
            continue;
          }
          const after = `${content.slice(0, end)} ^${id}${content.slice(end)}`;
          fixes.push({ label: `Restore ^${id} on “${text.slice(0, BLOCK_PREVIEW_LENGTH)}”`, run: () => this.commit([{ after, before: content, path: target.path }]) });
        }
      }
    } else if (/^#[^#\r\n]+$/u.test(missingSubpath)) {
      fixes.push({ label: `Create heading ${missingSubpath}`, run: () => this.createHeading(target, missingSubpath) });
    }
    return fixes;
  }

  private async getGitRenames(): Promise<Map<string, GitRename>> {
    const { adapter } = this.params.app.vault;
    if (this.params.shouldUseGitHistory?.() === false || !Platform.isDesktopApp || !(adapter instanceof FileSystemAdapter)) {
      return new Map();
    }
    const { createDesktopGitRunner } = await import('@mnaoumov/obsidian-lib/desktop-git-runner');
    return await loadGitRenames({ runGit: createDesktopGitRunner(adapter.getBasePath()) });
  }

  /**
  The move is recomputed when offered, so a note's attachment folder changed since the check is honoured.
  */
  private async getMisplacedAttachmentFixes(notePath: string, misplacedAttachment: MisplacedAttachment): Promise<ProblemFix[]> {
    const attachmentFile = this.params.app.vault.getFileByPath(misplacedAttachment.attachmentPath);
    if (!attachmentFile) {
      return [];
    }
    const placement = await getAttachmentPlacement({ app: this.params.app, attachmentFile, notePath, shouldAcceptSubfolders: this.params.shouldAcceptAttachmentSubfolders?.() ?? false });
    if (placement.isInProperFolder) {
      return [];
    }
    const folder = placement.properAttachmentFolderPath;
    const newPath = folder === '/' ? attachmentFile.name : `${folder}/${attachmentFile.name}`;
    return [{ label: `Move ${attachmentFile.name} to ${folder}`, run: () => this.move(attachmentFile.path, newPath) }];
  }

  /**
  A rename for each right spelling, and accepting the word as it is. Which one is meant is always the user's choice, so
  none of them is ever batched.
  */
  private getNameSpellingFixes(path: string, finding: NameSpellingFinding): ProblemFix[] {
    const name = this.params.app.vault.getAbstractFileByPath(path)?.name;
    if (name === undefined) {
      return [];
    }
    const parentPath = getParentPath(path);
    const fixes: ProblemFix[] = [];
    for (const replacement of finding.kind === 'misspelled' ? this.params.getNameSuggestions(finding.word) : finding.replacements) {
      const newName = replaceNameWord(name, finding, replacement);
      if (newName !== null) {
        fixes.push({ label: `Rename to ${newName}`, run: () => this.move(path, parentPath ? `${parentPath}/${newName}` : newName) });
      }
    }
    fixes.push({ label: `Add ${finding.word} to accepted words`, run: () => this.params.addAcceptedWord(finding.word) });
    return fixes;
  }

  private getPathFixes(path: string, violation: PathCompatibilityViolation): ProblemFix[] {
    const file = this.params.app.vault.getAbstractFileByPath(path);
    if (!file) {
      return [];
    }
    switch (violation.type) {
      case PathCompatibilityViolationType.NameCollision: {
        // Which of the colliding names to keep is the user's choice, so a collision is only reported.
        return [];
      }
      case PathCompatibilityViolationType.UnicodeNotNormalized: {
        return [{
          label: 'Store the name in Unicode NFC',
          run: async (): Promise<void> => {
            if (await this.params.normalizeUnicodeName(file) === UnicodeNormalizationOutcome.Collision) {
              throw new Error(`Cannot store ${path} in Unicode NFC: its folder on disk already holds that spelling as a separate entry. Rename or remove one of them.`);
            }
          }
        }];
      }
      default: {
        break;
      }
    }
    const parentPath = getParentPath(path);
    const newName = repairItemName(file, this.params.getPathRepairScope());
    // No name survives the repair, or the platforms that object have been turned off since the check.
    return newName === null || newName === file.name ? [] : [{ label: `Rename to ${newName}`, run: () => this.move(path, parentPath ? `${parentPath}/${newName}` : newName) }];
  }

  private getSyntaxFixes(path: string, issue: SyntaxIssue): ProblemFix[] {
    const { fix } = issue;
    if (!fix) {
      return [];
    }
    return [{
      label: fix.label,
      run: async (): Promise<void> => {
        const file = this.params.app.vault.getFileByPath(path);
        const before = file ? await readSafe(this.params.app, file) : null;
        // Re-check at click time: the fix applies only to the text it was computed from.
        const current = before === null ? undefined : findSyntaxIssues(before).find((candidate) => candidate.code === issue.code && candidate.fix?.offset === fix.offset && candidate.fix.insert === fix.insert);
        if (before === null || !current) {
          throw new Error('The note changed since the problem was found. Open quick fixes again.');
        }
        await this.commit([{ after: applySyntaxFix(before, fix), before, path }]);
      }
    }];
  }

  /**
  Whether a link problem still holds on disk; a stale one is reported to {@link ProblemFixesConstructorParams.onStaleProblem}.
  */
  private async isCurrent(problem: LinkProblem): Promise<boolean> {
    const { verifyLinkProblem } = this.params;
    if (!verifyLinkProblem || !LINK_ROW_KINDS.has(problem.row.kind)) {
      return true;
    }
    const verdict = await verifyLinkProblem(problem);
    if (verdict === 'current') {
      return true;
    }
    this.params.onStaleProblem?.(problem, verdict);
    return false;
  }

  /**
  The given problems without the link problems the disk contradicts.
  */
  private async keepCurrent(problems: readonly LinkProblem[]): Promise<LinkProblem[]> {
    const current: LinkProblem[] = [];
    for (const problem of problems) {
      const isLinkProblem = !problem.syntax && !problem.pathViolation && !problem.nameSpelling && !problem.misplacedAttachment && problem.missingCommunityPluginId === undefined && !problem.externalUrl && !problem.html && !problem.schemaViolation;
      if (!isLinkProblem || await this.isCurrent(problem)) {
        current.push(problem);
      }
    }
    return current;
  }

  /**
  Renames through the file manager, so Obsidian updates every link to the file, and offers to rename it back.
  */
  private async move(oldPath: string, newPath: string): Promise<void> {
    const { app } = this.params;
    const file = app.vault.getAbstractFileByPath(oldPath);
    if (!file) {
      throw new Error('The file changed since the problem was found. Open quick fixes again.');
    }
    if (app.vault.getAbstractFileByPath(newPath)) {
      throw new Error(`Cannot move to ${newPath}: it already exists.`);
    }
    const parentPath = getParentPath(newPath);
    if (parentPath) {
      await createFolderSafe(app, parentPath);
    }
    await app.fileManager.renameFile(file, newPath);
    this.params.notify(`Moved ${oldPath} to ${newPath}`, async () => {
      const moved = app.vault.getAbstractFileByPath(newPath);
      if (!moved || app.vault.getAbstractFileByPath(oldPath)) {
        throw new Error('Cannot undo: the file has moved again, or its old path is taken.');
      }
      await app.fileManager.renameFile(moved, oldPath);
    });
  }

  /**
  The move of every misplaced attachment whose problems all name one destination, free now and taken by no other move.
  */
  private async planAttachmentMoves(problems: readonly LinkProblem[]): Promise<Pick<UnambiguousFixPlan, 'fixes' | 'moves'>> {
    const { app } = this.params;
    const problemsByAttachment = new Map<string, LinkProblem[]>();
    for (const problem of problems) {
      const attachmentPath = ensureNonNullable(problem.misplacedAttachment).attachmentPath;
      const group = problemsByAttachment.get(attachmentPath) ?? [];
      group.push(problem);
      problemsByAttachment.set(attachmentPath, group);
    }
    const candidates: MoveCandidate[] = [];
    for (const [attachmentPath, group] of problemsByAttachment) {
      const attachmentFile = app.vault.getFileByPath(attachmentPath);
      if (!attachmentFile) {
        continue;
      }
      const folders = new Set<string>();
      let isPlaced = false;
      for (const notePath of new Set(group.map((problem) => problem.row.sourcePath))) {
        // The proper folder is asked again now, so a setting changed since the check is honoured.
        const placement = await getAttachmentPlacement({ app, attachmentFile, notePath, shouldAcceptSubfolders: this.params.shouldAcceptAttachmentSubfolders?.() ?? false });
        isPlaced ||= placement.isInProperFolder;
        folders.add(placement.properAttachmentFolderPath);
      }
      const [folder] = folders;
      if (isPlaced || folders.size !== 1 || folder === undefined) {
        continue;
      }
      const newPath = folder === '/' ? attachmentFile.name : `${folder}/${attachmentFile.name}`;
      if (app.vault.getAbstractFileByPath(newPath)) {
        continue;
      }
      candidates.push({ label: `Move ${attachmentFile.name} to ${folder}`, move: { newPath, oldPath: attachmentPath }, problems: group });
    }
    const destinationCounts = new Map<string, number>();
    for (const candidate of candidates) {
      destinationCounts.set(candidate.move.newPath, (destinationCounts.get(candidate.move.newPath) ?? 0) + 1);
    }
    // Two attachments of one name bound for one folder: which keeps the name is the user's choice.
    const chosen = candidates.filter((candidate) => destinationCounts.get(candidate.move.newPath) === 1);
    return {
      fixes: chosen.flatMap((candidate) => candidate.problems.map((problem) => ({ label: candidate.label, problem }))),
      moves: chosen.map((candidate) => candidate.move)
    };
  }

  /**
  The links to missing files that have exactly one candidate, found in one pass over the vault.
  */
  private async planMissingFileFixes(problems: readonly LinkProblem[]): Promise<FixIntent[]> {
    if (problems.length === 0) {
      return [];
    }
    const { app } = this.params;
    const gitRenames = await this.getGitRenames();
    addCausalRenames(gitRenames, problems);
    const paths = [...new Set(problems.map((problem) => ensureNonNullable(getMissingPath(problem.row))))];
    const candidatesByPath = new BrokenLinkCandidateFinder(new MissingTargetClassifier(app, this.params.getFolderNoteFileNames).collectSnapshot(gitRenames)).findAll(paths);
    const intents: FixIntent[] = [];
    for (const problem of problems) {
      const candidates = ensureNonNullable(candidatesByPath.get(ensureNonNullable(getMissingPath(problem.row))));
      const [candidate] = candidates;
      if (candidates.length !== 1 || !candidate || candidate.evidence.every((evidence) => evidence.kind === BrokenLinkEvidenceKind.NearMiss)) {
        continue;
      }
      const { subpath } = parseLinktext(decodeLink(problem.row.link));
      const file = ensureNonNullable(app.vault.getFileByPath(candidate.path));
      // A fragment the candidate does not hold would trade one broken link for another.
      if (subpath && !resolveSubpath(app.metadataCache.getFileCache(file) ?? {}, subpath)) {
        continue;
      }
      intents.push({ kind: 'retarget', label: `Use ${candidate.path}${subpath} — ${candidate.evidence.map((evidence) => evidence.description).join(' ')}`, problem, target: { path: candidate.path, subpath } });
    }
    return intents;
  }

  /**
  The items whose stored name is to be stored in Unicode NFC: one per path whose item is still in the vault, outermost
  first, so a folder is stored before what it holds.
  */
  private planNormalizations(problems: readonly LinkProblem[]): Pick<UnambiguousFixPlan, 'fixes' | 'normalizations'> {
    const problemsByPath = new Map<string, LinkProblem[]>();
    for (const problem of problems) {
      const path = problem.row.sourcePath;
      if (!this.params.app.vault.getAbstractFileByPath(path)) {
        continue;
      }
      const group = problemsByPath.get(path) ?? [];
      group.push(problem);
      problemsByPath.set(path, group);
    }
    const normalizations = [...problemsByPath.keys()].sort((left, right) => left.localeCompare(right));
    return {
      fixes: normalizations.flatMap((path) => ensureNonNullable(problemsByPath.get(path)).map((problem) => ({ label: 'Store the name in Unicode NFC', problem }))),
      normalizations
    };
  }

  /**
  The enabled community plugin ids still missing their plugin, one per id.
  */
  private planPluginRemovals(problems: readonly LinkProblem[]): Pick<UnambiguousFixPlan, 'fixes' | 'pluginRemovals'> {
    const problemsById = new Map<string, LinkProblem[]>();
    for (const problem of problems) {
      const id = ensureNonNullable(problem.missingCommunityPluginId);
      if (!isMissingCommunityPlugin(this.params.app, id)) {
        continue;
      }
      const group = problemsById.get(id) ?? [];
      group.push(problem);
      problemsById.set(id, group);
    }
    const pluginRemovals = [...problemsById.keys()];
    return {
      fixes: pluginRemovals.flatMap((id) => ensureNonNullable(problemsById.get(id)).map((problem) => ({ label: `Remove ${id} from the enabled community plugins`, problem }))),
      pluginRemovals
    };
  }

  /**
  The rename of every item whose repaired name differs, is free now and is taken by no other rename, deepest first.
  */
  private planRenames(problems: readonly LinkProblem[]): Pick<UnambiguousFixPlan, 'fixes' | 'renames'> {
    const { app } = this.params;
    const problemsByPath = new Map<string, LinkProblem[]>();
    for (const problem of problems) {
      const path = problem.row.sourcePath;
      const group = problemsByPath.get(path) ?? [];
      group.push(problem);
      problemsByPath.set(path, group);
    }
    const scope = this.params.getPathRepairScope();
    const candidates: MoveCandidate[] = [];
    for (const [path, group] of problemsByPath) {
      const file = app.vault.getAbstractFileByPath(path);
      // The rules are asked again now, so a platform turned off since the check is honoured.
      const newName = file && repairItemName(file, scope);
      if (!file || newName === null || newName === file.name) {
        continue;
      }
      const parentPath = getParentPath(path);
      const newPath = parentPath ? `${parentPath}/${newName}` : newName;
      if (app.vault.getAbstractFileByPath(newPath)) {
        continue;
      }
      candidates.push({ label: `Rename to ${newName}`, move: { newPath, oldPath: path }, problems: group });
    }
    const destinationCounts = new Map<string, number>();
    for (const candidate of candidates) {
      destinationCounts.set(candidate.move.newPath, (destinationCounts.get(candidate.move.newPath) ?? 0) + 1);
    }
    // Two names repaired to one: which keeps it is the user's choice.
    const chosen = candidates
      .filter((candidate) => destinationCounts.get(candidate.move.newPath) === 1)
      .sort((left, right) => getPathDepth(right.move.oldPath) - getPathDepth(left.move.oldPath) || left.move.oldPath.localeCompare(right.move.oldPath));
    return {
      fixes: chosen.flatMap((candidate) => candidate.problems.map((problem) => ({ label: candidate.label, problem }))),
      renames: chosen.map((candidate) => candidate.move)
    };
  }

  /**
  Replaces one written address, only if the note still holds it where the check found it.
  */
  private async replaceUrl(row: LinkRow, url: string, replacement: string): Promise<void> {
    const offset = row.position?.start.offset ?? -1;
    const file = this.params.app.vault.getFileByPath(row.sourcePath);
    const before = file ? await readSafe(this.params.app, file) : null;
    if (before?.slice(offset, offset + url.length) !== url) {
      throw new Error('The note changed since the problem was found. Open quick fixes again.');
    }
    await this.commit([{ after: before.slice(0, offset) + replacement + before.slice(offset + url.length), before, path: row.sourcePath }]);
  }

  private async retarget(rows: readonly LinkRow[], path: string, subpath: string): Promise<void> {
    const file = this.params.app.vault.getFileByPath(path);
    if (!file || (subpath && !resolveSubpath(this.params.app.metadataCache.getFileCache(file) ?? {}, subpath))) {
      throw new Error('The selected target no longer exists.');
    }
    await this.rewrite(rows, { path, subpath });
  }

  private async rewrite(rows: readonly LinkRow[], target?: FixTarget): Promise<void> {
    const { app } = this.params;
    const edits: RepairFileEdit[] = [];
    for (const path of new Set(rows.map((row) => row.sourcePath))) {
      const file = ensureNonNullable(app.vault.getFileByPath(path));
      const before = ensureNonNullable(await readSafe(app, file));
      const selections = rows.filter((row) => row.sourcePath === path).map((row): RowSelection => ({ row, ...(target && { target }) }));
      const after = await this.rewriteContent(file, before, selections);
      if (after !== before) {
        edits.push({ after, before, path });
      }
    }
    if (edits.length === 0) {
      throw new Error('This problem changed. Refresh the Problems view and try again.');
    }
    await this.commit(edits);
  }

  /**
  Rewrites the selected links of one note, each to its own target, or removes those with no target, keeping the text.

  @param file - The note.
  @param before - Its current content.
  @param selections - Its rows to rewrite.
  @param onMatched - Told about each selection whose link was found in the content.
  @returns The rewritten content.
  */
  private async rewriteContent(file: TFile, before: string, selections: readonly RowSelection[], onMatched?: (selection: RowSelection) => void): Promise<string> {
    const { app } = this.params;
    // Refuse a stale UI row rather than editing a neighboring link after the user types.
    const originalCache = await parseMetadata(app, before);
    const definitionSelections = new Map<number, RowSelection>();
    for (const definition of originalCache.referenceLinks ?? []) {
      const selection = selections.find(({ row }) => row.kind === 'reference' && row.link === definition.link && row.position?.start.offset === definition.position.start.offset);
      if (selection) {
        definitionSelections.set(definition.position.start.offset, selection);
      }
    }
    // Body links and definitions are rewritten in one pass against the same metadata, so offsets stay consistent.
    let after = await editReferencesInContent({
      app,
      content: before,
      referenceConverter: (reference) => {
        const selection = selections.find(({ row }) => isMatchingReference(row, reference));
        if (!selection) {
          return;
        }
        onMatched?.(selection);
        const { target } = selection;
        const parsed = parseLink(reference.original);
        return target ? generateMarkdownLink({ app, originalLink: reference.original, sourcePathOrFile: file, subpath: target.subpath, targetPathOrFile: target.path, ...(parsed?.alias !== undefined && { alias: parsed.alias }) }) : parsed?.alias ?? reference.link;
      },
      referenceDefinitionConverter: (definition) => {
        const selection = definitionSelections.get(definition.position.start.offset);
        if (selection?.row.link !== definition.link || !selection.target) {
          return;
        }
        onMatched?.(selection);
        const generated = generateMarkdownLink({
          alias: 'reference',
          app,
          linkSyntax: LinkSyntax.Markdown,
          originalLink: `[reference](<${definition.link}>)`,
          sourcePathOrFile: file,
          subpath: selection.target.subpath,
          targetPathOrFile: selection.target.path
        });
        return encodeUrl(ensureNonNullable(parseLink(generated)).url, true);
      }
    });
    const removed = (originalCache.referenceLinks ?? []).filter((definition) => {
      const selection = definitionSelections.get(definition.position.start.offset);
      return selection?.row.link === definition.link && !selection.target;
    });
    for (const reference of removed) {
      onMatched?.(ensureNonNullable(definitionSelections.get(reference.position.start.offset)));
      after = removeReference(after, reference);
    }
    return after;
  }

  /**
  Renames the moved attachments back, last first, skipping any that moved again or whose old path is taken.
  */
  private async undoMoves(moved: readonly PlannedMove[]): Promise<void> {
    const { app } = this.params;
    const refused: string[] = [];
    for (const move of [...moved].reverse()) {
      const file = app.vault.getAbstractFileByPath(move.newPath);
      if (!file || app.vault.getAbstractFileByPath(move.oldPath)) {
        refused.push(move.newPath);
        continue;
      }
      await app.fileManager.renameFile(file, move.oldPath);
    }
    if (refused.length > 0) {
      throw new Error(`Cannot undo the move of ${refused.join(', ')}: each has moved again, or its old path is taken.`);
    }
  }

  /**
  Adds the removed ids back to the enabled list, skipping any enabled or installed since.
  */
  private async undoPluginRemovals(ids: readonly string[]): Promise<void> {
    const { plugins } = this.params.app;
    const refused = ids.filter((id) => plugins.enabledPlugins.has(id) || Object.hasOwn(plugins.manifests, id));
    const restored = ids.filter((id) => !refused.includes(id));
    if (restored.length > 0) {
      for (const id of restored) {
        plugins.enabledPlugins.add(id);
      }
      await plugins.saveConfig();
      plugins.trigger('changed');
    }
    if (refused.length > 0) {
      throw new Error(`Cannot undo the removal of ${refused.join(', ')}: each has been enabled or installed since.`);
    }
  }
}

/**
Where a plan writes, for its notices: `in 2 note(s)`, `by moving 3 attachment(s)`, `by renaming 1 item(s)`, `by storing
4 name(s) in Unicode NFC`, `by removing 2 id(s) from the enabled community plugins`, or several of them joined by `and`.
*/
export function describePlanExtent(plan: Omit<UnambiguousFixPlan, 'fixes'>): string {
  const parts: string[] = [];
  if (plan.edits.length > 0 || isEmptyPlan(plan)) {
    parts.push(`in ${String(plan.edits.length)} note(s)`);
  }
  if (plan.moves.length > 0) {
    parts.push(`by moving ${String(plan.moves.length)} attachment(s)`);
  }
  if (plan.renames.length > 0) {
    parts.push(`by renaming ${String(plan.renames.length)} item(s)`);
  }
  if (plan.normalizations.length > 0) {
    parts.push(`by storing ${String(plan.normalizations.length)} name(s) in Unicode NFC`);
  }
  if (plan.pluginRemovals.length > 0) {
    parts.push(`by removing ${String(plan.pluginRemovals.length)} id(s) from the enabled community plugins`);
  }
  return parts.join(' and ');
}

/**
Whether a plan writes nothing.
*/
export function isEmptyPlan(plan: Omit<UnambiguousFixPlan, 'fixes'>): boolean {
  return plan.edits.length === 0 && plan.moves.length === 0 && plan.renames.length === 0 && plan.normalizations.length === 0 && plan.pluginRemovals.length === 0;
}

/**
Adds the renames that broke the given links to the git renames, as the strongest evidence; two different renames of
one path cancel out, leaving neither.
*/
function addCausalRenames(gitRenames: Map<string, GitRename>, problems: readonly LinkProblem[]): void {
  const causalRenames = new Map<string, null | string>();
  for (const problem of problems) {
    for (const change of getCauseChanges(problem)) {
      if (!(change.kind === 'rename' && change.oldPath)) {
        continue;
      }

      const known = causalRenames.get(change.oldPath);
      causalRenames.set(change.oldPath, known === undefined || known === change.path ? change.path : null);
    }
  }
  for (const [oldPath, newPath] of causalRenames) {
    if (newPath === null) {
      gitRenames.delete(oldPath);
    } else {
      gitRenames.set(oldPath, { commit: 'the change that broke this link', newPath });
    }
  }
}

/**
Applies the planned syntax fixes to text that other fixes may already have edited.

Each fix is found again in the current text, by its check, its insertion and its line, so offsets shifted by a link
rewrite or an earlier insertion never misplace it; a fix no longer found is skipped.
*/
function applySyntaxFixes(content: string, intents: readonly SyntaxIntent[], applied: Set<FixIntent>): string {
  let result = content;
  for (const intent of intents) {
    const fix = findSyntaxIssues(result).find((issue) => issue.code === intent.issue.code && issue.fix?.insert === intent.fix.insert && issue.position.start.line === intent.issue.position.start.line)?.fix;
    if (!fix) {
      continue;
    }
    result = applySyntaxFix(result, fix);
    applied.add(intent);
  }
  return result;
}

function getCauseChanges(problem: LinkProblem): readonly LinkChange[] {
  if (!problem.cause) {
    return [];
  }
  return problem.cause.kind === 'batch' ? problem.cause.changes ?? [] : [problem.cause];
}

function getHostName(url: string): null | string {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

function getParentPath(path: string): string {
  return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
}

function getPathDepth(path: string): number {
  return path.split('/').length;
}

/**
Where a row starts in its note; a frontmatter link has no range and counts as the start.
*/
function getRowOffset(row: LinkRow): number {
  return row.position?.start.offset ?? 0;
}

function isMatchingReference(row: LinkRow, reference: Reference): boolean {
  return row.kind !== 'reference' && row.link === reference.link && (isReferenceCache(reference) ? row.position?.start.offset === reference.position.start.offset : 'key' in reference && row.key === reference.key);
}

function isMissingCommunityPlugin(app: App, id: string): boolean {
  return app.plugins.enabledPlugins.has(id) && !Object.hasOwn(app.plugins.manifests, id);
}
