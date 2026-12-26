import {
  findNameCollisions,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';
import {
  describe,
  expect,
  it
} from 'vitest';

import { canCollide } from './path-compatibility-component.ts';

const TIMEOUT_IN_MILLISECONDS = 60_000;
const MAX_CODE_POINT = 0x10_FF_FF;

describe('canCollide', () => {
  it('never says no to names that differ only in the case of one character, for every character', () => {
    const missed: string[] = [];
    for (let codePoint = 0; codePoint <= MAX_CODE_POINT; codePoint++) {
      const char = String.fromCodePoint(codePoint);
      if (char.toLowerCase() === char && char.toUpperCase() === char) {
        continue;
      }
      const names = [...new Set([char, char.toLowerCase(), char.toUpperCase()].map((name) => `a${name}`))];
      if (!canCollide(names) && findNameCollisions({ names, platforms: [PathCompatibilityPlatform.Windows] }).length > 0) {
        missed.push(char);
      }
    }
    expect(missed).toEqual([]);
  }, TIMEOUT_IN_MILLISECONDS);

  it('says no to a folder of distinct names in any script, and yes to case and Unicode form twins', () => {
    expect(canCollide(['a.md'])).toBe(false);
    expect(canCollide(['a.md', 'b.md', 'дім.md', 'ніч.md', '日記.md'])).toBe(false);
    expect(canCollide(['a.md', 'A.md'])).toBe(true);
    expect(canCollide(['Дім.md', 'дім.md'])).toBe(true);
    expect(canCollide(['й.md', 'й.md'])).toBe(true);
  });
});
