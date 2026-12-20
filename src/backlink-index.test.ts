import {
  describe,
  expect,
  it
} from 'vitest';

import {
  buildBacklinkIndex,
  findLinkingNotePaths
} from './backlink-index.ts';

const RESOLVED_LINKS = {
  'A.md': { 'Image.png': 2, 'Note.md': 1 },
  'B.md': {},
  'C.md': { 'Image.png': 1 }
};

describe('buildBacklinkIndex', () => {
  it('maps each linked path to the notes linking it, once each', () => {
    const index = buildBacklinkIndex(RESOLVED_LINKS);
    expect(index.get('Image.png')).toEqual(['A.md', 'C.md']);
    expect(index.get('Note.md')).toEqual(['A.md']);
    expect(index.get('B.md')).toBeUndefined();
  });

  it('answers nothing for an empty vault', () => {
    expect(buildBacklinkIndex({}).size).toBe(0);
  });
});

describe('findLinkingNotePaths', () => {
  it('lists the notes linking one path, as the index does', () => {
    expect(findLinkingNotePaths(RESOLVED_LINKS, 'Image.png')).toEqual(['A.md', 'C.md']);
    expect(findLinkingNotePaths(RESOLVED_LINKS, 'Missing.png')).toEqual([]);
  });

  it('ignores a path that is only an inherited property name', () => {
    expect(findLinkingNotePaths(RESOLVED_LINKS, 'toString')).toEqual([]);
  });
});
