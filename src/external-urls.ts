import type { Pos } from 'obsidian';

import { readProseText } from './syntax-checks.ts';

/**
One web address written in a note.
*/
export interface ExternalUrl {
  readonly position: Pos;
  /**
  The address exactly as written in the note.
  */
  readonly url: string;
}

/**
Characters that end an address: whitespace, and the delimiters Markdown, HTML and tables put around one.
*/
const URL_STOP_PATTERN = /[\s"<>`|]/u;
const URL_START_PATTERN = /https?:\/\//giu;
const WORD_CHARACTER_PATTERN = /[\p{L}\p{N}_]/u;
const TRAILING_PUNCTUATION = new Set(['_', ',', ';', ':', '!', '?', '.', '\'', '*', '~']);
const CLOSING_BRACKETS: Readonly<Record<string, string>> = { ')': '(', ']': '[' };

/**
Finds every `http` and `https` address in a note, outside code blocks and code spans, in source order.

Obsidian's metadata cache lists only links into the vault, so external addresses are read from the text. An address is
cut where whitespace, a quote, `<`, `>`, a backtick or `|` ends it, then loses its trailing punctuation and any `)` or
`]` it does not open itself, the way GitHub-flavored Markdown ends an autolink. So the address of `[text](url)`, of
`<url>` and of a bare `url.` are all read without the Markdown around them.

An address written inside another one, such as the original address in a Wayback Machine link, is part of that one.
*/
export function findExternalUrls(content: string): ExternalUrl[] {
  const { locate, segments } = readProseText(content);
  const urls: ExternalUrl[] = [];
  for (const segment of segments) {
    let previousEnd = segment.start;
    for (const match of content.slice(segment.start, segment.end).matchAll(URL_START_PATTERN)) {
      const start = segment.start + match.index;
      if (start < previousEnd || WORD_CHARACTER_PATTERN.test(content.charAt(start - 1)) || segment.codeSpans.some((span) => span.start <= start && start < span.end)) {
        continue;
      }
      let end = start + match[0].length;
      while (end < segment.end && !URL_STOP_PATTERN.test(content.charAt(end))) {
        end++;
      }
      const url = trimUrl(content.slice(start, end));
      if (url.length <= match[0].length) {
        continue;
      }
      previousEnd = start + url.length;
      urls.push({ position: { end: locate(previousEnd), start: locate(start) }, url });
    }
  }
  return urls;
}

/**
Drops what follows an address in prose rather than belonging to it.
*/
export function trimUrl(text: string): string {
  let url = text;
  for (;;) {
    const last = url.at(-1) ?? '';
    const opening = CLOSING_BRACKETS[last];
    const isUnmatchedBracket = opening !== undefined && countCharacter(url, last) > countCharacter(url, opening);
    if (!TRAILING_PUNCTUATION.has(last) && !isUnmatchedBracket) {
      return url;
    }
    url = url.slice(0, -1);
  }
}

function countCharacter(text: string, character: string): number {
  return text.split(character).length - 1;
}
