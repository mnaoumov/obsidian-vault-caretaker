import type { HunspellDictionary } from './hunspell-dictionary.ts';

/**
A word all in capitals of at most this length is taken for an abbreviation.
*/
const MAX_ABBREVIATION_LENGTH = 5;
const MIN_WORD_LENGTH = 2;
/**
Letters and digits, with apostrophes inside.
*/
const RUN_SOURCE = String.raw`[\p{L}\p{M}\p{N}]+(?:['’ʼ][\p{L}\p{M}\p{N}]+)*`;
const HYPHENATED_REG_EXP = new RegExp(`${RUN_SOURCE}(?:-${RUN_SOURCE})*`, 'gu');
const RUN_REG_EXP = new RegExp(RUN_SOURCE, 'gu');
const APOSTROPHE_REG_EXP = /['’ʼ]/gu;
const APOSTROPHES: readonly string[] = ['\'', '’', 'ʼ'];
/**
The end of a word written together with the next: a small letter before a capital, a capital before the last one of its
run, and a letter of one alphabet before one of another.
*/
const INNER_WORD_END_REG_EXP = /\p{Ll}\p{M}*(?=\p{Lu})|\p{Lu}(?=\p{Lu}\p{Ll})|\p{Script=Latin}(?=\p{Script=Cyrillic})|\p{Script=Cyrillic}(?=\p{Script=Latin})/gu;
const CYRILLIC_VOWEL_REG_EXP = /[аеиоуюяєі]/iu;
const LATIN_WORD_REG_EXP = /^[\p{Script=Latin}\p{M}'’ʼ]+$/u;
/**
Characters a file name, or an Obsidian link to it, cannot hold.
*/
const UNSAFE_NAME_REG_EXP = /[\\/:*?"<>|#^[\]]/u;

/**
Pairs of letters that look the same, the Latin one first.
*/
const LOOK_ALIKES: readonly (readonly [string, string])[] = [
  ['A', 'А'],
  ['a', 'а'],
  ['B', 'В'],
  ['C', 'С'],
  ['c', 'с'],
  ['E', 'Е'],
  ['e', 'е'],
  ['H', 'Н'],
  ['I', 'І'],
  ['i', 'і'],
  ['Ï', 'Ї'],
  ['ï', 'ї'],
  ['J', 'Ј'],
  ['j', 'ј'],
  ['K', 'К'],
  ['M', 'М'],
  ['O', 'О'],
  ['o', 'о'],
  ['P', 'Р'],
  ['p', 'р'],
  ['S', 'Ѕ'],
  ['s', 'ѕ'],
  ['T', 'Т'],
  ['X', 'Х'],
  ['x', 'х'],
  ['Y', 'У'],
  ['y', 'у']
];
const CYRILLIC_BY_LATIN: ReadonlyMap<string, string> = new Map(LOOK_ALIKES);
const LATIN_BY_CYRILLIC: ReadonlyMap<string, string> = new Map(LOOK_ALIKES.map(([latin, cyrillic]) => [cyrillic, latin]));

/**
What the chosen dictionaries say of a word: they know it, none of them is for its language, they know it with accents
only, or they do not know it.
*/
export type DictionaryVerdict = 'known' | 'not-judged' | 'unknown' | AccentVerdict;

/**
One word of a file or folder name that is written wrong, or may be.
*/
export interface NameSpellingFinding {
  readonly kind: NameSpellingKind;
  /**
  Where the word stands in the name, by its first character, each time it occurs.
  */
  readonly offsets: readonly number[];
  /**
  The right spellings, when finding the problem finds them too; those of a misspelled word are looked for on request.
  */
  readonly replacements: readonly string[];
  readonly word: string;
}

/**
- `accent`: a dictionary knows the word with accents only.
- `misspelled`: no chosen dictionary knows the word.
- `mixed-script`: Latin letters stand among the Cyrillic ones they look like, or the other way round.
*/
export type NameSpellingKind = 'accent' | 'misspelled' | 'mixed-script';

/**
A word a dictionary knows only when it is written with its accents.
*/
interface AccentVerdict {
  readonly accented: string;
}

interface Judgement {
  readonly kind: NameSpellingKind;
  readonly replacements: readonly string[];
}

interface WordAt {
  readonly offset: number;
  readonly text: string;
}

/**
The chosen dictionaries as one: a word is right when any of them knows it. Each word is looked up once.
*/
export class NameDictionaries {
  private readonly verdicts = new Map<string, DictionaryVerdict>();

  public constructor(private readonly dictionaries: readonly HunspellDictionary[]) {}

  /**
  Looks a word up in every dictionary whose language is written in its letters.
  */
  public judge(word: string): DictionaryVerdict {
    let verdict = this.verdicts.get(word);
    if (verdict === undefined) {
      verdict = this.lookUp(word);
      this.verdicts.set(word, verdict);
    }
    return verdict;
  }

  /**
  The closest words of each dictionary, the first of each before the second of any.
  */
  public suggest(word: string, maxCount: number): readonly string[] {
    const lists = this.getJudges(word).map((dictionary) => dictionary.suggest(word, maxCount));
    const suggestions = new Set<string>();
    for (let index = 0; index < maxCount; index++) {
      for (const list of lists) {
        const suggestion = list[index];
        if (suggestion !== undefined) {
          suggestions.add(suggestion);
        }
      }
    }
    return [...suggestions].slice(0, maxCount);
  }

  private getJudges(word: string): readonly HunspellDictionary[] {
    return this.dictionaries.filter((dictionary) => dictionary.canJudge(word));
  }

  private lookUp(word: string): DictionaryVerdict {
    const judges = this.getJudges(word);
    if (judges.length === 0) {
      return 'not-judged';
    }
    // Dictionaries differ in the apostrophe they write.
    const spellings = new Set([word, ...APOSTROPHES.map((apostrophe) => word.replaceAll(APOSTROPHE_REG_EXP, () => apostrophe))]);
    if (judges.some((dictionary) => [...spellings].some((spelling) => dictionary.has(spelling)))) {
      return 'known';
    }
    for (const dictionary of judges) {
      const accented = dictionary.findAccented(word);
      if (accented !== null) {
        return { accented };
      }
    }
    return 'unknown';
  }
}

/**
Finds the words of a file or folder name that are written wrong.
*/
export class NameSpellingChecker {
  private readonly acceptedWords: ReadonlySet<string>;
  private readonly dictionaries: NameDictionaries;

  public constructor(dictionaries: NameDictionaries, acceptedWords: readonly string[]) {
    this.dictionaries = dictionaries;
    this.acceptedWords = new Set(acceptedWords.map((word) => toAcceptedKey(word)));
  }

  /**
  Judges each word of a name once.

  Words are separated by anything but letters, digits, apostrophes and marks. One the dictionaries do not know as a whole
  is split at its capitals, so `ProjectPlan` is two words. Numbers, words holding a digit, single letters and short
  words in capitals are left alone, as dates, ids and abbreviations.

  @param name - The name, without its extension.
  */
  public check(name: string): readonly NameSpellingFinding[] {
    const findings = new Map<string, NameSpellingFinding>();
    for (const { offset, text } of this.getWords(name)) {
      const known = findings.get(text);
      if (known) {
        findings.set(text, { ...known, offsets: [...known.offsets, offset] });
        continue;
      }
      const judgement = this.judge(text);
      if (judgement) {
        findings.set(text, { ...judgement, offsets: [offset], word: text });
      }
    }
    return [...findings.values()];
  }

  private *getWords(name: string): Generator<WordAt> {
    for (const hyphenated of matchWords(HYPHENATED_REG_EXP, name, 0)) {
      if (hyphenated.text.includes('-') && this.isRight(hyphenated.text)) {
        continue;
      }
      for (const run of matchWords(RUN_REG_EXP, hyphenated.text, hyphenated.offset)) {
        if (/\p{N}/u.test(run.text) || this.isRight(run.text)) {
          continue;
        }
        if (getLookAlikeSpellings(run.text).length > 0) {
          yield run;
        } else {
          yield* getInnerWords(run);
        }
      }
    }
  }

  private isRight(word: string): boolean {
    return this.acceptedWords.has(toAcceptedKey(word)) || this.dictionaries.judge(word) === 'known';
  }

  private judge(word: string): Judgement | null {
    if (word.length < MIN_WORD_LENGTH || this.isRight(word)) {
      return null;
    }
    const lookAlikeSpellings = getLookAlikeSpellings(word);
    if (lookAlikeSpellings.length > 0) {
      // A spelling a dictionary knows is surely the one meant.
      const knownSpellings = lookAlikeSpellings.filter((spelling) => this.isRight(spelling));
      return { kind: 'mixed-script', replacements: knownSpellings.length > 0 ? knownSpellings : lookAlikeSpellings };
    }
    // A script with no letter case, such as Hebrew, writes no abbreviation this way.
    if (word.length <= MAX_ABBREVIATION_LENGTH && word === word.toUpperCase() && word !== word.toLowerCase()) {
      return null;
    }
    const verdict = this.dictionaries.judge(word);
    if (typeof verdict === 'object') {
      return { kind: 'accent', replacements: [verdict.accented] };
    }
    return verdict === 'unknown' ? { kind: 'misspelled', replacements: [] } : null;
  }
}

/**
A word that mixes Latin and Cyrillic letters, written in one alphabet; empty for a word that does not mix them, or that
no swap of look-alike letters puts in one alphabet, such as an English word and a Ukrainian one written together.
*/
export function getLookAlikeSpellings(word: string): readonly string[] {
  if (!/\p{Script=Latin}/u.test(word) || !/\p{Script=Cyrillic}/u.test(word)) {
    return [];
  }
  const spellings: string[] = [];
  const cyrillic = replaceLetters(word, CYRILLIC_BY_LATIN);
  if (!/\p{Script=Latin}/u.test(cyrillic)) {
    // A Latin `i` after a vowel is more often a Ukrainian `ї`, as in `Україна`.
    const cyrillicWithYi = replaceLatinIAfterVowel(word, cyrillic);
    if (cyrillicWithYi !== cyrillic) {
      spellings.push(cyrillicWithYi);
    }
    spellings.push(cyrillic);
  }
  const latin = replaceLetters(word, LATIN_BY_CYRILLIC);
  if (!/\p{Script=Cyrillic}/u.test(latin)) {
    spellings.push(latin);
  }
  return spellings;
}

/**
A name with the word of a finding written another way wherever the finding holds it, or `null` when the name no longer
holds it there, or cannot hold the replacement.
*/
export function replaceNameWord(name: string, finding: NameSpellingFinding, replacement: string): null | string {
  if (UNSAFE_NAME_REG_EXP.test(replacement)) {
    return null;
  }
  let result = name;
  for (const offset of [...finding.offsets].reverse()) {
    if (!result.startsWith(finding.word, offset)) {
      return null;
    }
    result = result.slice(0, offset) + replacement + result.slice(offset + finding.word.length);
  }
  return result;
}

function getInnerWords(word: WordAt): readonly WordAt[] {
  const words: WordAt[] = [];
  let { offset } = word;
  // An apostrophe joins two words in Latin languages (`l'eau`, `Anna's`), but stands inside one word in Ukrainian.
  for (const part of LATIN_WORD_REG_EXP.test(word.text) ? word.text.split(APOSTROPHE_REG_EXP) : [word.text]) {
    for (const text of part.replaceAll(INNER_WORD_END_REG_EXP, '$&\n').split('\n')) {
      words.push({ offset, text });
      offset += text.length;
    }
    offset++;
  }
  return words;
}

function matchWords(regExp: RegExp, text: string, start: number): readonly WordAt[] {
  return [...text.matchAll(regExp)].map((match) => ({ offset: start + match.index, text: match[0] }));
}

/**
@param word - The word as written.
@param cyrillic - The same word with each Latin letter replaced by the Cyrillic one it looks like.
*/
function replaceLatinIAfterVowel(word: string, cyrillic: string): string {
  return Array.from(cyrillic, (letter, index) => {
    const isLatinI = /i/iu.test(word.charAt(index));
    if (!isLatinI || !CYRILLIC_VOWEL_REG_EXP.test(cyrillic.charAt(index - 1))) {
      return letter;
    }
    return letter === 'і' ? 'ї' : 'Ї';
  }).join('');
}

function replaceLetters(word: string, replacements: ReadonlyMap<string, string>): string {
  return Array.from(word, (letter) => replacements.get(letter) ?? letter).join('');
}

/**
Accepted words match in any letter case and with any apostrophe.
*/
function toAcceptedKey(word: string): string {
  return word.trim().normalize('NFC').toLowerCase().replaceAll(APOSTROPHE_REG_EXP, '\'');
}
