/**
Each note's path, mapped to the paths it links and their counts, as `metadataCache.resolvedLinks` holds them.
*/
export type ResolvedLinks = Readonly<Record<string, Readonly<Record<string, number>>>>;

/**
The notes linking each file, built from Obsidian's resolved links in one pass.

A core `getBacklinksForFile` resolves every link of every note again: one took about 1.5 s on the 37,750-note benchmark
vault, whose 1,250 notes named `file-<n>` each give a resolution a long list of candidates. One pass over
`resolvedLinks` answers every file at once.

@param resolvedLinks - `metadataCache.resolvedLinks`.
@returns Each linked path, mapped to the notes linking it, in the order of `resolvedLinks`.
*/
export function buildBacklinkIndex(resolvedLinks: ResolvedLinks): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>();
  for (const [sourcePath, destinations] of Object.entries(resolvedLinks)) {
    for (const destinationPath of Object.keys(destinations)) {
      const sourcePaths = index.get(destinationPath);
      if (sourcePaths) {
        sourcePaths.push(sourcePath);
      } else {
        index.set(destinationPath, [sourcePath]);
      }
    }
  }
  return index;
}

/**
The notes linking one file, from one pass over Obsidian's resolved links; cheaper than {@link buildBacklinkIndex} when a
single file is asked about.

@param resolvedLinks - `metadataCache.resolvedLinks`.
@param path - The linked file's path.
@returns The notes linking it, in the order of `resolvedLinks`.
*/
export function findLinkingNotePaths(resolvedLinks: ResolvedLinks, path: string): readonly string[] {
  const sourcePaths: string[] = [];
  for (const [sourcePath, destinations] of Object.entries(resolvedLinks)) {
    if (Object.hasOwn(destinations, path)) {
      sourcePaths.push(sourcePath);
    }
  }
  return sourcePaths;
}
