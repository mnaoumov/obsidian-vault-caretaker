import type {
  App,
  FrontMatterCache
} from 'obsidian';

import {
  normalizePath,
  parseFrontMatterAliases,
  parseLinktext
} from 'obsidian';

import type {
  BrokenLinkCandidateFinderConstructorParams,
  GitRename
} from './broken-link-candidates.ts';
import type {
  LinkProblem,
  LinkRow
} from './link-model.ts';

import { BrokenLinkCandidateFinder } from './broken-link-candidates.ts';

/**
The file names a folder note is stored under, which say nothing about which note it is.
*/
export const FOLDER_NOTE_FILE_NAMES: readonly string[] = ['!.md', 'index.md'];

/**
The row kinds that are references, as opposed to findings about text, names or placement.
*/
export const LINK_ROW_KINDS: ReadonlySet<LinkRow['kind']> = new Set<LinkRow['kind']>(['embed', 'frontmatter', 'link', 'reference']);

/**
What a link to a file that does not exist most likely is.

A near miss has a candidate file the link probably meant: a typo, a rename, a moved note. A planned note has none,
so it is most likely a note not written yet, which a vault of intentional unresolved links holds by the hundred.
*/
export type MissingTargetClass = 'near-miss' | 'planned';

/**
The labels the Problems view shows for each class.
*/
export const MISSING_TARGET_CLASS_LABELS: Readonly<Record<MissingTargetClass, string>> = {
  'near-miss': 'Near miss',
  'planned': 'Planned note'
};

/**
Classifies the missing files links lead to, keeping each answer until the vault changes in a way that can
change it: a file created, deleted or renamed, or a note's aliases or title edited.

Git renames are deliberately left out: they load only when the user asks for fixes, and a link with git evidence
still has a near-miss candidate when its new name is close, so the split stays useful without them.
*/
export class MissingTargetClassifier {
  private classes = new Map<string, MissingTargetClass>();
  /**
  Whether the vault changed since the answers were found, so the next {@link classify} finds every one again.
  */
  private isOutdated = false;
  /**
  Each note's aliases and title as last indexed, so an edit elsewhere in a note keeps the cache.
  */
  private nameSignatures = new Map<string, string>();

  /**
  @param getFolderNoteFileNames - The file names a folder note is stored under, read for every snapshot.
  */
  public constructor(private readonly app: App, private readonly getFolderNoteFileNames: () => readonly string[] = (): readonly string[] => FOLDER_NOTE_FILE_NAMES) {}

  /**
  Classifies the missing paths that have no answer yet, or every one when the answers are outdated, in small steps: it
  indexes every file of the vault and compares each missing name with every name in it, which takes seconds on a large
  vault. Outdated answers stay until the last step, and a change of the vault meanwhile leaves the new ones outdated.
  */
  public *classify(missingPaths: Iterable<string>): Generator<void, void> {
    const isOutdated = this.isOutdated;
    this.isOutdated = false;
    let isFinished = false;
    try {
      const classes = isOutdated ? new Map<string, MissingTargetClass>() : this.classes;
      const unknownPaths = [...missingPaths].filter((path) => !classes.has(path));
      if (unknownPaths.length > 0) {
        const { filePaths, ...snapshot } = yield* this.collectSnapshotInSteps(new Map());
        const finder = new BrokenLinkCandidateFinder({ ...snapshot, filePaths: [] });
        for (const filePath of filePaths) {
          finder.addFile(filePath);
          yield;
        }
        for (const [path, candidates] of finder.findEach(unknownPaths)) {
          classes.set(path, candidates.length > 0 ? 'near-miss' : 'planned');
          yield;
        }
      }
      this.classes = classes;
      isFinished = true;
    } finally {
      if (!isFinished) {
        this.isOutdated ||= isOutdated;
      }
    }
  }

  /**
  Builds the finder's vault snapshot, and records each note's aliases and title for {@link onMetadataChanged}.
  */
  public collectSnapshot(gitRenames: ReadonlyMap<string, GitRename>): BrokenLinkCandidateFinderConstructorParams {
    const steps = this.collectSnapshotInSteps(gitRenames);
    let step = steps.next();
    while (!step.done) {
      step = steps.next();
    }
    return step.value;
  }

  /**
  Returns the class already found for a missing path, an outdated one included, or `null` when there is none.
  */
  public getClass(missingPath: string): MissingTargetClass | null {
    return this.classes.get(missingPath) ?? null;
  }

  /**
  Says whether a missing path has no answer yet.
  */
  public hasUnknown(missingPaths: ReadonlySet<string>): boolean {
    for (const path of missingPaths) {
      if (!this.classes.has(path)) {
        return true;
      }
    }
    return false;
  }

  /**
  Marks every answer outdated, after a file is created, deleted or renamed.
  */
  public invalidate(): void {
    this.isOutdated = true;
  }

  /**
  Says whether {@link classify} would find anything new for these missing paths.
  */
  public needsClassifying(missingPaths: ReadonlySet<string>): boolean {
    return missingPaths.size > 0 && (this.isOutdated || this.hasUnknown(missingPaths));
  }

  /**
  Marks every answer outdated when a note's aliases or title changed, and keeps them after any other edit.

  @returns Whether the aliases or the title changed.
  */
  public onMetadataChanged(path: string, frontmatter: FrontMatterCache | undefined): boolean {
    const signature = getNameSignature(parseFrontMatterAliases(frontmatter) ?? [], getTitle(frontmatter));
    if (signature === (this.nameSignatures.get(path) ?? '')) {
      return false;
    }
    this.nameSignatures.set(path, signature);
    this.invalidate();
    return true;
  }

  private *collectSnapshotInSteps(gitRenames: ReadonlyMap<string, GitRename>): Generator<void, BrokenLinkCandidateFinderConstructorParams> {
    const nameSignatures = new Map<string, string>();
    const aliasesByPath = new Map<string, readonly string[]>();
    const titlesByPath = new Map<string, string>();
    for (const note of this.app.vault.getMarkdownFiles()) {
      const frontmatter = this.app.metadataCache.getFileCache(note)?.frontmatter;
      const aliases = parseFrontMatterAliases(frontmatter) ?? [];
      const title = getTitle(frontmatter);
      if (aliases.length > 0) {
        aliasesByPath.set(note.path, aliases);
      }
      if (title !== null) {
        titlesByPath.set(note.path, title);
      }
      const signature = getNameSignature(aliases, title);
      if (signature) {
        nameSignatures.set(note.path, signature);
      }
      yield;
    }
    this.nameSignatures = nameSignatures;
    const filePaths = this.app.vault.getFiles().map((file) => file.path);
    yield;
    return { aliasesByPath, filePaths, folderNoteFileNames: this.getFolderNoteFileNames(), gitRenames, titlesByPath };
  }
}

/**
Decodes a link's percent-encoding, keeping the text as it is when it is not valid encoding.
*/
export function decodeLink(link: string): string {
  try {
    return decodeURI(link);
  } catch {
    return link;
  }
}

/**
The vault path a problem's link leads to when it is a link to a file that does not exist; `null` for every other
problem, including a link whose file exists and only its heading or block is missing.
*/
export function getMissingFilePath(problem: LinkProblem): null | string {
  const { row } = problem;
  const isMissingFile = LINK_ROW_KINDS.has(row.kind) && row.targetPath === null && !problem.misplacedAttachment;
  return isMissingFile ? getMissingPath(row) : null;
}

/**
The vault path a link's text names, resolved against its source note when it is relative, with `.md` added when it
has no extension; `null` when the text names no valid vault path.
*/
export function getMissingPath(row: LinkRow): null | string {
  const { path } = parseLinktext(decodeLink(row.link));
  if (!path || /[:*?"<>|\p{Cc}]/u.test(path)) {
    return null;
  }
  const base = path.startsWith('./') || path.startsWith('../') ? row.sourcePath.slice(0, row.sourcePath.lastIndexOf('/') + 1) : '';
  const parts: string[] = [];
  for (const part of (base + path).split('/')) {
    if (part === '..') {
      if (parts.length === 0) {
        return null;
      }
      parts.pop();
    } else if (part && part !== '.') {
      parts.push(part);
    }
  }
  const result = normalizePath(parts.join('/'));
  return /\.[^/]+$/u.test(result) ? result : `${result}.md`;
}

function getNameSignature(aliases: readonly string[], title: null | string): string {
  return aliases.length === 0 && title === null ? '' : JSON.stringify([aliases, title]);
}

function getTitle(frontmatter: FrontMatterCache | undefined): null | string {
  const title: unknown = frontmatter?.['title'];
  return typeof title === 'string' ? title : null;
}
