import type { PluginNoticeComponent } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type {
  App as AppOriginal,
  WorkspaceLeaf
} from 'obsidian';
import type { Mock } from 'vitest';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { MarkdownView } from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { VaultCheckerConstructorParams } from './vault-checker.ts';

import { VAULT_SCOPE } from './check-scope.ts';
import { ProblemSeverity } from './problem-severity.ts';
import { STARTUP_SCAN_BATCH_SIZE } from './startup-scan-scheduler.ts';
import { VaultChecker } from './vault-checker.ts';

const STEP_TIMEOUT_IN_MILLISECONDS = 50;
const HUNG_NOTE = 'B hung.md';

interface Fixture {
  readonly app: AppOriginal;
  readonly checker: VaultChecker;
  readonly notices: string[];
  readonly syntaxCheck: Mock<(file: NotePathHolder) => Promise<void>>;
}

interface NotePathHolder {
  readonly path: string;
}

async function fixture(syntaxCheck: (path: string) => Promise<void>, overrides: Partial<VaultCheckerConstructorParams> = {}): Promise<Fixture> {
  const app: AppOriginal = App.createConfigured__().asOriginalType__();
  await app.vault.create('A.md', '');
  await app.vault.create(HUNG_NOTE, '');
  await app.vault.create('C.md', '');
  const notices: string[] = [];
  const pluginNoticeComponent = castTo<PluginNoticeComponent>({
    showNotice: (message: string): void => {
      notices.push(message);
    },
    showNoticeAfterDelay: (): unknown => ({ dispose: vi.fn(), setContent: vi.fn() })
  });
  const syntaxCheckMock = vi.fn((file: NotePathHolder) => syntaxCheck(file.path));
  const checker = new VaultChecker({
    abortSignal: new AbortController().signal,
    app,
    communityPluginComponent: castTo({ check: vi.fn() }),
    engine: castTo({ checkLinks: vi.fn(), getAllProblems: () => [], getProblems: () => [] }),
    externalUrlCheckComponent: castTo({ checkNotes: vi.fn(() => Promise.resolve(true)) }),
    getSeverity: (): ProblemSeverity => ProblemSeverity.Error,
    htmlCheckComponent: castTo({ check: vi.fn(() => noopAsync()) }),
    misplacedAttachmentComponent: castTo({ beginCheck: vi.fn(), check: vi.fn(() => noopAsync()), endCheck: vi.fn() }),
    pathCompatibilityComponent: castTo({ checkTreeInSlices: vi.fn().mockResolvedValue(true) }),
    pluginNoticeComponent,
    stepTimeoutInMilliseconds: STEP_TIMEOUT_IN_MILLISECONDS,
    syntaxCheckComponent: castTo({ check: syntaxCheckMock, flushResults: vi.fn(() => noopAsync()) }),
    ...overrides
  });
  return { app, checker, notices, syntaxCheck: syntaxCheckMock };
}

describe('VaultChecker and the spelling of names', () => {
  it('ends without a result when its walk is stopped', async () => {
    const checkTreeInSlices = vi.fn().mockResolvedValue(false);
    const { checker } = await fixture(() => noopAsync(), { nameSpellingComponent: castTo({ checkTreeInSlices }) });
    await checker.check(VAULT_SCOPE);
    expect(checkTreeInSlices).toHaveBeenCalledTimes(1);
    expect(checker.lastCheck).toBeNull();
  });
});

function never(): Promise<void> {
  return new Promise<void>(() => {
    // A file-system operation Obsidian killed can leave a read that never settles.
  });
}

function openNoteWithSave(app: AppOriginal, path: string, save: () => Promise<void>): void {
  const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, { file: app.vault.getFileByPath(path), save });
  vi.spyOn(app.workspace, 'getLeavesOfType').mockReturnValue([castTo<WorkspaceLeaf>({ view })]);
}

describe('VaultChecker', () => {
  it('moves on from a note whose read fails like a timed-out file-system operation, and ends the check', async () => {
    const { checker, notices } = await fixture((path) => path === HUNG_NOTE ? Promise.reject(new Error('File system operation timed out.')) : noopAsync());
    expect(await checker.check(VAULT_SCOPE)).toBe(true);
    expect(checker.isChecking).toBe(false);
    expect(checker.lastCheck?.failedNotePaths).toEqual([HUNG_NOTE]);
    expect(notices.some((notice) => notice.includes('1 note(s) could not be checked') && notice.includes(HUNG_NOTE))).toBe(true);
  });

  it('skips a note deleted between listing and reading, counts it as changed during the check, and reports no failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(noop);
    let app: AppOriginal | null = null;
    const fileNotFound = Object.assign(new Error(`ENOENT: no such file or directory, open '${HUNG_NOTE}'`), { code: 'ENOENT' });
    const result = await fixture(async (path) => {
      if (path !== HUNG_NOTE) {
        return;
      }
      // The note leaves the vault while it is read, as a move by another tool does.
      const file = ensureNonNullable(ensureNonNullable(app).vault.getFileByPath(path));
      await ensureNonNullable(app).vault.delete(file);
      throw fileNotFound;
    });
    app = result.app;
    expect(await result.checker.check(VAULT_SCOPE)).toBe(true);
    expect(result.checker.lastCheck?.changedNotePaths).toEqual([HUNG_NOTE]);
    expect(result.checker.lastCheck?.failedNotePaths).toEqual([]);
    expect(result.notices.some((notice) => notice.includes('could not be checked'))).toBe(false);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('skips a note deleted before its turn without reading it', async () => {
    let app: AppOriginal | null = null;
    const result = await fixture(async (path) => {
      if (path !== 'A.md') {
        return;
      }
      const file = ensureNonNullable(ensureNonNullable(app).vault.getFileByPath('C.md'));
      await ensureNonNullable(app).vault.delete(file);
    });
    app = result.app;
    expect(await result.checker.check(VAULT_SCOPE)).toBe(true);
    expect(result.checker.lastCheck?.changedNotePaths).toEqual(['C.md']);
    expect(result.syntaxCheck.mock.calls.map(([file]) => file.path)).toEqual(['A.md', HUNG_NOTE]);
  });

  it('counts a note that left the vault while its step hung as changed, not as failed', async () => {
    let app: AppOriginal | null = null;
    const result = await fixture(async (path) => {
      if (path !== HUNG_NOTE) {
        return;
      }
      const file = ensureNonNullable(ensureNonNullable(app).vault.getFileByPath(path));
      await ensureNonNullable(app).vault.delete(file);
      await never();
    });
    app = result.app;
    expect(await result.checker.check(VAULT_SCOPE)).toBe(true);
    expect(result.checker.lastCheck?.changedNotePaths).toEqual([HUNG_NOTE]);
    expect(result.checker.lastCheck?.failedNotePaths).toEqual([]);
  });

  it('counts a read that fails with ENOENT as changed during the check, even when the vault still lists the note', async () => {
    const fileNotFound = new Error('Read failed', { cause: Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) });
    const { checker, notices } = await fixture((path) => path === HUNG_NOTE ? Promise.reject(fileNotFound) : noopAsync());
    expect(await checker.check(VAULT_SCOPE)).toBe(true);
    expect(checker.lastCheck?.changedNotePaths).toEqual([HUNG_NOTE]);
    expect(checker.lastCheck?.failedNotePaths).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('keeps the syntax results a batch at a time and at the end, and finishes when they cannot be kept', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    const flushResults = vi.fn(() => Promise.reject(new Error('Quota exceeded')));
    const { app, checker } = await fixture(noopAsync, { syntaxCheckComponent: castTo({ check: vi.fn(() => noopAsync()), flushResults }) });
    for (let index = 0; index < STARTUP_SCAN_BATCH_SIZE; index++) {
      await app.vault.create(`Batch ${String(index)}.md`, '');
    }
    expect(await checker.check(VAULT_SCOPE)).toBe(true);
    // One write after the first batch, one at the end.
    expect(flushResults).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('gives up on a note that never settles, ends the check, and lets the next call start a fresh one', async () => {
    let isHung = true;
    const { checker, syntaxCheck } = await fixture((path) => path === HUNG_NOTE && isHung ? never() : noopAsync());
    expect(await checker.check(VAULT_SCOPE)).toBe(true);
    expect(checker.isChecking).toBe(false);
    expect(checker.runningCheck).toBeNull();
    expect(checker.lastCheck?.failedNotePaths).toEqual([HUNG_NOTE]);
    expect(syntaxCheck).toHaveBeenCalledTimes(3);
    isHung = false;
    expect(await checker.check(VAULT_SCOPE)).toBe(true);
    expect(checker.lastCheck?.failedNotePaths).toEqual([]);
  });

  it('reports its progress while it runs', async () => {
    let release = noop;
    const { checker } = await fixture(
      (path) =>
        path === HUNG_NOTE
          ? new Promise<void>((resolve) => {
            release = resolve;
          })
          : noopAsync(), // The hung note waits for the release below, so the progress is read while it is held.
      { stepTimeoutInMilliseconds: 60_000 }
    );
    const pendingCheck = checker.check(VAULT_SCOPE);
    await vi.waitFor(() => {
      expect(checker.runningCheck?.checkedNoteCount).toBe(1);
    });
    const running = checker.runningCheck;
    expect(running?.scope).toBe(VAULT_SCOPE);
    expect(running?.noteCount).toBe(3);
    expect(checker.isChecking).toBe(true);
    release();
    expect(await pendingCheck).toBe(true);
    expect(checker.runningCheck).toBeNull();
  });

  it('refuses a second check while one runs', async () => {
    let release = noop;
    const { checker, notices } = await fixture(() =>
      new Promise<void>((resolve) => {
        release = resolve;
      }), { stepTimeoutInMilliseconds: 60_000 });
    const pendingCheck = checker.check(VAULT_SCOPE);
    await vi.waitFor(() => {
      expect(checker.isChecking).toBe(true);
    });
    expect(await checker.check(VAULT_SCOPE)).toBe(false);
    expect(notices).toContain('A check is already running.');
    expect(checker.cancel()).toBe(true);
    release();
    expect(await pendingCheck).toBe(false);
  });

  it('stops at once when cancelled, even while a step hangs', async () => {
    const { checker, notices } = await fixture(never, { stepTimeoutInMilliseconds: 60_000 });
    expect(checker.cancel()).toBe(false);
    const pendingCheck = checker.check(VAULT_SCOPE);
    await vi.waitFor(() => {
      expect(checker.isChecking).toBe(true);
    });
    expect(checker.cancel()).toBe(true);
    expect(await pendingCheck).toBe(false);
    expect(checker.isChecking).toBe(false);
    expect(checker.lastCheck).toBeNull();
    expect(notices).toContain('The check of the entire vault was stopped.');
  });

  it('stops when cancelled during the path walk, and checks nothing after it', async () => {
    const communityCheck = vi.fn();
    const checkTreeInSlices = vi.fn<(root: unknown, abortSignal: AbortSignal) => Promise<boolean>>();
    const { checker } = await fixture(noopAsync, {
      communityPluginComponent: castTo({ check: communityCheck }),
      pathCompatibilityComponent: castTo({ checkTreeInSlices })
    });
    checkTreeInSlices.mockImplementation((_root, abortSignal) => {
      checker.cancel();
      return Promise.resolve(!abortSignal.aborted);
    });
    expect(await checker.check(VAULT_SCOPE)).toBe(false);
    expect(communityCheck).not.toHaveBeenCalled();
    expect(checker.lastCheck).toBeNull();
  });

  it('judges the saved text when saving an open note hangs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    const { app, checker } = await fixture(noopAsync);
    openNoteWithSave(app, 'A.md', never);
    expect(await checker.check(VAULT_SCOPE)).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('saving A.md took longer than'));
    expect(checker.lastCheck?.failedNotePaths).toEqual([]);
  });

  it('stops at once when cancelled while it saves an open note', async () => {
    const { app, checker, syntaxCheck } = await fixture(noopAsync, { stepTimeoutInMilliseconds: 60_000 });
    openNoteWithSave(app, 'A.md', never);
    const pendingCheck = checker.check(VAULT_SCOPE);
    await vi.waitFor(() => {
      expect(checker.isChecking).toBe(true);
    });
    checker.cancel();
    expect(await pendingCheck).toBe(false);
    expect(syntaxCheck).not.toHaveBeenCalled();
  });

  it('starts no step once its signal is already aborted, rather than waiting for the step timeout', async () => {
    const abortController = new AbortController();
    abortController.abort();
    const { app, checker } = await fixture(never, { abortSignal: abortController.signal, stepTimeoutInMilliseconds: 60_000 });
    const save = vi.fn(never);
    openNoteWithSave(app, 'A.md', save);
    expect(await checker.check(VAULT_SCOPE)).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('skips an open note outside the scope', async () => {
    const { app, checker } = await fixture(noopAsync);
    const save = vi.fn(noopAsync);
    openNoteWithSave(app, 'C.md', save);
    expect(await checker.check({ kind: 'file', path: 'A.md' })).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('names the first five notes it could not check, and counts the rest', async () => {
    vi.spyOn(console, 'error').mockImplementation(noop);
    const { app, checker, notices } = await fixture(() => Promise.reject(new Error('File system operation timed out.')));
    for (const name of ['D', 'E', 'F', 'G']) {
      await app.vault.create(`${name}.md`, '');
    }
    expect(await checker.check(VAULT_SCOPE)).toBe(true);
    expect(checker.lastCheck?.failedNotePaths).toHaveLength(7);
    expect(notices).toContain('7 note(s) could not be checked, because a step failed or took too long: A.md, B hung.md, C.md, D.md, E.md, and 2 more. The console has the details.');
  });

  it('reports a failure that is not an Error', async () => {
    vi.spyOn(console, 'error').mockImplementation(noop);
    const { checker, notices } = await fixture(noopAsync, {
      communityPluginComponent: castTo({
        check: (): void => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error -- The check must report whatever a component throws.
          throw 'plain text';
        }
      })
    });
    expect(await checker.check(VAULT_SCOPE)).toBe(false);
    expect(notices).toContain('The check of the entire vault failed: plain text');
  });

  it('reports a failure outside the notes and releases the check', async () => {
    let shouldThrow = true;
    const { checker, notices } = await fixture(() => noopAsync(), {
      pathCompatibilityComponent: castTo({
        checkTreeInSlices: (): Promise<boolean> => {
          if (!shouldThrow) {
            return Promise.resolve(true);
          }

          shouldThrow = false;
          throw new Error('boom');
        }
      })
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await checker.check(VAULT_SCOPE)).toBe(false);
    expect(checker.isChecking).toBe(false);
    expect(notices).toContain('The check of the entire vault failed: boom');
    expect(await checker.check({ kind: 'file', path: 'A.md' })).toBe(true);
  });
});
