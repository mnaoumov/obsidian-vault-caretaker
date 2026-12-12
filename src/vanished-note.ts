import type {
  App,
  TFile
} from 'obsidian';

/**
The fields of a thrown value that tell a file-system error and its cause.
*/
interface ErrorFields {
  readonly cause?: unknown;
  readonly code?: unknown;
}

/**
Whether an error, or any error in its `cause` chain, is a file-system "no such file" error (`ENOENT`), as a read of a file removed under it fails.
*/
export function isFileNotFoundError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error;
  while (isErrorFields(current) && !seen.has(current)) {
    seen.add(current);
    if (current.code === 'ENOENT') {
      return true;
    }
    current = current.cause;
  }
  return false;
}

/**
Whether a note a check listed has left the vault since: deleted, or moved by something outside Obsidian, which the vault sees as a deletion and a new file. A rename inside Obsidian keeps the same file object at its new path, so it is not gone.
*/
export function isNoteGone(app: App, note: TFile): boolean {
  return app.vault.getAbstractFileByPath(note.path) !== note;
}

/**
Whether a step of a check that failed on a note failed because the note changed under it, rather than for a reason worth reporting.
*/
export function isVanishedNoteFailure(app: App, note: TFile, error: unknown): boolean {
  return isNoteGone(app, note) || isFileNotFoundError(error);
}

function isErrorFields(value: unknown): value is ErrorFields {
  return typeof value === 'object' && value !== null;
}
