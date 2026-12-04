import {
  describe,
  expect,
  it
} from 'vitest';

import {
  findExternalUrls,
  trimUrl
} from './external-urls.ts';

function urls(content: string): string[] {
  return findExternalUrls(content).map((url) => url.url);
}

describe('findExternalUrls', () => {
  it('reads a Markdown link, an angle-bracket link, a bare address and an HTML attribute without their delimiters', () => {
    expect(urls('[Docs](https://example.com/docs) and <https://example.com/a> or https://example.com/b. <a href="https://example.com/c">c</a>')).toEqual([
      'https://example.com/docs',
      'https://example.com/a',
      'https://example.com/b',
      'https://example.com/c'
    ]);
  });

  it('keeps parentheses the address opens itself, and the original address inside an archive link', () => {
    expect(urls('[Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) and https://web.archive.org/web/https://example.com/old')).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
      'https://web.archive.org/web/https://example.com/old'
    ]);
  });

  it('skips code blocks, code spans, a scheme with no host and an address glued to a word', () => {
    expect(urls('```\nhttps://example.com/code\n```\n\n`https://example.com/span` https:// xhttps://example.com/glued')).toEqual([]);
  });

  it('gives each address its line, column and offset', () => {
    const [url] = findExternalUrls('Intro\n\nSee https://example.com/x');
    expect(url?.position.start).toEqual({ col: 4, line: 2, offset: 11 });
    expect(url?.position.end.offset).toBe(11 + 'https://example.com/x'.length);
  });

  it('cuts an address at a table cell border', () => {
    expect(urls('| https://example.com/a|next |')).toEqual(['https://example.com/a']);
  });
});

describe('trimUrl', () => {
  it('drops trailing punctuation and an unmatched closing bracket', () => {
    expect(trimUrl('https://example.com/a).')).toBe('https://example.com/a');
    expect(trimUrl('https://example.com/a]')).toBe('https://example.com/a');
    expect(trimUrl('https://example.com/[a]')).toBe('https://example.com/[a]');
    expect(trimUrl('')).toBe('');
  });
});
