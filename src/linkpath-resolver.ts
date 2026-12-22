import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App,
  TFile
} from 'obsidian';

/**
The files of one name list whose lowercased path ends in one link path, ready for Obsidian's folder ranking.

Each file's path is `<prefix><link path>`, lowercased; a shorter prefix is a shorter path, so the ranking's winner
among the files starting with a folder is the one with the shortest such prefix, which is found by a few lookups.
*/
interface FolderRanking {
  /**
  Each prefix, mapped to the first file of the list that has it.
  */
  readonly byPrefix: ReadonlyMap<string, TFile>;
  /**
  Each prefix without its last character, mapped to the first file of the list whose prefix is one character longer.
  */
  readonly byPrefixWithoutLastCharacter: ReadonlyMap<string, TFile>;
  /**
  The files with their prefixes, shortest path first, in the list's order on a tie.
  */
  readonly entries: readonly FolderRankingEntry[];
}

interface FolderRankingEntry {
  readonly file: TFile;
  readonly prefix: string;
}

interface IndexedCandidate {
  readonly file: TFile;
  readonly lowercasedPath: string;
}

interface IndexedNameList {
  /**
  Each lowercased path, mapped to the first file of the list that has it.
  */
  readonly byLowercasedPath: ReadonlyMap<string, TFile>;
  /**
  Each file of the list with its lowercased path, in list order.
  */
  readonly candidates: readonly IndexedCandidate[];
  /**
  The {@link LinkpathResolver.invalidate} count the index was built at.
  */
  readonly generation: number;
  /**
  The folder ranking of each link path asked so far, built at its first use.
  */
  readonly rankings: Map<string, FolderRanking>;
}

/**
One of Obsidian's lists of the files sharing a lowercased name, indexed by lowercased path.
*/
interface RelativePathResolution {
  readonly folderPrefix: string;
  readonly lowercasedPath: string;
}

/**
The prefix Obsidian gives a path outside the vault; such a link is left to Obsidian.
*/
const EXTERNAL_PATH_PREFIX = 'file:';

/**
Resolves a link's path to a file exactly as Obsidian's `metadataCache.getFirstLinkpathDest` does, without its cost on a
vault where many files share a name.

Obsidian looks the link's name up in `uniqueFileLookup` and walks that list up to three times, lowercasing every path,
then sorts the paths that end in the link's path by length. On the 37,750-note benchmark vault, where 1,250 notes and
1,250 attachments share each name, that took about 2 ms a link: 21.4 s of a 28 s "Check the entire vault". This resolver
lowercases each such list once and indexes it by lowercased path, so a link that spells out a path is one lookup, and
a link ranked by folder is one pass over the lowercased paths with no sort.

It follows Obsidian's `getLinkpathDest` of 1.15.1 to 1.16.2 step by step: the name with its extension, else with `.md`;
a name that only one file has; a `./` or `../` path from the note's folder; a path from the vault root; then the
files whose lowercased path ends in the link's, those starting with the note's folder first, the shortest path first,
in the list's order on a tie (Obsidian's sort is stable). An empty path and a path outside the vault are asked of
Obsidian itself, and so is every link when `uniqueFileLookup` is not there.

The indexes hold until {@link LinkpathResolver.invalidate}, which the owner calls on every vault create, delete and
rename, the only events that change Obsidian's lists; a list whose length changed is indexed again regardless.
*/
export class LinkpathResolver {
  private readonly app: App;
  private generation = 0;
  private readonly indexes = new WeakMap<readonly TFile[], IndexedNameList>();

  public constructor(app: App) {
    this.app = app;
  }

  /**
  Drops every index, after a file was created, deleted or renamed.
  */
  public invalidate(): void {
    this.generation++;
  }

  /**
  The file a link's path resolves to from a note, as `metadataCache.getFirstLinkpathDest` answers it.

  @param linkpath - The link's path, without its subpath.
  @param sourcePath - The path of the note holding the link.
  @returns The file, or `null` when the link resolves to none.
  */
  public resolveLinkpath(linkpath: string, sourcePath: string): null | TFile {
    const lookup = this.getUniqueFileLookup();
    const isLeftToObsidian = !lookup || linkpath === '' || linkpath.startsWith(EXTERNAL_PATH_PREFIX) || sourcePath.startsWith(EXTERNAL_PATH_PREFIX);
    return isLeftToObsidian ? this.app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath) : this.resolve(lookup, linkpath, sourcePath);
  }

  private getIndex(files: readonly TFile[]): IndexedNameList {
    const cached = this.indexes.get(files);
    if (cached?.generation === this.generation && cached.candidates.length === files.length) {
      return cached;
    }
    const byLowercasedPath = new Map<string, TFile>();
    const candidates: IndexedCandidate[] = [];
    for (const file of files) {
      const lowercasedPath = file.path.toLowerCase();
      candidates.push({ file, lowercasedPath });
      if (!byLowercasedPath.has(lowercasedPath)) {
        byLowercasedPath.set(lowercasedPath, file);
      }
    }
    const index: IndexedNameList = { byLowercasedPath, candidates, generation: this.generation, rankings: new Map() };
    this.indexes.set(files, index);
    return index;
  }

  /**
  Obsidian's index of the vault's files by lowercased name, or `null` when this Obsidian has none.
  */
  private getUniqueFileLookup(): CustomArrayDict<TFile> | null {
    const { metadataCache } = this.app;
    // An unofficial member: asked with `in` first, so a build without it is answered by Obsidian rather than failing.
    return ('uniqueFileLookup' in metadataCache) ? metadataCache.uniqueFileLookup : null;
  }

  private resolve(lookup: CustomArrayDict<TFile>, linkpath: string, sourcePath: string): null | TFile {
    let lowercasedPath = linkpath.toLowerCase();
    let name = getName(lowercasedPath);
    let files = name.includes('.') ? lookup.get(name) : undefined;
    if (!files) {
      lowercasedPath = `${linkpath}.md`.toLowerCase();
      name = getName(lowercasedPath);
      files = lookup.get(name);
    }
    if (!files) {
      return null;
    }
    const [onlyFile] = files;
    if (name === lowercasedPath && files.length === 1 && onlyFile) {
      return onlyFile;
    }
    const index = this.getIndex(files);
    // Obsidian's prefix for the folder ranking: the note's folder, or the folder a relative path climbs to, with a slash.
    let folderPrefix = getParentPath(sourcePath).toLowerCase();
    if (lowercasedPath.startsWith('./') || lowercasedPath.startsWith('../')) {
      ({ folderPrefix, lowercasedPath } = resolveRelativePath(lowercasedPath, folderPrefix));
      const file = index.byLowercasedPath.get(lowercasedPath);
      if (file) {
        return file;
      }
    }
    if (lowercasedPath.startsWith('/')) {
      lowercasedPath = lowercasedPath.slice(1);
    }
    const file = index.byLowercasedPath.get(lowercasedPath);
    if (file) {
      return file;
    }
    if (linkpath.startsWith('/')) {
      return null;
    }
    return rankByFolder(index, lowercasedPath, folderPrefix);
  }
}

/**
The folder ranking of a link path in a name list, built at its first use.
*/
function getFolderRanking(index: IndexedNameList, lowercasedPath: string): FolderRanking {
  const cached = index.rankings.get(lowercasedPath);
  if (cached) {
    return cached;
  }
  const entries: FolderRankingEntry[] = [];
  const byPrefix = new Map<string, TFile>();
  const byPrefixWithoutLastCharacter = new Map<string, TFile>();
  for (const { file, lowercasedPath: candidatePath } of index.candidates) {
    if (!candidatePath.endsWith(lowercasedPath)) {
      continue;
    }
    const prefix = candidatePath.slice(0, candidatePath.length - lowercasedPath.length);
    entries.push({ file, prefix });
    if (!byPrefix.has(prefix)) {
      byPrefix.set(prefix, file);
    }
    const shorterPrefix = prefix.slice(0, -1);
    if (prefix !== '' && !byPrefixWithoutLastCharacter.has(shorterPrefix)) {
      byPrefixWithoutLastCharacter.set(shorterPrefix, file);
    }
  }
  // Stable, so a tie keeps the list's order, as Obsidian's sort does.
  entries.sort((left, right) => left.file.path.length - right.file.path.length);
  const ranking: FolderRanking = { byPrefix, byPrefixWithoutLastCharacter, entries };
  index.rankings.set(lowercasedPath, ranking);
  return ranking;
}

function getName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function getParentPath(path: string): string {
  const slashIndex = path.lastIndexOf('/');
  return slashIndex === -1 ? '' : path.slice(0, slashIndex);
}

/**
Obsidian's last step: of the files whose lowercased path ends in the link's, the first by path length among those
starting with the folder prefix, else among the rest; a stable sort, so the list's order breaks a tie.

A file starting with the folder prefix whose path is no longer than `<folder prefix>/<link path>` has a prefix that is
the folder prefix cut short where the link path starts with the rest of it, the folder prefix itself, or the folder
prefix and one more character: those are looked up, shortest first. Only when none exists are the files walked.
*/
function rankByFolder(index: IndexedNameList, lowercasedPath: string, folderPrefix: string): null | TFile {
  const ranking = getFolderRanking(index, lowercasedPath);
  for (let length = 0; length < folderPrefix.length; length++) {
    if (!lowercasedPath.startsWith(folderPrefix.slice(length))) {
      continue;
    }

    const file = ranking.byPrefix.get(folderPrefix.slice(0, length));
    if (file) {
      return file;
    }
  }
  const file = ranking.byPrefix.get(folderPrefix) ?? ranking.byPrefixWithoutLastCharacter.get(folderPrefix);
  if (file) {
    return file;
  }
  for (const entry of ranking.entries) {
    if (entry.prefix.startsWith(folderPrefix)) {
      return entry.file;
    }
  }
  return ranking.entries[0]?.file ?? null;
}

/**
A `./` or `../` path from the note's folder, as Obsidian joins it: the folder it climbs to, with a slash unless it is the
vault root, and the path from the vault root.
*/
function resolveRelativePath(lowercasedPath: string, folderPath: string): RelativePathResolution {
  let path = lowercasedPath;
  let folderPrefix = folderPath;
  if (path.startsWith('./../')) {
    path = path.slice('./'.length);
  }
  if (path.startsWith('./')) {
    path = path.slice('./'.length);
  } else {
    while (path.startsWith('../')) {
      path = path.slice('../'.length);
      folderPrefix = getParentPath(folderPrefix);
    }
  }
  if (folderPrefix !== '') {
    folderPrefix += '/';
  }
  return { folderPrefix, lowercasedPath: folderPrefix + path };
}
