import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it
} from 'vitest';

import { splitItemName } from './path-name-repair.ts';

describe('splitItemName', () => {
  it('splits a given name at its last dot, keeping a leading dot or no dot in the basename', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const file = await app.vault.create('a.md', '');
    expect(splitItemName(file, 'b.c.png')).toEqual({ basename: 'b.c', extension: 'png' });
    expect(splitItemName(file, '.hidden')).toEqual({ basename: '.hidden', extension: '' });
    expect(splitItemName(file, 'plain')).toEqual({ basename: 'plain', extension: '' });
    const folder = await app.vault.createFolder('F.x');
    expect(splitItemName(folder)).toEqual({ basename: 'F.x', extension: '' });
    expect(splitItemName(folder, 'G.y')).toEqual({ basename: 'G.y', extension: '' });
  });
});
