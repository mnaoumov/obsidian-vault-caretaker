import {
  describe,
  expect,
  it
} from 'vitest';

import {
  createFolderScope,
  describeScope,
  isInScope,
  VAULT_SCOPE
} from './check-scope.ts';

describe('Check scope', () => {
  it('covers a file, a folder with its own name and everything under it, or the vault', () => {
    expect(isInScope('A/B.md', { kind: 'file', path: 'A/B.md' })).toBe(true);
    expect(isInScope('A/C.md', { kind: 'file', path: 'A/B.md' })).toBe(false);
    expect(isInScope('A', { kind: 'folder', path: 'A' })).toBe(true);
    expect(isInScope('A/B/C.md', { kind: 'folder', path: 'A' })).toBe(true);
    expect(isInScope('AB/C.md', { kind: 'folder', path: 'A' })).toBe(false);
    expect(isInScope('Anything.md', VAULT_SCOPE)).toBe(true);
  });

  it('treats the root folder as the vault and names each scope', () => {
    expect(createFolderScope('/')).toBe(VAULT_SCOPE);
    expect(createFolderScope('A')).toEqual({ kind: 'folder', path: 'A' });
    expect(describeScope(VAULT_SCOPE)).toBe('the entire vault');
    expect(describeScope({ kind: 'folder', path: 'A' })).toBe('A');
  });
});
