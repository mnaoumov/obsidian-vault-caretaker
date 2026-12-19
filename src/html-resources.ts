/**
@file

Finds HTML resource tags (`<img>`, `<audio>`, `<video>`, `<source>`) whose `src` points at a vault file that does not
exist, resolved as Obsidian's reading view resolves it.
*/

import type {
  App,
  TFile
} from 'obsidian';

import {
  getHtmlResourceLinkpath,
  getHtmlResourceSrc,
  isVaultResourceSrc,
  resolveHtmlResourceSrc
} from '@mnaoumov/obsidian-lib/html-resource-references';

import type {
  HtmlDiagnostic,
  HtmlRange
} from './advanced-metadata-cache.ts';

/**
An HTML finding: one of the provider's diagnostics, or a resource tag pointing at a missing file.
*/
export type HtmlFinding = HtmlDiagnostic | MissingHtmlResource;

/**
An HTML resource tag whose `src` refers into the vault and resolves to no file.
*/
export interface MissingHtmlResource {
  readonly kind: 'missing';
  /**
  The exact opening tag and its original position.
  */
  readonly range: HtmlRange;
  /**
  The `src` value as the reading view reads it, character references decoded.
  */
  readonly src: string;
}

/**
The tags whose `src` the reading view resolves in the vault.
*/
const RESOURCE_TAG_NAMES = new Set(['audio', 'img', 'source', 'video']);

/**
Parameters for {@link findMissingHtmlResources}.
*/
export interface FindMissingHtmlResourcesParams {
  readonly app: App;
  /**
  The note's ranges as the provider indexed them.
  */
  readonly ranges: readonly HtmlRange[];
  readonly sourcePath: string;
}

/**
Resolves each resource tag's `src` against the vault as it is now, and answers those that resolve to no file.
*/
export function findMissingHtmlResources(params: FindMissingHtmlResourcesParams): MissingHtmlResource[] {
  const missing: MissingHtmlResource[] = [];
  for (const range of getHtmlResourceRanges(params.ranges)) {
    const src = getHtmlResourceSrc(range.html);
    if (src === null) {
      continue;
    }
    const resolution = resolveHtmlResourceSrc({ app: params.app, sourcePath: params.sourcePath, src });
    if (resolution.isVaultReference && resolution.file === null) {
      missing.push({ kind: 'missing', range, src });
    }
  }
  return missing;
}

/**
The file names, lowercased, that a note's resource tags name in the vault: the last segment of each `src` the reading
view resolves in the vault, read as {@link resolveHtmlResourceSrc} reads it.

A file created, deleted or renamed can change where one of those tags resolves only when its name is one of these, since
Obsidian resolves a link path by its file name (case-insensitively, and with `.md` added when it names none).
*/
export function getHtmlResourceDependencyNames(ranges: readonly HtmlRange[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const range of getHtmlResourceRanges(ranges)) {
    const src = getHtmlResourceSrc(range.html);
    if (!src || !isVaultResourceSrc(src)) {
      continue;
    }
    const linkpath = getHtmlResourceLinkpath(src);
    names.add(linkpath.slice(linkpath.lastIndexOf('/') + 1).toLowerCase());
  }
  return names;
}

/**
Picks the opening HTML resource tags of a note's indexed ranges; only they can point at a missing file.
*/
export function getHtmlResourceRanges(ranges: readonly HtmlRange[]): HtmlRange[] {
  return ranges.filter((range) => range.kind === 'tag' && !range.isClosing && range.namespace === 'html' && range.tagName !== null && RESOURCE_TAG_NAMES.has(range.tagName));
}

/**
Whether a file of this name can be where one of a note's resource tags resolves, given the note's
{@link getHtmlResourceDependencyNames}.
*/
export function isHtmlResourceDependency(names: ReadonlySet<string>, file: Pick<TFile, 'basename' | 'extension' | 'name'>): boolean {
  return names.has(file.name.toLowerCase()) || (file.extension === 'md' && names.has(file.basename.toLowerCase()));
}
