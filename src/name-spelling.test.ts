import {
  describe,
  expect,
  it
} from 'vitest';

import type { NameSpellingFinding } from './name-spelling.ts';

import { HunspellDictionary } from './hunspell-dictionary.ts';
import {
  getLookAlikeSpellings,
  NameDictionaries,
  NameSpellingChecker,
  replaceNameWord
} from './name-spelling.ts';

/**
The Cyrillic letters that look like Latin `C` and `a`.
*/
const CYRILLIC_ES = 'С';
const CYRILLIC_A = 'а';

const ENGLISH = ['meeting', 'notes', 'project', 'plan', 'well', 'known', 'well-known', 'don\'t', 'Anna', 'bank', 'the', 'quick', 'brown', 'fox', 'jumps', 'over', 'lazy', 'dog', 'PDF', 'file', 'reader', 'version'];
const SPANISH = ['reunión', 'notas', 'del', 'proyecto'];
const UKRAINIAN = ['зустріч', 'м\'який', 'план', 'стаття', 'проєкту'];

async function createChecker(wordLists: readonly (readonly string[])[], acceptedWords: readonly string[] = []): Promise<NameSpellingChecker> {
  return new NameSpellingChecker(await createDictionaries(wordLists), acceptedWords);
}

async function createDictionaries(wordLists: readonly (readonly string[])[]): Promise<NameDictionaries> {
  return new NameDictionaries(await Promise.all(wordLists.map((words) => HunspellDictionary.parse({ affixes: 'TRY abcdefghijklmnopqrstuvwxyz', words: ['0', ...words].join('\n') }))));
}

function getWords(findings: readonly NameSpellingFinding[]): string[] {
  return findings.map((finding) => finding.word);
}

describe('NameSpellingChecker', () => {
  it('splits a name at spaces, hyphens, underscores and capitals', async () => {
    const checker = await createChecker([ENGLISH]);
    expect(checker.check('Meeting notes-project_plan ProjectPlan PDFReader')).toEqual([]);
    expect(checker.check('Meating notse-projet_plna ProjetPlan PDFReeder')).toEqual([
      { kind: 'misspelled', offsets: [0], replacements: [], word: 'Meating' },
      { kind: 'misspelled', offsets: [8], replacements: [], word: 'notse' },
      { kind: 'misspelled', offsets: [14], replacements: [], word: 'projet' },
      { kind: 'misspelled', offsets: [21], replacements: [], word: 'plna' },
      { kind: 'misspelled', offsets: [26], replacements: [], word: 'Projet' },
      { kind: 'misspelled', offsets: [40], replacements: [], word: 'Reeder' }
    ]);
  });

  it('skips numbers, dates, ids, single letters and abbreviations, but not a long word in capitals', async () => {
    const checker = await createChecker([ENGLISH]);
    expect(checker.check('2026-12-26 v2 3f9a1c x HTTPS')).toEqual([]);
    expect(getWords(checker.check('MEATING'))).toEqual(['MEATING']);
  });

  it('takes a hyphenated word and a word with an apostrophe as a whole first', async () => {
    const checker = await createChecker([ENGLISH]);
    expect(checker.check('Well-known don\'t don’t Anna\'s bank')).toEqual([]);
    expect(checker.check('Anna\'s bnak\'s')).toEqual([{ kind: 'misspelled', offsets: [7], replacements: [], word: 'bnak' }]);
  });

  it('takes a word any chosen dictionary knows, and leaves an alphabet none of them has alone', async () => {
    const checker = await createChecker([ENGLISH, UKRAINIAN]);
    expect(checker.check('Meeting зустріч м’який Συνάντηση')).toEqual([]);
    expect(checker.check('Meeting зустрч')).toEqual([{ kind: 'misspelled', offsets: [8], replacements: [], word: 'зустрч' }]);
    const englishChecker = await createChecker([ENGLISH]);
    expect(englishChecker.check('зустрч')).toEqual([]);
  });

  it('reports a missing accent apart from a misspelled word', async () => {
    const checker = await createChecker([ENGLISH, SPANISH]);
    expect(checker.check('Reunion del proyecto')).toEqual([{ kind: 'accent', offsets: [0], replacements: ['Reunión'], word: 'Reunion' }]);
  });

  it('reports a word mixing look-alike letters, with no dictionary at all', async () => {
    const checker = await createChecker([]);
    const mixed = 'Cтаття';
    expect(checker.check(`${mixed} про план`)).toEqual([{ kind: 'mixed-script', offsets: [0], replacements: [`${CYRILLIC_ES}таття`], word: mixed }]);
    expect(checker.check('Obsidianплагін anything')).toEqual([]);
  });

  it('offers only the look-alike spelling a dictionary knows, when it knows one', async () => {
    const mixed = `${CYRILLIC_ES}oca`;
    const checker = await createChecker([['coca']]);
    expect(getLookAlikeSpellings(mixed)).toHaveLength(2);
    expect(checker.check(mixed)).toEqual([{ kind: 'mixed-script', offsets: [0], replacements: ['Coca'], word: mixed }]);
    const plainChecker = await createChecker([]);
    expect(plainChecker.check(mixed)[0]?.replacements).toHaveLength(2);
  });

  it('takes an accepted word as right in any case, alone or inside another word', async () => {
    const checker = await createChecker([ENGLISH], ['Zorblax', ' O’Hara ', `p${CYRILLIC_A}yp${CYRILLIC_A}l`]);
    expect(checker.check(`zorblax ZORBLAX ZorblaxPlan o'hara P${CYRILLIC_A}yp${CYRILLIC_A}l`)).toEqual([]);
  });

  it('reports a repeated word once, with each place', async () => {
    const checker = await createChecker([ENGLISH]);
    expect(checker.check('plna the plna')).toEqual([{ kind: 'misspelled', offsets: [0, 9], replacements: [], word: 'plna' }]);
  });

  it('checks short words of a script with no letter case', async () => {
    const checker = await createChecker([['שלום']]);
    expect(getWords(checker.check('שלום שלומ םולש'))).toEqual(['םולש']);
  });
});

describe('NameDictionaries', () => {
  it('mixes the suggestions of every dictionary written in the word\'s letters', async () => {
    const dictionaries = await createDictionaries([['cat', 'bat'], ['hat'], UKRAINIAN]);
    const suggestions = dictionaries.suggest('tat', 5);
    expect(suggestions.slice(0, 2)).toContain('hat');
    expect(new Set(suggestions)).toEqual(new Set(['bat', 'cat', 'hat']));
    expect(dictionaries.suggest('tat', 1)).toHaveLength(1);
  });
});

describe('getLookAlikeSpellings', () => {
  it('reads a Latin i after a vowel as ї too', () => {
    expect(getLookAlikeSpellings('Украiна')).toEqual(['Україна', 'Украіна']);
    expect(getLookAlikeSpellings('УКРАIНЦI')).toEqual(['УКРАЇНЦІ', 'УКРАІНЦІ']);
    expect(getLookAlikeSpellings('зустрiч')).toEqual(['зустріч']);
  });

  it('answers nothing for a word in one alphabet', () => {
    expect(getLookAlikeSpellings('plan')).toEqual([]);
    expect(getLookAlikeSpellings('план')).toEqual([]);
  });
});

describe('replaceNameWord', () => {
  const finding: NameSpellingFinding = { kind: 'misspelled', offsets: [0, 9], replacements: [], word: 'plna' };

  it('replaces the word at every place, keeping the extension', () => {
    expect(replaceNameWord('plna the plna.md', finding, 'plan')).toBe('plan the plan.md');
  });

  it('refuses a name that changed, and a replacement no name can hold', () => {
    expect(replaceNameWord('plan the plna.md', finding, 'plan')).toBeNull();
    expect(replaceNameWord('plna the plna.md', finding, 'a/b')).toBeNull();
  });
});
