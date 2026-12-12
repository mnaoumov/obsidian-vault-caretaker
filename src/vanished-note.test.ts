import type {
  App as AppOriginal,
  TFile
} from 'obsidian';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it
} from 'vitest';

import {
  isFileNotFoundError,
  isNoteGone,
  isVanishedNoteFailure
} from './vanished-note.ts';

interface CauseHolder {
  readonly cause?: unknown;
}

interface NoteFixture {
  readonly app: AppOriginal;
  readonly note: TFile;
}

async function createNote(): Promise<NoteFixture> {
  const app: AppOriginal = App.createConfigured__().asOriginalType__();
  await app.vault.createFolder('Folder');
  const note = await app.vault.create('Folder/Note.md', '');
  return { app, note };
}

describe('isNoteGone', () => {
  it('is false for a listed note and for one renamed inside the vault', async () => {
    const { app, note } = await createNote();
    expect(isNoteGone(app, note)).toBe(false);
    await app.vault.rename(note, 'Folder/Renamed.md');
    expect(isNoteGone(app, note)).toBe(false);
  });

  it('is true for a deleted note, and for one replaced by a new file at its path', async () => {
    const { app, note } = await createNote();
    await app.vault.delete(note);
    expect(isNoteGone(app, note)).toBe(true);
    await app.vault.create('Folder/Note.md', 'again');
    expect(ensureNonNullable(app.vault.getFileByPath('Folder/Note.md'))).not.toBe(note);
    expect(isNoteGone(app, note)).toBe(true);
  });
});

describe('isFileNotFoundError', () => {
  it('finds ENOENT on the error or anywhere in its cause chain', () => {
    const enoent = Object.assign(new Error('missing'), { code: 'ENOENT' });
    expect(isFileNotFoundError(enoent)).toBe(true);
    expect(isFileNotFoundError(new Error('outer', { cause: new Error('middle', { cause: enoent }) }))).toBe(true);
  });

  it('is false for other errors, non-objects and a cause cycle', () => {
    const cyclic: CauseHolder = {
      get cause(): CauseHolder {
        return cyclic;
      }
    };
    expect(isFileNotFoundError(Object.assign(new Error('busy'), { code: 'EBUSY' }))).toBe(false);
    expect(isFileNotFoundError('ENOENT')).toBe(false);
    expect(isFileNotFoundError(null)).toBe(false);
    expect(isFileNotFoundError(cyclic)).toBe(false);
  });
});

describe('isVanishedNoteFailure', () => {
  it('is true when the note is gone or the error is ENOENT, and false otherwise', async () => {
    const { app, note } = await createNote();
    expect(isVanishedNoteFailure(app, note, new Error('other'))).toBe(false);
    expect(isVanishedNoteFailure(app, note, Object.assign(new Error('missing'), { code: 'ENOENT' }))).toBe(true);
    await app.vault.delete(note);
    expect(isVanishedNoteFailure(app, note, new Error('other'))).toBe(true);
  });
});
