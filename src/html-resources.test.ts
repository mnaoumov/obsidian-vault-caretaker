// @vitest-environment jsdom

import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it
} from 'vitest';

import type { HtmlRange } from './advanced-metadata-cache.ts';

import {
  findMissingHtmlResources,
  getHtmlResourceRanges
} from './html-resources.ts';

const NOTE_PATH = 'Folder/Note.md';

describe('getHtmlResourceRanges', () => {
  it('keeps only opening html-namespace img, audio, video and source tags', () => {
    const kept = [tag('<img src="a.png">', 'img'), tag('<audio src="a.mp3">', 'audio'), tag('<video src="a.mp4">', 'video'), tag('<source src="a.ogg">', 'source')];
    const dropped: HtmlRange[] = [
      tag('<iframe src="a.html">', 'iframe'),
      { ...tag('</video>', 'video'), isClosing: true },
      { ...tag('<img src="a.png">', 'img'), namespace: 'svg' },
      { ...tag('<p><img src="a.png"></p>', 'img'), kind: 'block', tagName: null }
    ];
    expect(getHtmlResourceRanges([...dropped, ...kept])).toEqual(kept);
  });
});

describe('findMissingHtmlResources', () => {
  it('reports each vault src the reading view cannot resolve, in every form', async () => {
    const app = App.createConfigured__().asOriginalType__();
    await app.vault.createFolder('Folder');
    await app.vault.createFolder('Folder/!!files');
    await app.vault.create(NOTE_PATH, '');
    await app.vault.createBinary('Folder/!!files/present.png', new ArrayBuffer(0));
    await app.vault.createBinary('Folder/!!files/при вет.png', new ArrayBuffer(0));
    await app.vault.createBinary('Root.png', new ArrayBuffer(0));
    const ranges = [
      // Resolved: vault-rooted, a bare name, percent-encoded, and sources outside the vault. The note-relative forms are
      // proved against Obsidian's own resolver in the desktop integration test.
      tag('<img src="Folder/!!files/present.png">', 'img'),
      tag('<img src="Root.png">', 'img'),
      tag('<img src="Folder/!!files/%D0%BF%D1%80%D0%B8%20%D0%B2%D0%B5%D1%82.png">', 'img'),
      tag('<img src="https://example.com/missing.png">', 'img'),
      tag('<img src="data:image/png;base64,AAAA">', 'img'),
      tag('<img alt="no source">', 'img'),
      // Missing: note-relative, parent-relative, vault-rooted, percent-encoded, and double-encoded.
      tag('<img src="!!files/gone.png">', 'img'),
      tag('<audio src="../Other/gone.mp3">', 'audio'),
      tag('<video src="Folder/!!files/gone.mp4">', 'video'),
      tag('<source src="!!files/%D0%BA.ogg">', 'source'),
      tag('<img src="!!files/80px-%25D0%259B.png">', 'img'),
      tag('<img src="!!files/a&amp;b.png">', 'img')
    ];
    const missing = findMissingHtmlResources({ app, ranges, sourcePath: NOTE_PATH });
    expect(missing.map((resource) => resource.src)).toEqual([
      '!!files/gone.png',
      '../Other/gone.mp3',
      'Folder/!!files/gone.mp4',
      '!!files/%D0%BA.ogg',
      '!!files/80px-%25D0%259B.png',
      '!!files/a&b.png'
    ]);
    expect(missing[1]?.range.tagName).toBe('audio');
  });
});

function tag(html: string, tagName: string): HtmlRange {
  return {
    html,
    isClosing: false,
    kind: 'tag',
    namespace: 'html',
    position: {
      end: { col: html.length, line: 0, offset: html.length },
      start: { col: 0, line: 0, offset: 0 }
    },
    tagName
  };
}
