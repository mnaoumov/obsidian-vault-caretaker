import { noopAsync } from '@mnaoumov/typescript-lib/function';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  getEditDistance,
  HunspellDictionary
} from './hunspell-dictionary.ts';

const BYTE_ORDER_MARK = '\u{FEFF}';
const MANY_WORDS_COUNT = 4001;

async function parse(words: readonly string[], affixes: readonly string[] = []): Promise<HunspellDictionary> {
  return HunspellDictionary.parse({ affixes: ['SET UTF-8', ...affixes].join('\n'), words: [String(words.length), ...words].join('\n') });
}

describe('HunspellDictionary.has', () => {
  it('knows a word in the letter cases its own allows', async () => {
    const dictionary = await parse(['meeting', 'London', 'iPhone', 'NASA']);
    expect(['meeting', 'Meeting', 'MEETING', 'London', 'LONDON', 'iPhone', 'NASA'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(['london', 'mEeting', 'Iphone', 'nasa', 'Nasa', 'meetin', 'meetings'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('reads past the byte order mark, empty lines, escaped slashes and morphological fields', async () => {
    const dictionary = await HunspellDictionary.parse({
      affixes: `${BYTE_ORDER_MARK}SET UTF-8\r\n`,
      words: '5\r\nplain\tpo:noun\r\nspaced st:space\r\n\r\nkm\\/h\r\nlast'
    });
    expect(['plain', 'spaced', 'km/h', 'last'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(dictionary.has('')).toBe(false);
  });

  it('gives the main thread back every few thousand lines', async () => {
    const yieldIfDue = vi.fn(noopAsync);
    const words = Array.from({ length: MANY_WORDS_COUNT }, (_value, index) => `word${String(index)}`).join('\n');
    await HunspellDictionary.parse({ affixes: '', words: `${String(MANY_WORDS_COUNT)}\n${words}`, yieldIfDue });
    expect(yieldIfDue).toHaveBeenCalledTimes(2);
    await expect(HunspellDictionary.parse({ affixes: '', words: `1\n${words}` })).resolves.toBeInstanceOf(HunspellDictionary);
  });

  it('takes suffixes off under their conditions', async () => {
    const dictionary = await parse(['try/S', 'play/S', 'run', 'cat/S'], ['SFX S Y 3', 'SFX S y ies [^aeiou]y', 'SFX S 0 s [aeiou]y', 'SFX S 0 s t']);
    expect(['tries', 'plays', 'try', 'cats'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(['trys', 'plaies', 'runs', 'ies'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('takes prefixes off, alone and with a suffix when both combine', async () => {
    const dictionary = await parse(
      ['do/US', 'tie/UN', 'lock/S', 'able/I'],
      ['PFX U Y 1', 'PFX U 0 un .', 'PFX I N 1', 'PFX I 0 in a', 'SFX S Y 1', 'SFX S 0 s .', 'SFX N N 1', 'SFX N 0 r .']
    );
    expect(['undo', 'undos', 'untie', 'tier', 'locks', 'inable'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(['untier', 'unlock', 'unlocks', 'un'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('stacks a second suffix and a prefix the first suffix takes', async () => {
    const dictionary = await parse(
      ['drink/A'],
      ['SFX A Y 2', 'SFX A 0 able/BP .', 'SFX A 0 er .', 'SFX B Y 1', 'SFX B 0 s .', 'PFX P Y 2', 'PFX P 0 un .', 'PFX P 0 re/A .']
    );
    expect(['drinkable', 'drinkables', 'undrinkable', 'undrinkables', 'drinker'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(['drinks', 'undrink', 'drinkers', 'undrinker'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('takes off an affix that only removes letters, and takes a hyphen in a condition literally', async () => {
    const dictionary = await parse(['made/S', 'co-op/T', 'coop/T'], ['SFX S Y 1', 'SFX S e 0 .', 'SFX T Y 2', 'SFX T 0 s -op', 'SFX T 0 z [a-]op']);
    expect(['mad', 'co-ops', 'co-opz'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(['coops', 'coopz'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('reads two stacked suffixes only on a word that takes the first', async () => {
    const dictionary = await parse(['walk', 'drink/A'], ['SFX A Y 1', 'SFX A 0 able/B .', 'SFX B Y 1', 'SFX B 0 s .']);
    expect(dictionary.has('drinkables')).toBe(true);
    expect(dictionary.has('walkables')).toBe(false);
  });

  it('refuses a prefix in the middle of a compound word, unless the prefix permits it', async () => {
    const affixes = ['COMPOUNDFLAG C', 'COMPOUNDPERMITFLAG P', 'PFX U Y 2', 'PFX U 0 un .', 'PFX U 0 re/P .'];
    const dictionary = await parse(['haus/C', 'boot/CU'], affixes);
    expect(['unboothaus', 'hausreboot'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(dictionary.has('hausunboot')).toBe(false);
  });

  it('keeps a word written in letters beyond the basic plane', async () => {
    const dictionary = await parse(['𐐨𐐩', 'word']);
    expect(dictionary.has('𐐨𐐩')).toBe(true);
  });

  it('strips a whole word only where the dictionary says so', async () => {
    const affixes = ['SFX A Y 1', 'SFX A go went .'];
    await expect(parse(['go/A'], affixes).then((dictionary) => dictionary.has('went'))).resolves.toBe(false);
    await expect(parse(['go/A'], ['FULLSTRIP', ...affixes]).then((dictionary) => dictionary.has('went'))).resolves.toBe(true);
  });

  it('reads long, numeric and aliased flags', async () => {
    const long = await parse(['cat/AaBb'], ['FLAG long', 'SFX Bb Y 1', 'SFX Bb 0 s .']);
    const numeric = await parse(['cat/1,20'], ['FLAG num', 'SFX 20 Y 1', 'SFX 20 0 s .']);
    const aliased = await parse(['cat/2', 'dog/9'], ['AF 2', 'AF X', 'AF XS', 'AF', 'SFX S Y 1', 'SFX S 0 s .']);
    expect([long, numeric, aliased].map((dictionary) => dictionary.has('cats'))).toEqual([true, true, true]);
    expect(aliased.has('dogs')).toBe(false);
  });

  it('honours the flags that limit a word', async () => {
    const dictionary = await parse(
      ['wrong/F', 'wrong', 'stem/N', 'stem/NS', 'mm/K', 'part/O'],
      ['FORBIDDENWORD F', 'NEEDAFFIX N', 'KEEPCASE K', 'ONLYINCOMPOUND O', 'SFX S Y 1', 'SFX S 0 s .']
    );
    expect(['stems', 'mm'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(['wrong', 'stem', 'MM', 'Mm', 'part'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('reads compound words of flagged parts', async () => {
    const dictionary = await parse(
      ['haus/C', 'boot/C', 'tür/CS', 'weg/CX', 'rot', 'nicht/CF'],
      ['COMPOUNDFLAG C', 'COMPOUNDFORBIDFLAG X', 'FORBIDDENWORD F', 'COMPOUNDPERMITFLAG P', 'SFX S Y 2', 'SFX S 0 en .', 'SFX S 0 s/P .']
    );
    expect(['hausboot', 'Hausboot', 'bootshaus', 'haustüren', 'türsboot', 'hausboothausboot'].filter((word) => !dictionary.has(word))).toEqual(['bootshaus']);
    expect(['hausrot', 'türenhaus', 'hausweg', 'hausnicht', 'haushaushaushaushaushaus', 'hausboo'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('does not try again a rest of a word that did not read as parts', async () => {
    const dictionary = await parse(['aa/C', 'aaa/C', 'aaaa/C', 'aaaaa/C'], ['COMPOUNDFLAG C', 'COMPOUNDMIN 2']);
    expect(dictionary.has('aaaaaaaaab')).toBe(false);
    expect(dictionary.has('aaaaaaaaaa')).toBe(true);
  });

  it('holds compound parts to their positions', async () => {
    const dictionary = await parse(['ab/B', 'cd/M', 'ef/E'], ['COMPOUNDMIN 2', 'COMPOUNDBEGIN B', 'COMPOUNDMIDDLE M', 'COMPOUNDEND E']);
    expect(['abef', 'abcdef'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(['efab', 'cdef', 'abcd'].filter((word) => dictionary.has(word))).toEqual([]);
  });

  it('converts typed letters and leaves ignored ones out', async () => {
    const dictionary = await parse(['café', 'о́ко'], ['IGNORE ́', 'ICONV 2', 'ICONV ’ \'', 'ICONV ij ĳ']);
    expect(dictionary.has('café')).toBe(true);
    expect(dictionary.has('око')).toBe(true);
  });

  it('folds the dotted and dotless i of Turkish apart', async () => {
    const dictionary = await parse(['ırmak', 'iyi'], ['LANG tr_TR']);
    expect(['Irmak', 'IRMAK', 'İyi', 'İYİ'].filter((word) => !dictionary.has(word))).toEqual([]);
    expect(dictionary.has('Iyi')).toBe(false);
  });

  it('lets a condition that does not compile hold nothing back', async () => {
    const dictionary = await parse(['cat/S'], ['SFX S Y 1', 'SFX S 0 s [']);
    expect(dictionary.has('cats')).toBe(true);
  });
});

describe('HunspellDictionary.canJudge', () => {
  it('judges only words written in the letters of its language', async () => {
    const dictionary = await parse(['reunión', 'mañana', 'otro']);
    expect(dictionary.canJudge('MAÑANA')).toBe(true);
    expect(dictionary.canJudge('o\'reunion')).toBe(true);
    expect(dictionary.canJudge('зустріч')).toBe(false);
  });

  it('leaves out a letter that only a borrowed word or two has', async () => {
    const dictionary = await parse([...Array.from({ length: MANY_WORDS_COUNT }, () => 'aaa'), 'aß']);
    expect(dictionary.canJudge('aß')).toBe(false);
  });
});

describe('HunspellDictionary.findAccented', () => {
  it('puts the missing accents back, in the case of the word', async () => {
    const dictionary = await parse(['reunión', 'žluťoučký', 'México', 'łódź']);
    expect(dictionary.findAccented('reunion')).toBe('reunión');
    expect(dictionary.findAccented('REUNION')).toBe('REUNIÓN');
    expect(dictionary.findAccented('Reunion')).toBe('Reunión');
    expect(dictionary.findAccented('mexico')).toBeNull();
    expect(dictionary.findAccented('Mexico')).toBe('México');
    expect(dictionary.findAccented('lodz')).toBe('łódź');
  });

  it('answers nothing for a word that lacks something else, and gives up on a long one', async () => {
    const dictionary = await parse(['reunión', 'áàâäãå']);
    expect(dictionary.findAccented('reunon')).toBeNull();
    expect(dictionary.findAccented('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBeNull();
  });

  it('does not take й for и, nor a letter of another script for an accented one', async () => {
    const dictionary = await parse(['мій', 'が']);
    expect(dictionary.findAccented('міи')).toBeNull();
    expect(dictionary.findAccented('か')).toBeNull();
  });
});

describe('HunspellDictionary.suggest', () => {
  it('finds one wrong, missing, extra or swapped letter, in the case of the word', async () => {
    const dictionary = await parse(['meeting', 'receive']);
    expect(dictionary.suggest('meeteng', 5)).toEqual(['meeting']);
    expect(dictionary.suggest('meetng', 5)).toEqual(['meeting']);
    expect(dictionary.suggest('meetting', 5)).toEqual(['meeting']);
    expect(dictionary.suggest('Recieve', 5)).toEqual(['Receive']);
    expect(dictionary.suggest('RECIEVE', 5)).toEqual(['RECEIVE']);
  });

  it('offers the words that start as the misspelled one does first', async () => {
    const dictionary = await parse(['eating', 'beating', 'heating', 'meeting']);
    expect(dictionary.suggest('meating', 2)).toEqual(['meeting', 'eating']);
  });

  it('offers no more than asked for, and never the word itself', async () => {
    const dictionary = await parse(['cat', 'bat', 'hat', 'London']);
    expect(dictionary.suggest('zat', 2)).toHaveLength(2);
    expect(dictionary.suggest('cat', 5)).not.toContain('cat');
    expect(dictionary.suggest('london', 5)).toEqual(['London']);
  });

  it('puts the mistakes the dictionary lists right, tied to an end of the word where it says so', async () => {
    const dictionary = await parse(
      ['phone', 'alot', 'a', 'lot', 'graph', 'fix'],
      ['REP 5', 'REP f ph', 'REP ^alott$ a_lot', 'REP ^z 0', 'REP ^ x', 'REP']
    );
    expect(dictionary.suggest('fone', 1)).toEqual(['phone']);
    expect(dictionary.suggest('alott', 1)).toEqual(['a lot']);
    expect(dictionary.suggest('graf', 1)).toEqual(['graph']);
    expect(dictionary.suggest('xalott', 1)).not.toEqual(['a lot']);
  });

  it('splits two words written as one, and falls back on words two edits away', async () => {
    const dictionary = await parse(['project', 'plan', 'secret/N', 'notebook'], ['TRY ab', 'NOSUGGEST N']);
    expect(dictionary.suggest('projectplan', 5)).toEqual(['project plan']);
    expect(dictionary.suggest('nottebbook', 5)).toEqual(['notebook']);
    expect(dictionary.suggest('secrett', 5)).toEqual([]);
    expect(dictionary.suggest('plxx', 5)).toEqual([]);
  });

  it('tries a compound word where the language has them, and converts what it offers', async () => {
    const dictionary = await parse(['haus/C', 'boot/C'], ['COMPOUNDFLAG C', 'OCONV 1', 'OCONV b B']);
    expect(dictionary.suggest('hausbooot', 5)).toEqual(['hausBoot']);
  });
});

describe('getEditDistance', () => {
  it('counts edits up to two, a swap of neighbors as one', () => {
    expect(getEditDistance('abc', 'abc')).toBe(0);
    expect(getEditDistance('abc', 'acb')).toBe(1);
    expect(getEditDistance('abc', 'abxy')).toBe(2);
    expect(getEditDistance('abc', 'xyz')).toBe(3);
    expect(getEditDistance('abcd', 'a')).toBe(3);
    expect(getEditDistance('', 'abc')).toBe(3);
  });
});
