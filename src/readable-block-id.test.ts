// Cspell:words Ekho Lyst Shchastia Yaroshenko Yevhen Yizhak Yosyp Yuliia Zghorany lyst miach mylo piat résumé sezd yolka Євген Їжак Згорани Йосип Лист Щастя Юлія Ярошенко лист мыло съезд ёлка
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  createRandomBlockId,
  isValidBlockId,
  MAX_BLOCK_ID_LENGTH,
  planSiblingRename,
  proposeBlockId,
  proposeBlockIdWords,
  toBlockIdWords,
  transliterate
} from './readable-block-id.ts';

describe('transliterate', () => {
  it('romanizes Ukrainian by the national table, with the word-start forms', () => {
    expect(transliterate('Лист від')).toBe('Lyst vid');
    expect(transliterate('Юлія Ярошенко')).toBe('Yuliia Yaroshenko');
    expect(transliterate('Їжак Євген Йосип')).toBe('Yizhak Yevhen Yosyp');
    expect(transliterate('Згорани Щастя')).toBe('Zghorany Shchastia');
    expect(transliterate('п\'ять м’яч')).toBe('piat miach');
  });

  it('romanizes the Russian letters the Ukrainian table lacks, and keeps everything else', () => {
    expect(transliterate('съезд ёлка Эхо мыло')).toBe('sezd yolka Ekho mylo');
    expect(transliterate('Photo 1, ok')).toBe('Photo 1, ok');
  });
});

describe('toBlockIdWords', () => {
  it('writes lowercase Latin words with one dash between them', () => {
    expect(toBlockIdWords('Лист від 2026-10-02')).toBe('lyst-vid-2026-10-02');
    expect(toBlockIdWords('  Café — résumé!! ')).toBe('cafe-resume');
    expect(toBlockIdWords('***')).toBe('');
    expect(toBlockIdWords('日本語')).toBe('');
  });

  it('keeps at most six words and the length limit', () => {
    expect(toBlockIdWords('one two three four five six seven')).toBe('one-two-three-four-five-six');
    const long = toBlockIdWords('internationalization standardization documentation');
    expect(long.length).toBeLessThanOrEqual(MAX_BLOCK_ID_LENGTH);
    expect(long).toBe('internationalization-standardization');
    expect(toBlockIdWords('a'.repeat(MAX_BLOCK_ID_LENGTH + 5))).toHaveLength(MAX_BLOCK_ID_LENGTH);
  });
});

describe('proposeBlockIdWords', () => {
  it('takes the text of the first link or embed on the line', () => {
    expect(proposeBlockIdWords('![Лист від 2026-10-02](<./!!files/Note/h7r2k9m4x1q6.pdf>) ^k3x9q2')).toBe('lyst-vid-2026-10-02');
    expect(proposeBlockIdWords('- See [[Court/Reply.md|court reply]] and [[Other]]')).toBe('court-reply');
    expect(proposeBlockIdWords('See [[Court reply]] for details')).toBe('court-reply');
    expect(proposeBlockIdWords('See [](Court%20reply.md) here')).toBe('court-reply');
    expect(proposeBlockIdWords('[[Second|second]] after [first](First.md)')).toBe('second');
    expect(proposeBlockIdWords('[first](First.md) before [[Second|second]]')).toBe('first');
  });

  it('takes the line text when the link shows no words, never an attachment file name', () => {
    expect(proposeBlockIdWords('![](h7r2k9m4x1q6.pdf) House photo')).toBe('house-photo');
    expect(proposeBlockIdWords('![](h7r2k9m4x1q6.pdf)')).toBe('');
  });

  it('drops Markdown markers and the block id', () => {
    expect(proposeBlockIdWords('> - [ ] Call the bank ^abc123')).toBe('call-the-bank');
    expect(proposeBlockIdWords('1. First <b>step</b>')).toBe('first-step');
    expect(proposeBlockIdWords('## Summary')).toBe('summary');
  });
});

describe('proposeBlockId', () => {
  it('keeps the words alone when no other block has them', () => {
    expect(proposeBlockId('photo', ['court-reply'])).toBe('photo');
    expect(proposeBlockId('', ['photo'])).toBe('');
  });

  it('numbers past the other blocks that have the words', () => {
    expect(proposeBlockId('photo', ['Photo'])).toBe('photo-2');
    expect(proposeBlockId('photo', ['photo-1', 'photo-3'])).toBe('photo-4');
    expect(proposeBlockId('photo', ['photo-01', 'photographs'])).toBe('photo');
  });
});

describe('planSiblingRename', () => {
  it('renames the unnumbered block to 1 when the new id is number 2', () => {
    expect(planSiblingRename('photo-2', ['photo', 'other'])).toBe('photo');
    expect(planSiblingRename('photo-2', ['Photo'])).toBe('Photo');
  });

  it('leaves the other block alone otherwise', () => {
    expect(planSiblingRename('photo-2', ['photo', 'photo-1'])).toBeNull();
    expect(planSiblingRename('photo-3', ['photo'])).toBeNull();
    expect(planSiblingRename('report-2026-02', ['report-2026'])).toBeNull();
    expect(planSiblingRename('photo', ['photo-1'])).toBeNull();
  });
});

describe('block id characters', () => {
  it('accepts Latin letters, digits and dashes only', () => {
    expect(isValidBlockId('court-reply-1')).toBe(true);
    expect(isValidBlockId('Abc')).toBe(true);
    expect(isValidBlockId('')).toBe(false);
    expect(isValidBlockId('лист')).toBe(false);
    expect(isValidBlockId('a_b')).toBe(false);
  });

  it('makes random ids of six base-36 characters', () => {
    for (let index = 0; index < 20; index++) {
      expect(createRandomBlockId()).toMatch(/^[\da-z]{6}$/u);
    }
  });
});
