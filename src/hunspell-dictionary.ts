import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

/**
How many parts a compound word may have, so a long unknown word is not split without end.
*/
const MAX_COMPOUND_PARTS = 5;
const DEFAULT_COMPOUND_MIN = 3;
/**
The shortest half offered when a word looks like two words written as one.
*/
const MIN_SPLIT_LENGTH = 3;
const MAX_FALLBACK_DISTANCE = 2;
/**
A shorter word is within two edits of too many others for the distant suggestions to mean anything.
*/
const MIN_FALLBACK_LENGTH = 5;
/**
How many dictionary lines are read between two chances to yield.
*/
const PARSE_CHUNK_SIZE = 2000;
const TURKIC_LANGUAGES: ReadonlySet<string> = new Set(['az', 'crh', 'tr']);
const NO_FLAGS: ReadonlySet<string> = new Set();
const DEFAULT_ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

/**
The two files of a Hunspell dictionary, decoded as UTF-8.
*/
export interface HunspellDictionaryFiles {
  /**
  The `.aff` file: how the words of the other file are inflected and compounded.
  */
  readonly affixes: string;
  /**
  The `.dic` file: one word per line, with the flags of the affixes it takes.
  */
  readonly words: string;
}

/**
How a dictionary is parsed.
*/
export interface ParseHunspellDictionaryParams extends HunspellDictionaryFiles {
  /**
  Awaited every few thousand lines, so a dictionary of hundreds of thousands of words does not hold the main thread.
  */
  readonly yieldIfDue?: () => Promise<void>;
}

interface Affix {
  /**
  The letters the affix adds to its stem.
  */
  readonly added: string;
  readonly condition: null | RegExp;
  readonly flag: string;
  /**
  The flags the affixed word has: the further affixes it takes, and what it may be used for.
  */
  readonly flags: ReadonlySet<string>;
  readonly isCrossProduct: boolean;
  /**
  The letters of the stem the affix takes away.
  */
  readonly removed: string;
}

/**
One way to read a word: the flags of the dictionary word it comes from, and the affixes on it.
*/
interface Analysis {
  readonly flags: ReadonlySet<string>;
  readonly prefix: Affix | null;
  readonly suffixes: readonly Affix[];
}

type FlagKind = 'character' | 'long' | 'number';

/**
The options that hold one flag or one value, by their keyword in the `.aff` file.
*/
type OptionKeyword = 'COMPOUNDBEGIN' | 'COMPOUNDEND' | 'COMPOUNDFLAG' | 'COMPOUNDFORBIDFLAG' | 'COMPOUNDMIDDLE' | 'COMPOUNDMIN' | 'COMPOUNDPERMITFLAG' | 'FORBIDDENWORD' | 'IGNORE' | 'KEEPCASE' | 'LANG' | 'NEEDAFFIX' | 'NOSUGGEST' | 'ONLYINCOMPOUND' | 'TRY';

type Position = 'COMPOUNDBEGIN' | 'COMPOUNDEND' | 'COMPOUNDMIDDLE';

interface Replacement {
  readonly from: string;
  readonly to: string;
}

interface StrippedStem {
  readonly stem: string;
  readonly suffix: Affix;
}

interface WordAndFlags {
  readonly flags: string;
  readonly word: string;
}

/**
What an `.aff` file says about spelling. The stricter compound rules (`CHECKCOMPOUND...`) are not read, so a compound
word Hunspell would refuse may be accepted.
*/
class AffixRules {
  public readonly compoundMin: number;
  public readonly inputConversions: readonly Replacement[];
  public readonly isFullStrip: boolean;
  public longestPrefix = 0;
  public longestSuffix = 0;
  public readonly outputConversions: readonly Replacement[];
  public readonly prefixes = new Map<string, Affix[]>();
  public readonly replacements: readonly Replacement[];
  public readonly suffixes = new Map<string, Affix[]>();

  /**
  Whether the language writes compound words as one word.
  */
  public get hasCompounds(): boolean {
    return this.getOption('COMPOUNDFLAG') !== '' || this.getOption('COMPOUNDBEGIN') !== '';
  }

  private readonly aliases: ReadonlySet<string>[] = [];
  private readonly crossProducts = new Map<string, boolean>();
  private readonly flagKind: FlagKind;
  private readonly flagSets = new Map<string, ReadonlySet<string>>();
  private readonly ignoredCharacters: ReadonlySet<string>;
  private readonly options = new Map<string, string>();

  public constructor(text: string) {
    const lines = text.replace(/^\u{FEFF}/u, '').split(/\r?\n/u).map((line) => line.trim().split(/\s+/u));
    // The options come first, since every affix line is read with the flag syntax and the ignored characters.
    for (const [keyword = '', value = ''] of lines) {
      if (!this.options.has(keyword)) {
        this.options.set(keyword, value);
      }
    }
    const flagKind = this.options.get('FLAG') ?? '';
    this.flagKind = flagKind === 'long' ? 'long' : (flagKind === 'num' ? 'number' : 'character');
    this.isFullStrip = this.options.has('FULLSTRIP');
    this.compoundMin = Math.max(1, Number(this.getOption('COMPOUNDMIN')) || DEFAULT_COMPOUND_MIN);
    this.ignoredCharacters = new Set(this.getOption('IGNORE'));
    // The first line of a table holds its count only.
    for (const [, flags = ''] of lines.filter(([keyword]) => keyword === 'AF').slice(1)) {
      this.aliases.push(this.parseFlags(flags));
    }
    for (const [keyword, flag = '', ...fields] of lines) {
      if (keyword === 'PFX' || keyword === 'SFX') {
        this.addAffix(keyword === 'PFX', flag, fields);
      }
    }
    this.inputConversions = sortLongestFirst(readReplacements(lines, 'ICONV'));
    this.outputConversions = sortLongestFirst(readReplacements(lines, 'OCONV'));
    this.replacements = readReplacements(lines, 'REP');
  }

  /**
  The value of an option, or an empty string when the file does not set it.
  */
  public getOption(keyword: OptionKeyword): string {
    return this.options.get(keyword) ?? '';
  }

  /**
  Reads the flags written after a word, each distinct text once: a dictionary has few of them and many words.
  */
  public parseFlags(text: string): ReadonlySet<string> {
    let flags = this.flagSets.get(text);
    if (!flags) {
      const alias = /^\d+$/u.test(text) ? this.aliases[Number(text) - 1] : undefined;
      flags = alias ?? new Set(this.splitFlags(text));
      this.flagSets.set(text, flags);
    }
    return flags;
  }

  /**
  A word without the characters the dictionary says to ignore, such as a stress mark or a vowel point.
  */
  public stripIgnored(word: string): string {
    return this.ignoredCharacters.size === 0 ? word : [...word].filter((character) => !this.ignoredCharacters.has(character)).join('');
  }

  private addAffix(isPrefix: boolean, flag: string, fields: readonly string[]): void {
    const [removed = '', addedWithFlags = '', condition = '.'] = fields;
    const affixKey = `${isPrefix ? 'PFX' : 'SFX'} ${flag}`;
    // The first line of a flag says whether its affixes combine with one on the other side, and how many follow.
    if (!this.crossProducts.has(affixKey)) {
      this.crossProducts.set(affixKey, removed === 'Y');
      return;
    }
    const { flags, word } = splitWordAndFlags(addedWithFlags);
    const added = this.stripIgnored(word === '0' ? '' : word);
    const affix: Affix = {
      added,
      condition: createCondition(condition, isPrefix),
      flag,
      flags: this.parseFlags(flags),
      isCrossProduct: this.crossProducts.get(affixKey) === true,
      removed: removed === '0' ? '' : removed
    };
    const affixes = isPrefix ? this.prefixes : this.suffixes;
    const sameAffixes = affixes.get(added);
    if (sameAffixes) {
      sameAffixes.push(affix);
    } else {
      affixes.set(added, [affix]);
    }
    if (isPrefix) {
      this.longestPrefix = Math.max(this.longestPrefix, added.length);
    } else {
      this.longestSuffix = Math.max(this.longestSuffix, added.length);
    }
  }

  private splitFlags(text: string): string[] {
    switch (this.flagKind) {
      case 'long': {
        return text.match(/.{2}/gsu) ?? [];
      }
      case 'number': {
        return text.split(',').filter((flag) => flag !== '');
      }
      default: {
        return [...text];
      }
    }
  }
}

/**
A spelling dictionary in the Hunspell format, the one `LibreOffice`, `Firefox` and `Chromium` use, read with no native
or WebAssembly code, so it works on a phone too.

It keeps the dictionary's words as they are written and takes the affixes off a word that is looked up, as Hunspell
does, rather than expanding every form first: a Ukrainian dictionary holds millions of forms.
*/
export class HunspellDictionary {
  private readonly rules: AffixRules;
  /**
  The flags of each word, one set per line that holds it.
  */
  private readonly words = new Map<string, readonly ReadonlySet<string>[]>();

  private constructor(rules: AffixRules) {
    this.rules = rules;
  }

  /**
  Parses the two files of a dictionary.
  */
  public static async parse(params: ParseHunspellDictionaryParams): Promise<HunspellDictionary> {
    const dictionary = new HunspellDictionary(new AffixRules(params.affixes));
    const singleFlags = new Map<ReadonlySet<string>, readonly ReadonlySet<string>[]>();
    const { words } = params;
    let lineCount = 0;
    // The first line holds the count of the words.
    for (let start = getNextLineStart(words, 0); start < words.length; start = getNextLineStart(words, start)) {
      dictionary.addLine(words.slice(start, getNextLineStart(words, start)), singleFlags);
      lineCount++;
      if (lineCount % PARSE_CHUNK_SIZE === 0) {
        await params.yieldIfDue?.();
      }
    }
    return dictionary;
  }

  /**
  Whether the dictionary knows a word, in this letter case or in one the case allows: `Meeting` and `MEETING` for
  `meeting`, but not `london` for `London`.
  */
  public has(word: string): boolean {
    const normalized = this.normalize(word);
    if (this.isForm(normalized, false, true)) {
      return true;
    }
    const lower = this.toLowerCase(normalized);
    const title = this.toTitleCase(lower);
    if (normalized === lower) {
      return false;
    }
    if (normalized === title) {
      return this.isForm(lower, true, true);
    }
    // A word all in capitals may be any word; another mixed case is only right as the dictionary writes it.
    return normalized === this.toUpperCase(normalized) && (this.isForm(lower, true, true) || this.isForm(title, true, true));
  }

  /**
  The dictionary's words closest to a word it does not know, best first: common mistakes the dictionary lists, then one
  wrong, missing, extra or swapped letter, then two words written as one, then words two edits away.
  */
  public suggest(word: string, maxCount: number): string[] {
    const normalized = this.normalize(word);
    const lower = this.toLowerCase(normalized);
    const suggestions = new Set<string>();
    const add = (candidate: string, canBeCompound: boolean): void => {
      for (const form of [candidate, this.toTitleCase(candidate)]) {
        if (suggestions.size < maxCount && form !== normalized && this.isSuggestible(form, canBeCompound)) {
          suggestions.add(form);
          return;
        }
      }
    };
    add(lower, false);
    for (const candidate of this.getReplacementCandidates(lower)) {
      add(candidate, true);
    }
    for (const candidate of this.getEdits(lower)) {
      add(candidate, false);
    }
    // Looking a compound word up is slow, so only the few edits that need no alphabet are tried as one.
    if (suggestions.size === 0 && this.rules.hasCompounds) {
      for (const candidate of getShorterEdits(lower)) {
        add(candidate, true);
      }
    }
    for (let index = MIN_SPLIT_LENGTH; index <= lower.length - MIN_SPLIT_LENGTH; index++) {
      add(`${lower.slice(0, index)} ${lower.slice(index)}`, false);
    }
    if (suggestions.size === 0 && lower.length >= MIN_FALLBACK_LENGTH) {
      for (const candidate of this.getDistantWords(lower)) {
        add(candidate, false);
      }
    }
    return [...suggestions].map((suggestion) => convert(this.matchCase(suggestion, normalized), this.rules.outputConversions));
  }

  /**
  @param line - A line of the `.dic` file.
  @param singleFlags - The one-set list of each flag set, shared by every word that has only that set.
  */
  private addLine(line: string, singleFlags: Map<ReadonlySet<string>, readonly ReadonlySet<string>[]>): void {
    // Morphological fields follow a tab, or a space and a two-letter tag.
    const entry = line.replace(/(?:\t| +[a-z]{2}:).*$/su, '').trim();
    if (entry === '') {
      return;
    }
    const { flags: flagText, word: rawWord } = splitWordAndFlags(entry);
    const word = this.rules.stripIgnored(rawWord);
    const flags = this.rules.parseFlags(flagText);
    const known = this.words.get(word);
    if (known) {
      this.words.set(word, [...known, flags]);
      return;
    }
    let single = singleFlags.get(flags);
    if (!single) {
      single = [flags];
      singleFlags.set(flags, single);
    }
    this.words.set(word, single);
  }

  /**
  Every way to read a word as a dictionary word with at most one prefix and two suffixes.
  */
  private *analyze(word: string): Generator<Analysis> {
    for (const flags of this.getHomonyms(word)) {
      yield { flags, prefix: null, suffixes: [] };
    }
    yield* this.analyzeSuffixes(word, null);
    const maxLength = Math.min(this.rules.longestPrefix, word.length);
    for (let length = 0; length <= maxLength; length++) {
      for (const prefix of this.rules.prefixes.get(word.slice(0, length)) ?? []) {
        const stem = prefix.removed + word.slice(length);
        if (!this.isStem(stem, prefix, word.length - length)) {
          continue;
        }
        for (const flags of this.getHomonyms(stem)) {
          if (flags.has(prefix.flag)) {
            yield { flags, prefix, suffixes: [] };
          }
        }
        if (prefix.isCrossProduct) {
          yield* this.analyzeSuffixes(stem, prefix);
        }
      }
    }
  }

  private *analyzeSuffixes(word: string, prefix: Affix | null): Generator<Analysis> {
    for (const { stem, suffix } of this.stripSuffix(word)) {
      if (prefix && !suffix.isCrossProduct) {
        continue;
      }
      for (const flags of this.getHomonyms(stem)) {
        if ((flags.has(suffix.flag) || prefix?.flags.has(suffix.flag)) && takesPrefix(prefix, flags, [suffix])) {
          yield { flags, prefix, suffixes: [suffix] };
        }
      }
      for (const inner of this.stripSuffix(stem)) {
        if (!inner.suffix.flags.has(suffix.flag)) {
          continue;
        }
        for (const flags of this.getHomonyms(inner.stem)) {
          if (flags.has(inner.suffix.flag) && takesPrefix(prefix, flags, [inner.suffix, suffix])) {
            yield { flags, prefix, suffixes: [inner.suffix, suffix] };
          }
        }
      }
    }
  }

  /**
  Whether the rest of a word, from `start`, reads as dictionary words written as one, each allowed where it stands.
  */
  private canCompound(word: string, start: number, partCount: number, failures: Set<string>): boolean {
    const failure = `${String(start)}:${String(partCount)}`;
    if (failures.has(failure)) {
      return false;
    }
    if (partCount > 0 && this.isCompoundPart(word.slice(start), 'COMPOUNDEND')) {
      return true;
    }
    const min = this.rules.compoundMin;
    for (let end = start + min; partCount < MAX_COMPOUND_PARTS - 1 && end <= word.length - min; end++) {
      if (this.isCompoundPart(word.slice(start, end), start === 0 ? 'COMPOUNDBEGIN' : 'COMPOUNDMIDDLE') && this.canCompound(word, end, partCount + 1, failures)) {
        return true;
      }
    }
    failures.add(failure);
    return false;
  }

  /**
  The dictionary's own words within two edits, the closest first: one pass over every word, so only for a word nothing
  closer was found for.
  */
  private getDistantWords(word: string): string[] {
    const wordsByDistance: string[][] = [[], [], []];
    for (const candidate of this.words.keys()) {
      if (Math.abs(candidate.length - word.length) <= MAX_FALLBACK_DISTANCE) {
        wordsByDistance[getEditDistance(word, this.toLowerCase(candidate))]?.push(candidate);
      }
    }
    return wordsByDistance.flat();
  }

  private *getEdits(word: string): Generator<string> {
    yield* getShorterEdits(word);
    const alphabet = [...new Set(this.toLowerCase(this.rules.getOption('TRY') || DEFAULT_ALPHABET))];
    for (let index = 0; index < word.length; index++) {
      for (const letter of alphabet) {
        yield word.slice(0, index) + letter + word.slice(index + 1);
      }
    }
    for (let index = 0; index <= word.length; index++) {
      for (const letter of alphabet) {
        yield word.slice(0, index) + letter + word.slice(index);
      }
    }
  }

  private getHomonyms(word: string): readonly ReadonlySet<string>[] {
    return this.words.get(word) ?? [];
  }

  /**
  The word with each common mistake the dictionary lists (`REP`) put right, one at a time. `^` and `$` tie a mistake to
  the start or the end of the word, and `_` stands for a space.
  */
  private *getReplacementCandidates(word: string): Generator<string> {
    for (const { from, to } of this.rules.replacements) {
      const pattern = from.replaceAll(/^\^|\$$/gu, '');
      for (let index = pattern === '' ? -1 : word.indexOf(pattern); index !== -1; index = word.indexOf(pattern, index + 1)) {
        const end = index + pattern.length;
        if ((!from.startsWith('^') || index === 0) && (!from.endsWith('$') || end === word.length)) {
          yield word.slice(0, index) + to.replaceAll('_', ' ') + word.slice(end);
        }
      }
    }
  }

  private hasFlag(analysis: Analysis, keyword: OptionKeyword): boolean {
    const flag = this.rules.getOption(keyword);
    return flag !== '' && (analysis.flags.has(flag) || hasAffixFlag(analysis, flag));
  }

  private isCompoundPart(word: string, position: Position): boolean {
    const permitFlag = this.rules.getOption('COMPOUNDPERMITFLAG');
    for (const analysis of this.analyze(word)) {
      const isAffixInside = (analysis.suffixes.length > 0 && position !== 'COMPOUNDEND') || (analysis.prefix !== null && position !== 'COMPOUNDBEGIN');
      if (
        (this.hasFlag(analysis, 'COMPOUNDFLAG') || this.hasFlag(analysis, position))
        && (!isAffixInside || hasAffixFlag(analysis, permitFlag))
        && !this.hasFlag(analysis, 'COMPOUNDFORBIDFLAG')
        && !this.hasFlag(analysis, 'FORBIDDENWORD')
        && !this.isUnfinished(analysis)
      ) {
        return true;
      }
    }
    return false;
  }

  /**
  Whether a word is right in exactly this letter case.

  @param word - The word.
  @param isFolded - Whether the case was folded from the one written, which a word that must keep its case does not allow.
  @param canBeCompound - Whether several words written as one count.
  */
  private isForm(word: string, isFolded: boolean, canBeCompound: boolean): boolean {
    let isRight = false;
    for (const analysis of this.analyze(word)) {
      if (this.hasFlag(analysis, 'FORBIDDENWORD')) {
        return false;
      }
      isRight ||= !this.hasFlag(analysis, 'ONLYINCOMPOUND') && !this.isUnfinished(analysis) && !(isFolded && this.hasFlag(analysis, 'KEEPCASE'));
    }
    return isRight || (canBeCompound && this.rules.hasCompounds && this.canCompound(word, 0, 0, new Set()));
  }

  private isStem(stem: string, affix: Affix, keptLength: number): boolean {
    return (keptLength > 0 || this.rules.isFullStrip) && (affix.condition?.test(stem) ?? true);
  }

  private isSuggestible(text: string, canBeCompound: boolean): boolean {
    const noSuggestFlag = this.rules.getOption('NOSUGGEST');
    return text.split(' ').every((word) => this.isForm(word, false, canBeCompound) && !this.getHomonyms(word).some((flags) => flags.has(noSuggestFlag)));
  }

  /**
  Whether a reading stops at a stem or affix that needs one more affix to be a word.
  */
  private isUnfinished(analysis: Analysis): boolean {
    const flag = this.rules.getOption('NEEDAFFIX');
    const { flags, prefix } = analysis;
    const suffix = analysis.suffixes.at(-1);
    if (!prefix && !suffix) {
      return flags.has(flag);
    }
    return [prefix, suffix].every((affix) => !affix || affix.flags.has(flag));
  }

  private matchCase(suggestion: string, word: string): string {
    if (word === this.toLowerCase(word)) {
      return suggestion;
    }
    return word === this.toUpperCase(word) ? this.toUpperCase(suggestion) : this.toTitleCase(suggestion);
  }

  private normalize(word: string): string {
    return this.rules.stripIgnored(convert(word.normalize('NFC'), this.rules.inputConversions));
  }

  private *stripSuffix(word: string): Generator<StrippedStem> {
    const maxLength = Math.min(this.rules.longestSuffix, word.length);
    for (let length = 0; length <= maxLength; length++) {
      const kept = word.slice(0, word.length - length);
      for (const suffix of this.rules.suffixes.get(word.slice(kept.length)) ?? []) {
        const stem = kept + suffix.removed;
        if (this.isStem(stem, suffix, kept.length)) {
          yield { stem, suffix };
        }
      }
    }
  }

  private toLowerCase(word: string): string {
    return this.isTurkic() ? word.toLocaleLowerCase('tr') : word.toLowerCase();
  }

  private toTitleCase(word: string): string {
    const [first = ''] = word;
    return this.toUpperCase(first) + word.slice(first.length);
  }

  private toUpperCase(word: string): string {
    return this.isTurkic() ? word.toLocaleUpperCase('tr') : word.toUpperCase();
  }

  /**
  Whether the language has a dotted and a dotless `i`, which upper-case differently.
  */
  private isTurkic(): boolean {
    return TURKIC_LANGUAGES.has(this.rules.getOption('LANG').replace(/[-_].*$/u, ''));
  }
}

/**
The number of letters to insert, delete, replace or swap with the next one to turn a word into another, or 3 once it is
surely more than 2.
*/
export function getEditDistance(left: string, right: string): number {
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: right.length + 1 }, (_value, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
      const isSame = left[leftIndex - 1] === right[rightIndex - 1];
      let distance = Math.min(at(previous, rightIndex) + 1, at(current, rightIndex - 1) + 1, at(previous, rightIndex - 1) + (isSame ? 0 : 1));
      if (leftIndex > 1 && rightIndex > 1 && left[leftIndex - 1] === right[rightIndex - 2] && left[leftIndex - 2] === right[rightIndex - 1]) {
        distance = Math.min(distance, at(beforePrevious, rightIndex - 2) + 1);
      }
      current.push(distance);
    }
    if (Math.min(...current) > MAX_FALLBACK_DISTANCE) {
      break;
    }
    beforePrevious = previous;
    previous = current;
    if (leftIndex === left.length) {
      return Math.min(at(current, right.length), MAX_FALLBACK_DISTANCE + 1);
    }
  }
  return MAX_FALLBACK_DISTANCE + 1;
}

function at(row: readonly number[], index: number): number {
  return ensureNonNullable(row[index]);
}

/**
Replaces every listed text, the longest first at each place.
*/
function convert(word: string, conversions: readonly Replacement[]): string {
  let result = '';
  for (let index = 0; index < word.length;) {
    const conversion = conversions.find(({ from }) => word.startsWith(from, index));
    result += conversion ? conversion.to : word.charAt(index);
    index += conversion ? conversion.from.length : 1;
  }
  return result;
}

/**
Compiles an affix condition, a small subset of regular expressions: letters, `.`, `[abc]` and `[^abc]`, with `-` taken
literally.
*/
function createCondition(condition: string, isPrefix: boolean): null | RegExp {
  if (condition === '.') {
    return null;
  }
  const source = condition.replaceAll(/(?<!\[)\^|[-\\$*+?(){}|/]/gu, String.raw`\$&`);
  try {
    return new RegExp(isPrefix ? `^${source}` : `${source}$`, 'u');
  } catch {
    // A condition that does not compile holds nothing back.
    return null;
  }
}

function getNextLineStart(text: string, start: number): number {
  const newLineIndex = text.indexOf('\n', start);
  return newLineIndex === -1 ? text.length : newLineIndex + 1;
}

/**
The words one edit away that need no alphabet: two neighbors swapped, or one letter fewer.
*/
function *getShorterEdits(word: string): Generator<string> {
  for (let index = 0; index < word.length - 1; index++) {
    yield word.slice(0, index) + word.charAt(index + 1) + word.charAt(index) + word.slice(index + 2);
  }
  for (let index = 0; index < word.length; index++) {
    yield word.slice(0, index) + word.slice(index + 1);
  }
}

function hasAffixFlag(analysis: Analysis, flag: string): boolean {
  return [analysis.prefix, ...analysis.suffixes].some((affix) => affix?.flags.has(flag));
}

/**
Reads a table of replacements, whose first line holds its count only. `0` stands for nothing.
*/
function readReplacements(lines: readonly (readonly string[])[], keyword: string): Replacement[] {
  return lines.filter((fields) => fields[0] === keyword).slice(1).flatMap(([, from = '', to = '']) => from === '' ? [] : [{ from, to: to === '0' ? '' : to }]);
}

function sortLongestFirst(replacements: readonly Replacement[]): Replacement[] {
  return [...replacements].sort((left, right) => right.from.length - left.from.length);
}

function splitWordAndFlags(entry: string): WordAndFlags {
  // A slash inside a word is written as `\/`.
  const slashIndex = entry.search(/(?<!\\)\//u);
  const word = slashIndex === -1 ? entry : entry.slice(0, slashIndex);
  return { flags: slashIndex === -1 ? '' : entry.slice(slashIndex + 1), word: word.replaceAll(String.raw`\/`, '/') };
}

/**
Whether a prefix may stand on a word: its dictionary word or one of its suffixes takes it. No prefix always may.
*/
function takesPrefix(prefix: Affix | null, flags: ReadonlySet<string>, suffixes: readonly Affix[]): boolean {
  return !prefix || flags.has(prefix.flag) || suffixes.some((suffix) => suffix.flags.has(prefix.flag));
}
