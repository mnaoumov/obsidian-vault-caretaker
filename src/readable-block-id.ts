// Cspell:words shch
/**
Readable block ids: words that say what the block is, in the only characters Obsidian accepts in a block id.
*/

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

/**
The most words a proposed id keeps, so a long line does not become a long id.
*/
export const MAX_BLOCK_ID_WORDS = 6;

/**
The longest proposed id, before its number; a word that would pass it is left out.
*/
export const MAX_BLOCK_ID_LENGTH = 40;

const RANDOM_BLOCK_ID_LENGTH = 6;
const RADIX_36 = 36;
/**
`Math.random().toString(36)` starts with `0.`.
*/
const RANDOM_DIGITS_START = 2;

/**
Ukrainian letters by the national romanization (Cabinet of Ministers resolution 55 of 2010), plus the Russian letters
it lacks. Each entry is the letter inside a word, then at the start of a word where that differs.
*/
const CYRILLIC_LETTERS: Readonly<Record<string, readonly [string, string?]>> = {
  а: ['a'],
  б: ['b'],
  в: ['v'],
  г: ['h'],
  ґ: ['g'],
  д: ['d'],
  е: ['e'],
  ё: ['io', 'yo'],
  є: ['ie', 'ye'],
  ж: ['zh'],
  з: ['z'],
  и: ['y'],
  і: ['i'],
  ї: ['i', 'yi'],
  й: ['i', 'y'],
  к: ['k'],
  л: ['l'],
  м: ['m'],
  н: ['n'],
  о: ['o'],
  п: ['p'],
  р: ['r'],
  с: ['s'],
  т: ['t'],
  у: ['u'],
  ф: ['f'],
  х: ['kh'],
  ц: ['ts'],
  ч: ['ch'],
  ш: ['sh'],
  щ: ['shch'],
  ъ: [''],
  ы: ['y'],
  ь: [''],
  э: ['e'],
  ю: ['iu', 'yu'],
  я: ['ia', 'ya']
};

/**
A rename of one block id in one note.
*/
export interface BlockIdRename {
  readonly newId: string;
  readonly oldId: string;
  readonly path: string;
}

interface FirstLink {
  readonly notePath: null | string;
  readonly raw: string;
  readonly text: string;
}

/**
A random id such as Obsidian's `Copy link to block` writes, used where no words fit the block.
*/
export function createRandomBlockId(): string {
  let id = '';
  while (id.length < RANDOM_BLOCK_ID_LENGTH) {
    id += Math.random().toString(RADIX_36).slice(RANDOM_DIGITS_START);
  }
  return id.slice(0, RANDOM_BLOCK_ID_LENGTH);
}

/**
Whether Obsidian accepts the text as a block id: Latin letters, digits and dashes.
*/
export function isValidBlockId(id: string): boolean {
  return /^[\dA-Za-z-]+$/u.test(id);
}

/**
The other block whose id the new one numbers past: when `photo` is taken and the new id is `photo-2`, that block becomes
`photo-1`, since numbering starts at 1 as soon as the words fit several blocks. Nothing when `photo-1` is taken too, or
the number is not 2 (a date such as `report-2026-02` is not a number past `report-2026`).
*/
export function planSiblingRename(newId: string, otherIds: Iterable<string>): null | string {
  const base = /^(?<base>.+)-2$/u.exec(newId)?.groups?.['base'];
  if (base === undefined) {
    return null;
  }
  const ids = [...otherIds];
  const sibling = ids.find((id) => id.toLowerCase() === base.toLowerCase());
  const isOneTaken = ids.some((id) => id.toLowerCase() === `${base}-1`.toLowerCase());
  return sibling === undefined || isOneTaken ? null : sibling;
}

/**
Numbers the words against the note's other block ids: the words alone when no other block has them, else the next
number, starting at 2 when an unnumbered block has them (that block is renamed to 1, {@link planSiblingRename}).
*/
export function proposeBlockId(words: string, otherIds: Iterable<string>): string {
  if (!words) {
    return '';
  }
  const ids = toLowerSet(otherIds);
  const prefix = `${words}-`;
  let maxNumber = ids.has(words) ? 1 : 0;
  for (const id of ids) {
    const suffix = id.startsWith(prefix) ? id.slice(prefix.length) : '';
    if (/^[1-9]\d*$/u.test(suffix)) {
      maxNumber = Math.max(maxNumber, Number(suffix));
    }
  }
  return maxNumber === 0 ? words : `${words}-${String(maxNumber + 1)}`;
}

/**
Proposes the words of a block id from a line: the text the first link or embed on it shows (its own text, else the
name of the note it names; never an attachment's file name, which says nothing), else the line's own text without its
Markdown markers. Nothing when no words fit, as for an embed of a randomly named file with no text.
*/
export function proposeBlockIdWords(line: string): string {
  const text = stripBlockId(line);
  const link = readFirstLink(text);
  const noteName = link?.notePath?.split('/').at(-1)?.replace(/\.md$/iu, '') ?? '';
  const linkText = link?.text ?? '';
  const linkWords = toBlockIdWords(linkText === '' ? noteName : linkText);
  return linkWords || toBlockIdWords(stripMarkdown(link ? text.replace(link.raw, ' ') : text));
}

/**
Turns any text into block id words: Cyrillic transliterated, accents dropped, lowercase, one dash between words, at
most {@link MAX_BLOCK_ID_WORDS} words and {@link MAX_BLOCK_ID_LENGTH} characters.
*/
export function toBlockIdWords(text: string): string {
  const words = transliterate(text.toLowerCase())
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\da-z]+/u)
    .filter(Boolean);
  let result = '';
  for (const word of words.slice(0, MAX_BLOCK_ID_WORDS)) {
    const next = result ? `${result}-${word}` : word;
    if (next.length > MAX_BLOCK_ID_LENGTH) {
      break;
    }
    result = next;
  }
  return result || (words[0]?.slice(0, MAX_BLOCK_ID_LENGTH) ?? '');
}

/**
Transliterates Ukrainian and Russian letters; every other character is kept, apostrophes inside a word dropped.
*/
export function transliterate(text: string): string {
  let result = '';
  let isWordStart = true;
  let previous = '';
  for (const character of text) {
    const lower = character.toLowerCase();
    const letter = CYRILLIC_LETTERS[lower];
    if (letter) {
      // The romanization writes `зг` as `zgh`, so it is not read as `zh`.
      const latin = lower === 'г' && previous === 'з' ? 'gh' : (isWordStart ? letter[1] ?? letter[0] : letter[0]);
      result += lower === character ? latin : capitalize(latin);
      isWordStart = false;
    } else if (/['’ʼ]/u.test(character) && !isWordStart) {
      // An apostrophe inside a word is not romanized.
    } else {
      result += character;
      isWordStart = !/[\p{L}\p{N}]/u.test(character);
    }
    previous = lower;
  }
  return result;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function readFirstLink(line: string): FirstLink | null {
  const wikilink = /!?\[\[(?<target>[^\]|]*)(?:\|(?<alias>[^\]]*))?\]\]/u.exec(line);
  const markdownLink = /!?\[(?<text>[^\]]*)\]\((?<target><[^>]*>|[^)\s]*)[^)]*\)/u.exec(line);
  const first = [wikilink, markdownLink].filter((match) => match !== null).sort((left, right) => left.index - right.index)[0];
  if (!first) {
    return null;
  }
  // Both patterns always capture their named groups, and `split` always gives a first part.
  const groups = ensureNonNullable(first.groups);
  const rawTarget = ensureNonNullable(groups['target']).replaceAll(/^<|>$/gu, '');
  let target = ensureNonNullable(rawTarget.split('#', 1)[0]);
  try {
    target = decodeURIComponent(target);
  } catch {
    // The raw text is used as written.
  }
  const isNote = target !== '' && (!/\.[^./]+$/u.test(target) || /\.md$/iu.test(target));
  return {
    notePath: isNote ? target : null,
    raw: first[0],
    text: first === wikilink ? groups['alias'] ?? '' : ensureNonNullable(groups['text'])
  };
}

function stripBlockId(line: string): string {
  return line.replace(/(?:^|[\t ])\^[\dA-Za-z-]*[\t ]*\r?$/u, '');
}

function stripMarkdown(line: string): string {
  return line
    .replace(/^[\t ]*(?:>[\t ]?)*/u, '')
    .replace(/^[\t ]*(?:[-*+]|\d+[.)])[\t ]+(?:\[.\][\t ]+)?/u, '')
    .replace(/^#{1,6}[\t ]+/u, '')
    .replaceAll(/<[^>]+>/gu, ' ')
    .replaceAll(/\[\^[^\]]*\]/gu, ' ');
}

function toLowerSet(ids: Iterable<string>): Set<string> {
  return new Set([...ids].map((id) => id.toLowerCase()));
}
