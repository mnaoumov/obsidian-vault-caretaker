import type { Transaction } from '@codemirror/state';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

/**
A single typed character is never taken for an input-method paste, even when it equals the cut.
*/
const MINIMUM_INPUT_METHOD_PASTE_LENGTH = 2;

/**
Evidence for a block id edited in place. Either id is empty while its name is being retyped.
*/
export interface BlockIdEdit {
  readonly newId: string;
  readonly offset: number;
  readonly oldId: string;
}

/**
A single cut deletion matched to one paste insertion.
*/
export interface CutPaste {
  readonly from: number;
  readonly text: string;
  readonly to: number;
}

/**
Evidence for an isolated heading edit; metadata validates its meaning before writing.
*/
export interface HeadingEdit {
  readonly newName: string;
  readonly offset: number;
  readonly oldName: string;
}

interface BlockIdLine {
  readonly id: string;
  readonly prefix: string;
}

interface ChangedLine {
  readonly index: number;
  readonly newLines: readonly string[];
  readonly offset: number;
  readonly oldLines: readonly string[];
}

interface HeadingLine {
  readonly level: string;
  readonly name: string;
}

interface TextChange {
  readonly from: number;
  readonly inserted: string;
  readonly text: string;
  readonly to: number;
}

/**
Counts the lines that define a block id. Obsidian matches block ids case-insensitively, and its cache keeps only one
entry for a duplicated id. An id inside code only makes the count larger, so it can prevent a repair, never cause a wrong one.
*/
export function countBlockIds(content: string, id: string): number {
  return content.split('\n').filter((line) => readBlockIdLine(line)?.id.toLowerCase() === id.toLowerCase()).length;
}

/**
Refuses changes outside a single block id, including a change of the text before it, and an id added or removed whole.
*/
export function detectBlockIdEdit(before: string, after: string): BlockIdEdit | null {
  const change = findChangedLine(before, after);
  const oldLine = change && readBlockIdLine(ensureNonNullable(change.oldLines[change.index]));
  const newLine = change && readBlockIdLine(ensureNonNullable(change.newLines[change.index]));
  return !oldLine || oldLine.prefix !== newLine?.prefix || oldLine.id === newLine.id
    ? null
    : { newId: newLine.id, offset: change.offset, oldId: oldLine.id };
}

/**
Refuses changes outside a single heading line, including heading insertion and deletion.
*/
export function detectHeadingEdit(before: string, after: string): HeadingEdit | null {
  const change = findChangedLine(before, after);
  if (!change) {
    return null;
  }
  const { index, newLines, offset, oldLines } = change;
  const oldHeading = readHeadingLine(ensureNonNullable(oldLines[index]), oldLines[index + 1]);
  const newHeading = readHeadingLine(ensureNonNullable(newLines[index]), newLines[index + 1]);
  return !newHeading || oldHeading?.level !== newHeading.level || oldHeading.name === newHeading.name
    ? null
    : { newName: newHeading.name, offset, oldName: oldHeading.name };
}

/**
An Android keyboard's clipboard suggestion (Gboard's clipboard chip) commits the clipboard through the input method,
not the WebView's Paste command, so CodeMirror sees `input.type` rather than `input.paste`. A cut that ends in a line
break arrives in two transactions: the text without its final line break, then that line break as an Enter (`input`).
This recognizes the first half; {@link matchSplitImePaste} completes it.
*/
export function isSplitImePasteStart(cut: Transaction, first: Transaction): boolean {
  const deletion = cut.isUserEvent('delete.cut') ? singleChange(cut) : null;
  const insertion = isImeCommit(first) ? singleChange(first) : null;
  return !!deletion && !!insertion && !deletion.inserted && !insertion.text && deletion.text.length > 1 && deletion.text.endsWith('\n')
    && insertion.inserted === deletion.text.slice(0, -1);
}

/**
Multi-range operations, copies and transformed clipboard content provide no unique move evidence. The paste is either
the WebView's Paste command (`input.paste`) or an input method committing the identical text in one go (`input.type`).
*/
export function matchCutPaste(cut: Transaction, paste: Transaction): CutPaste | null {
  const isPaste = paste.isUserEvent('input.paste');
  if (!cut.isUserEvent('delete.cut') || !(isPaste || isImeCommit(paste))) {
    return null;
  }
  const deletion = singleChange(cut);
  const insertion = singleChange(paste);
  const minimumLength = isPaste ? 1 : MINIMUM_INPUT_METHOD_PASTE_LENGTH;
  return !deletion || !insertion || deletion.inserted || insertion.text || deletion.text.length < minimumLength || deletion.text !== insertion.inserted
    ? null
    : { from: deletion.from, text: deletion.text, to: insertion.to };
}

/**
Matches the two-transaction input-method paste described in {@link isSplitImePasteStart}: the line break must be the
very next change, inserted exactly where the first half ended.
*/
export function matchSplitImePaste(cut: Transaction, first: Transaction, second: Transaction): CutPaste | null {
  if (!isSplitImePasteStart(cut, first) || !second.isUserEvent('input') || second.isUserEvent('input.paste') || !second.startState.doc.eq(first.newDoc)) {
    return null;
  }
  const deletion = ensureNonNullable(singleChange(cut));
  const insertion = ensureNonNullable(singleChange(first));
  const lineBreak = singleChange(second);
  return !lineBreak || lineBreak.text || lineBreak.inserted !== '\n' || lineBreak.from !== insertion.to + insertion.inserted.length
    ? null
    : { from: deletion.from, text: deletion.text, to: insertion.to };
}

/**
Reads the block id a line defines, or nothing; the id keeps its letter case.
*/
export function readBlockId(line: string): null | string {
  const id = readBlockIdLine(line)?.id ?? '';
  return id === '' ? null : id;
}

/**
Lists the block ids the note defines, in order, with their letter case. An id inside code is listed too: it can only
make an id look taken, never free.
*/
export function readBlockIds(content: string): string[] {
  return content.split('\n').map((line) => readBlockId(line)).filter((id) => id !== null);
}

/**
Renames block ids where they are defined, keyed by the old id in lowercase, as Obsidian matches them. The text before
each id and after it is kept.
*/
export function renameBlockIdsInContent(content: string, newIds: ReadonlyMap<string, string>): string {
  return content.split('\n').map((line) => {
    const blockIdLine = readBlockIdLine(line);
    const newId = blockIdLine && newIds.get(blockIdLine.id.toLowerCase());
    if (!blockIdLine || newId === undefined || newId === null) {
      return line;
    }
    const rest = line.slice(blockIdLine.prefix.length + 1 + blockIdLine.id.length);
    return `${blockIdLine.prefix}^${newId}${rest}`;
  }).join('\n');
}

/**
Finds the only line that differs, or nothing when several lines differ or the number of lines does.
*/
function findChangedLine(before: string, after: string): ChangedLine | null {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  if (oldLines.length !== newLines.length) {
    return null;
  }
  let result: ChangedLine | null = null;
  let offset = 0;
  for (const [index, oldLine] of oldLines.entries()) {
    if (oldLine !== newLines[index]) {
      if (result) {
        return null;
      }
      result = { index, newLines, offset, oldLines };
    }
    offset += oldLine.length + 1;
  }
  return result;
}

/**
Typing composes (`input.type.compose`); an input method committing finished text, such as a clipboard suggestion, does not.
*/
function isImeCommit(transaction: Transaction): boolean {
  return transaction.isUserEvent('input.type') && !transaction.isUserEvent('input.type.compose');
}

function readBlockIdLine(line: string): BlockIdLine | null {
  const match = /^(?<prefix>(?:.*[\t ])?)\^(?<id>[\dA-Za-z-]*)[\t ]*\r?$/u.exec(line)?.groups;
  return match ? { id: ensureNonNullable(match['id']), prefix: ensureNonNullable(match['prefix']) } : null;
}

function readHeadingLine(line: string, next: string | undefined): HeadingLine | null {
  const match = /^ {0,3}(?<level>#{1,6})[\t ]+(?<name>.*?)(?:[\t ]+#+)?[\t ]*\r?$/u.exec(line)?.groups;
  if (match) {
    return { level: ensureNonNullable(match['level']), name: ensureNonNullable(match['name']) };
  }
  if (line.trim() && next && /^ {0,3}(?:=+|-+)[\t ]*\r?$/u.test(next)) {
    return { level: next.trim(), name: line.trim() };
  }
  return null;
}

function singleChange(transaction: Transaction): null | TextChange {
  const changes: TextChange[] = [];
  transaction.changes.iterChanges((from, to, fromNew, _toNew, inserted) => {
    changes.push({ from, inserted: inserted.toString(), text: transaction.startState.doc.sliceString(from, to), to: fromNew });
  });
  return changes.length === 1 ? ensureNonNullable(changes[0]) : null;
}
