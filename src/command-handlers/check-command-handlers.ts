import type {
  App,
  Editor,
  MarkdownFileInfo,
  TFile,
  TFolder
} from 'obsidian';

import { EditorCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/editor-command-handler';
import { FileCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/file-command-handler';
import { FolderCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/folder-command-handler';
import { GlobalCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/global-command-handler';
import { selectItem } from '@mnaoumov/obsidian-lib/modals/select-item';

import type { CheckScope } from '../check-scope.ts';

import {
  createFolderScope,
  VAULT_SCOPE
} from '../check-scope.ts';

const MENU_ITEM_NAME = 'Check for problems';

/**
Runs a check and shows its result.
*/
export type CheckRunner = (scope: CheckScope) => Promise<void>;

/**
The check {@link StopCheckCommandHandler} stops.
*/
export interface StoppableCheck {
  readonly cancel: () => boolean;
  readonly isChecking: boolean;
}

/**
Checks the active note, or the note whose menu is open.
*/
export class CheckFileCommandHandler extends FileCommandHandler {
  public constructor(private readonly runCheck: CheckRunner) {
    super({ fileMenuItemName: MENU_ITEM_NAME, icon: 'list-checks', id: 'check-current-file', name: 'Check current file' });
  }

  protected override async executeFile(file: TFile): Promise<void> {
    await this.runCheck({ kind: 'file', path: file.path });
  }

  protected override shouldAddToFileMenu(): boolean {
    return true;
  }

  /**
  Each check narrows the Problems view to itself, so one per selected file would show only the last.
  */
  protected override shouldAddToFilesMenu(): boolean {
    return false;
  }
}

/**
Checks the note in the editor, from the editor menu; the palette has {@link CheckFileCommandHandler}.
*/
export class CheckFileInEditorCommandHandler extends EditorCommandHandler {
  public constructor(private readonly runCheck: CheckRunner) {
    super({ editorMenuItemName: MENU_ITEM_NAME, icon: 'list-checks', id: 'check-current-file-in-editor', name: 'Check current file from the editor menu' });
  }

  protected override canExecuteEditor(_editor: Editor, context: MarkdownFileInfo): boolean {
    return context.file !== null;
  }

  protected override async executeEditor(_editor: Editor, context: MarkdownFileInfo): Promise<void> {
    if (context.file) {
      await this.runCheck({ kind: 'file', path: context.file.path });
    }
  }

  protected override shouldAddToCommandPalette(): boolean {
    return false;
  }

  protected override shouldAddToEditorMenu(): boolean {
    return true;
  }
}

/**
Checks the folder whose menu is open, or the active note's folder, with everything under it.
*/
export class CheckFolderCommandHandler extends FolderCommandHandler {
  public constructor(private readonly runCheck: CheckRunner) {
    super({ fileMenuItemName: MENU_ITEM_NAME, icon: 'list-checks', id: 'check-current-folder', name: 'Check current folder' });
  }

  protected override async executeFolder(folder: TFolder): Promise<void> {
    await this.runCheck(createFolderScope(folder.path));
  }

  protected override shouldAddToFolderMenu(): boolean {
    return true;
  }

  /**
  Each check narrows the Problems view to itself, so one per selected folder would show only the last.
  */
  protected override shouldAddToFoldersMenu(): boolean {
    return false;
  }
}

/**
Asks for a folder, then checks it with everything under it.
*/
export class CheckSelectedFolderCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly app: App, private readonly runCheck: CheckRunner) {
    super({ icon: 'list-checks', id: 'check-folder', name: 'Check folder...' });
  }

  protected override async execute(): Promise<void> {
    const folder = await selectItem({
      app: this.app,
      items: this.app.vault.getAllFolders(true).sort((left, right) => left.path.localeCompare(right.path)),
      itemTextFunction: (item) => item.path,
      placeholder: 'Choose a folder to check, with everything under it'
    });
    if (folder) {
      await this.runCheck(createFolderScope(folder.path));
    }
  }
}

/**
Checks the entire vault.
*/
export class CheckVaultCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly runCheck: CheckRunner) {
    super({ icon: 'list-checks', id: 'check-vault', name: 'Check entire vault' });
  }

  protected override async execute(): Promise<void> {
    await this.runCheck(VAULT_SCOPE);
  }
}

/**
Checks the entire vault until the first problem at the `Error` level, ignoring lower levels.
*/
export class CheckVaultForErrorsCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly runErrorCheck: () => Promise<void>) {
    super({ icon: 'octagon-alert', id: 'check-vault-for-errors', name: 'Check entire vault for errors, stopping at the first' });
  }

  protected override async execute(): Promise<void> {
    await this.runErrorCheck();
  }
}

/**
Writes the current problems to the report note and opens it.
*/
export class ExportProblemsCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly exportProblems: () => Promise<void>) {
    super({ icon: 'file-down', id: 'export-problems', name: 'Export problems to a note' });
  }

  protected override async execute(): Promise<void> {
    await this.exportProblems();
  }
}

/**
Drops the kept syntax results, so the next scan or check reads every note again.
*/
export class ForgetSyntaxResultsCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly forgetSyntaxResults: () => Promise<void>) {
    super({ icon: 'database-backup', id: 'forget-kept-syntax-results', name: 'Forget the kept syntax results' });
  }

  protected override async execute(): Promise<void> {
    await this.forgetSyntaxResults();
  }
}

/**
Stops the running check, offered only while one runs.
*/
export class StopCheckCommandHandler extends GlobalCommandHandler {
  public constructor(private readonly getChecker: () => null | StoppableCheck) {
    super({ icon: 'circle-stop', id: 'stop-check', name: 'Stop the running check' });
  }

  protected override canExecute(): boolean {
    return this.getChecker()?.isChecking ?? false;
  }

  protected override execute(): void {
    this.getChecker()?.cancel();
  }
}
