import type {
  App,
  TFile
} from 'obsidian';

import {
  editReferencesInContent,
  generateMarkdownLink,
  LinkSyntax
} from '@mnaoumov/obsidian-lib/link';
import { parseLink } from '@mnaoumov/obsidian-lib/parse-link';
import { readSafe } from '@mnaoumov/obsidian-lib/vault';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { encodeUrl } from '@mnaoumov/typescript-lib/url';
import { parseLinktext } from 'obsidian';

import type { RepairFileEdit } from './auto-repair-component.ts';
import type { BlockIdRename } from './readable-block-id.ts';

import {
  countBlockIds,
  renameBlockIdsInContent
} from './auto-repair.ts';
import { isValidBlockId } from './readable-block-id.ts';

/**
A content change made in the same step as the renames, such as writing a new block id; applied to a note after its
renames and link updates.
*/
export type BlockIdNoteTransform = (content: string) => string;

/**
The edits that rename block ids and every link to them, not yet written.
*/
export interface BlockIdRenamePlan {
  readonly edits: readonly RepairFileEdit[];
  readonly linkCount: number;
  readonly renames: readonly BlockIdRename[];
}

interface EditedLinks {
  readonly content: string;
  readonly linkCount: number;
}

interface RenamedLink {
  readonly subpath: string;
  readonly target: TFile;
}

/**
Refuses a list of renames as a whole, naming every entry at fault.
*/
export class BlockIdRenameError extends Error {
  public constructor(public readonly problems: readonly string[]) {
    super(`Cannot rename the block ids:\n${problems.join('\n')}`);
    this.name = 'BlockIdRenameError';
  }
}

/**
Reads a reviewed list of renames: a JSON array of `{ "note": "<vault path>", "oldId": "<id>", "newId": "<id>" }`, an
id written with or without its `^`. Every entry at fault is named in one {@link BlockIdRenameError}.
*/
export function parseBlockIdRenameList(json: string): BlockIdRename[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    // `JSON.parse` throws only a `SyntaxError`.
    throw new BlockIdRenameError([`The list is not valid JSON: ${(error as SyntaxError).message}`]);
  }
  if (!Array.isArray(parsed)) {
    throw new BlockIdRenameError(['The list must be a JSON array of { "note", "oldId", "newId" } entries.']);
  }
  const problems: string[] = [];
  const renames: BlockIdRename[] = [];
  for (const [index, entry] of (parsed as unknown[]).entries()) {
    const record = typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : {};
    const { newId, note, oldId } = record;
    if (typeof note !== 'string' || typeof oldId !== 'string' || typeof newId !== 'string') {
      problems.push(`Entry ${String(index + 1)}: "note", "oldId" and "newId" must all be text.`);
      continue;
    }
    renames.push({ newId: newId.replace(/^\^/u, ''), oldId: oldId.replace(/^\^/u, ''), path: note });
  }
  if (problems.length > 0) {
    throw new BlockIdRenameError(problems);
  }
  return renames;
}

/**
Plans renames of block ids as one set of compare-and-swap edits: each id where its note defines it, and every link to it
in every note that links that note, frontmatter and reference definitions included. The whole list is refused when any
entry is at fault: a note that is not in the vault, an id Obsidian would not accept, an old id the note does not define
exactly once, or a new id another block of the note already has.
*/
export async function planBlockIdRenames(
  app: App,
  renames: readonly BlockIdRename[],
  transforms: ReadonlyMap<string, BlockIdNoteTransform> = new Map()
): Promise<BlockIdRenamePlan> {
  const problems: string[] = [];
  const byPath = groupRenames(renames, problems);
  const contents = new Map<string, string>();
  for (const [path, newIds] of byPath) {
    const file = app.vault.getFileByPath(path);
    const content = file?.extension === 'md' ? await readSafe(app, file) : null;
    if (content === null) {
      problems.push(`${path}: no such note.`);
      continue;
    }
    contents.set(path, content);
    problems.push(...findNoteProblems(path, content, newIds));
  }
  if (problems.length > 0) {
    throw new BlockIdRenameError(problems);
  }

  const edits: RepairFileEdit[] = [];
  let linkCount = 0;
  for (const path of collectSourcePaths(app, byPath, transforms)) {
    const file = app.vault.getFileByPath(path);
    if (!file) {
      continue;
    }
    const before = contents.get(path) ?? await readSafe(app, file);
    if (before === null) {
      continue;
    }
    const edited = await editLinks(app, file, before, byPath);
    linkCount += edited.linkCount;
    let after = edited.content;
    const newIds = byPath.get(path);
    if (newIds) {
      after = renameBlockIdsInContent(after, newIds);
    }
    const transform = transforms.get(path);
    if (transform) {
      after = transform(after);
    }
    if (after !== before) {
      edits.push({ after, before, path });
    }
  }
  return { edits, linkCount, renames };
}

/**
The notes to edit: the renamed ones, the transformed ones, and every note that links a renamed one, found in one pass
over the resolved links, so it needs no index of this plugin and works in every check mode.
*/
function collectSourcePaths(
  app: App,
  byPath: ReadonlyMap<string, unknown>,
  transforms: ReadonlyMap<string, BlockIdNoteTransform>
): Set<string> {
  const sourcePaths = new Set([...byPath.keys(), ...transforms.keys()]);
  const targetPaths = [...byPath.keys()];
  for (const [sourcePath, targets] of Object.entries(app.metadataCache.resolvedLinks)) {
    if (sourcePath.endsWith('.md') && targetPaths.some((path) => Object.hasOwn(targets, path))) {
      sourcePaths.add(sourcePath);
    }
  }
  return sourcePaths;
}

async function editLinks(
  app: App,
  file: TFile,
  content: string,
  byPath: ReadonlyMap<string, ReadonlyMap<string, string>>
): Promise<EditedLinks> {
  const counter = { linkCount: 0 };
  const edited = await editReferencesInContent({
    app,
    content,
    referenceConverter: (reference) => {
      const renamed = findRenamedLink(app, file, reference.link, byPath);
      if (renamed === null) {
        return;
      }
      counter.linkCount++;
      const original = parseLink(reference.original);
      return generateMarkdownLink({
        app,
        isSingleSubpathAllowed: true,
        originalLink: reference.original,
        sourcePathOrFile: file,
        subpath: renamed.subpath,
        targetPathOrFile: renamed.target,
        ...(original?.alias !== undefined && { alias: original.alias })
      });
    },
    referenceDefinitionConverter: (definition) => {
      const renamed = findRenamedLink(app, file, definition.link, byPath);
      if (renamed === null) {
        return null;
      }
      counter.linkCount++;
      const generated = generateMarkdownLink({
        alias: 'reference',
        app,
        isSingleSubpathAllowed: true,
        linkSyntax: LinkSyntax.Markdown,
        originalLink: `[reference](<${definition.link}>)`,
        shouldUseAngleBrackets: false,
        sourcePathOrFile: file,
        subpath: renamed.subpath,
        targetPathOrFile: renamed.target
      });
      // A Markdown link generated here always parses.
      return encodeUrl(ensureNonNullable(parseLink(generated)).url, true);
    }
  });
  return { content: edited, linkCount: counter.linkCount };
}

function findNoteProblems(path: string, content: string, newIds: ReadonlyMap<string, string>): string[] {
  const problems: string[] = [];
  for (const [oldId, newId] of newIds) {
    const count = countBlockIds(content, oldId);
    if (count !== 1) {
      problems.push(`${path}: ^${oldId} is defined ${count === 0 ? 'nowhere' : `${String(count)} times`} in the note.`);
    }
    const isFreed = newIds.has(newId.toLowerCase());
    if (!isFreed && countBlockIds(content, newId) > 0) {
      problems.push(`${path}: ^${newId} is already the id of another block.`);
    }
  }
  return problems;
}

function findRenamedLink(app: App, source: TFile, link: string, byPath: ReadonlyMap<string, ReadonlyMap<string, string>>): null | RenamedLink {
  const target = resolveTarget(app, source, link);
  if (!target) {
    return null;
  }
  const newIds = byPath.get(target.path);
  if (!newIds) {
    return null;
  }
  const { subpath } = parseLinktext(safeDecode(link));
  if (!subpath.startsWith('#^')) {
    return null;
  }
  const newId = newIds.get(subpath.slice('#^'.length).toLowerCase());
  return newId === undefined ? null : { subpath: `#^${newId}`, target };
}

/**
Groups the renames by note, keyed by the old id in lowercase, and names each entry Obsidian would refuse or that clashes
with another entry of its note.
*/
function groupRenames(renames: readonly BlockIdRename[], problems: string[]): Map<string, Map<string, string>> {
  const byPath = new Map<string, Map<string, string>>();
  for (const rename of renames) {
    const label = `${rename.path}: ^${rename.oldId} → ^${rename.newId}`;
    if (!isValidBlockId(rename.oldId) || !isValidBlockId(rename.newId)) {
      problems.push(`${label}: a block id holds only Latin letters, digits and dashes.`);
      continue;
    }
    const newIds = byPath.get(rename.path) ?? new Map<string, string>();
    byPath.set(rename.path, newIds);
    if (newIds.has(rename.oldId.toLowerCase())) {
      problems.push(`${label}: ^${rename.oldId} is renamed twice.`);
      continue;
    }
    if ([...newIds.values()].some((id) => id.toLowerCase() === rename.newId.toLowerCase())) {
      problems.push(`${label}: ^${rename.newId} is given to two blocks.`);
      continue;
    }
    newIds.set(rename.oldId.toLowerCase(), rename.newId);
  }
  return byPath;
}

function resolveTarget(app: App, source: TFile, link: string): null | TFile {
  const { path } = parseLinktext(safeDecode(link));
  return path ? app.metadataCache.getFirstLinkpathDest(path, source.path) : source;
}

function safeDecode(link: string): string {
  try {
    return decodeURI(link);
  } catch {
    return link;
  }
}
