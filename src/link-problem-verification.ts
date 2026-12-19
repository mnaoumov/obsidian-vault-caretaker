import type {
  App,
  CachedMetadata,
  Pos,
  TFile
} from 'obsidian';

import { parseMetadata } from '@mnaoumov/obsidian-lib/metadata-cache';
import {
  normalizePath,
  parseLinktext,
  resolveSubpath
} from 'obsidian';

import type {
  LinkProblem,
  LinkRow
} from './link-model.ts';

import { decodeLink } from './missing-targets.ts';

/**
What reading a link problem's note and target again found.

1. `current`: the note on disk still holds the link, and its target is still missing.
2. `source-gone`: the note is gone from the vault or from the disk.
3. `link-changed`: the note no longer holds that link at that place.
4. `target-exists`: the target exists now, in Obsidian's index or on disk.
*/
export type LinkProblemVerdict = 'current' | 'link-changed' | 'source-gone' | 'target-exists';

/**
A reference of a cache with a place in the note's text.
*/
interface PositionedReference {
  readonly link: string;
  readonly position: Pos;
}

type PositionedRowKind = 'embed' | 'link' | 'reference';

const VERIFIED_ROW_KINDS = new Set<LinkRow['kind']>(['embed', 'frontmatter', 'link', 'reference']);

/**
The references of a cache that a row of each positioned kind comes from.
*/
const REFERENCE_READERS: Readonly<Record<PositionedRowKind, (cache: CachedMetadata) => readonly PositionedReference[] | undefined>> = {
  embed: (cache) => cache.embeds,
  link: (cache) => cache.links,
  reference: (cache) => cache.referenceLinks
};

/**
Labels of the stale verdicts, for a notice that says why a problem was skipped.
*/
export const STALE_VERDICT_LABELS: Readonly<Record<Exclude<LinkProblemVerdict, 'current'>, string>> = {
  'link-changed': 'the link changed',
  'source-gone': 'the note is gone',
  'target-exists': 'the target exists now'
};

/**
Reads a link problem's note from disk and resolves its target again, so a problem found while a batch of outside
changes was still arriving is not announced or fixed after the batch made it untrue.

Problems that are not about a link (syntax, HTML, paths and the rest) are `current`: their own checks read the text.

@param app - The app.
@param problem - The problem.
@returns What was found.
*/
export async function verifyLinkProblem(app: App, problem: LinkProblem): Promise<LinkProblemVerdict> {
  const { row } = problem;
  if (!VERIFIED_ROW_KINDS.has(row.kind)) {
    return 'current';
  }
  const file = app.vault.getFileByPath(row.sourcePath);
  if (!file) {
    return 'source-gone';
  }
  let text: string;
  try {
    if (!(await app.vault.adapter.exists(row.sourcePath))) {
      return 'source-gone';
    }
    text = await app.vault.adapter.read(row.sourcePath);
  } catch {
    return 'source-gone';
  }
  const cache = await parseMetadata(app, text);
  if (!isReferenceHeld(cache, row)) {
    return 'link-changed';
  }
  if (await isTargetFound(app, file, row)) {
    return 'target-exists';
  }
  return 'current';
}

/**
The vault paths a link path can name on disk: from the vault root and from the note's folder, each with `.md` added
when the path has no extension, as Obsidian resolves a note link.
*/
function getDiskCandidates(sourcePath: string, linkPath: string): readonly string[] {
  const folder = sourcePath.includes('/') ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : '';
  const bases = linkPath.startsWith('/') ? [linkPath.slice(1)] : [linkPath, folder ? `${folder}/${linkPath}` : linkPath];
  const hasExtension = /\.[^/.]+$/u.test(linkPath);
  const candidates = new Set<string>();
  for (const base of bases) {
    const resolved = resolveDotSegments(base);
    if (resolved === null) {
      continue;
    }
    candidates.add(normalizePath(resolved));
    if (!hasExtension) {
      candidates.add(normalizePath(`${resolved}.md`));
    }
  }
  return [...candidates];
}

function isReferenceHeld(cache: CachedMetadata, row: LinkRow): boolean {
  if (row.kind === 'frontmatter') {
    return (cache.frontmatterLinks ?? []).some((reference) => reference.link === row.link && reference.key === row.key);
  }
  // Only the verified kinds reach here, and frontmatter is handled above.
  const references = REFERENCE_READERS[row.kind as PositionedRowKind](cache) ?? [];
  return references.some((reference) => reference.link === row.link && reference.position.start.offset === row.position?.start.offset);
}

async function isTargetFound(app: App, sourceFile: TFile, row: LinkRow): Promise<boolean> {
  const { path, subpath } = parseLinktext(decodeLink(row.link));
  const destination = path ? app.metadataCache.getFirstLinkpathDest(path, row.sourcePath) : sourceFile;
  if (destination && app.vault.getFileByPath(destination.path)) {
    if (!subpath || destination.extension !== 'md') {
      return true;
    }
    const targetCache = app.metadataCache.getFileCache(destination);
    return Boolean(targetCache && resolveSubpath(targetCache, subpath));
  }
  // A link with no path names its own note, which the vault holds, so it never reaches here.
  // Obsidian's index may lag the disk after a burst of outside changes; a file on disk means the problem is not settled.
  for (const candidate of getDiskCandidates(row.sourcePath, path)) {
    try {
      if (await app.vault.adapter.exists(candidate)) {
        return true;
      }
    } catch {
      // An unreadable candidate proves nothing either way.
    }
  }
  return false;
}

function resolveDotSegments(path: string): null | string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') {
      continue;
    }
    if (part === '..') {
      if (parts.length === 0) {
        return null;
      }
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join('/');
}
