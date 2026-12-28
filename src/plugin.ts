import type { StateField } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { ReadonlyPluginSettings } from '@mnaoumov/obsidian-lib/components/plugin-settings-component';
import type {
  App,
  MarkdownFileInfo
} from 'obsidian';

import { OpenDemoVaultCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/open-demo-vault-command-handler';
import { UndoBulkOperationCommandHandler } from '@mnaoumov/obsidian-lib/command-handlers/undo-bulk-operation-command-handler';
import { registerAsyncEvent } from '@mnaoumov/obsidian-lib/components/async-events-component';
import { BulkOperationCommitComponent } from '@mnaoumov/obsidian-lib/components/bulk-operation-commit-component';
import { CallbackMetadataCacheReadyComponent } from '@mnaoumov/obsidian-lib/components/metadata-cache-ready-component';
import { PluginSettingsTabComponent } from '@mnaoumov/obsidian-lib/components/plugin-settings-tab-component';
import { PluginDataHandler } from '@mnaoumov/obsidian-lib/data-handler';
import { LocalDataStore } from '@mnaoumov/obsidian-lib/data-stores/local-data-store';
import { appendCodeBlock } from '@mnaoumov/obsidian-lib/html-element';
import { confirm } from '@mnaoumov/obsidian-lib/modals/confirm';
import { selectItem } from '@mnaoumov/obsidian-lib/modals/select-item';
import {
  getCurrentPathCompatibilityPlatform,
  PATH_COMPATIBILITY_PLATFORMS,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { PluginBase } from '@mnaoumov/obsidian-lib/plugin/plugin';
import { PluginEventSourceImpl } from '@mnaoumov/obsidian-lib/plugin/plugin-event-source';
import { getLoadedViewOfType } from '@mnaoumov/obsidian-lib/view-of-type';
import { invokeAsyncSafely } from '@mnaoumov/typescript-lib/async';
import { yieldToEventLoop } from '@mnaoumov/typescript-lib/event-loop-turn';
import { noop } from '@mnaoumov/typescript-lib/function';
import {
  castTo,
  isDeepEqual
} from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { getDataAdapterEx } from '@obsidian-typings/obsidian-public-latest/implementations';
import {
  editorInfoField,
  Menu
} from 'obsidian';

import type {
  CheckGroup,
  CheckRunModeSettings,
  SingleRefreshGroup
} from './check-run-mode.ts';
import type { CheckScope } from './check-scope.ts';
import type { RangedLinkProblem } from './editor-problems.ts';
import type { ExternalUrlCheckSettings } from './external-url-check-component.ts';
import type { OriginalNamePreservation } from './incompatible-path-fixer.ts';
import type { LinkProblem } from './link-model.ts';
import type { LinkProblemVerdict } from './link-problem-verification.ts';
import type { NameSpellingScope } from './name-spelling-component.ts';
import type {
  PathRepairScope,
  UnambiguousFixPlan
} from './problem-fixes.ts';
import type { RenameBlockIdsResult } from './readable-block-id-component.ts';
import type { BlockIdRename } from './readable-block-id.ts';
import type { UnicodeNormalizationOutcome } from './unicode-name-normalizer.ts';
import type {
  VaultCheck,
  VaultCheckerConstructorParams
} from './vault-checker.ts';

import { AutoFixComponent } from './auto-fix-component.ts';
import { AutoRepairComponent } from './auto-repair-component.ts';
import {
  BlockIdRenameError,
  parseBlockIdRenameList
} from './block-id-renamer.ts';
import { BrokenLinkNoticeComponent } from './broken-link-notice-component.ts';
import {
  CheckFixMode,
  getProblemFixMode
} from './check-fix-mode.ts';
import { CheckFixer } from './check-fixer.ts';
import {
  getProblemGroup,
  isGroupContinuous,
  planRunModeRefresh,
  RUN_MODE_GROUPS
} from './check-run-mode.ts';
import {
  isInScope,
  VAULT_SCOPE
} from './check-scope.ts';
import {
  CopyLinkToBlockCommandHandler,
  RenameBlockIdCommandHandler,
  RenameBlockIdsFromListCommandHandler
} from './command-handlers/block-id-command-handlers.ts';
import {
  CheckFileCommandHandler,
  CheckFileInEditorCommandHandler,
  CheckFolderCommandHandler,
  CheckSelectedFolderCommandHandler,
  CheckVaultCommandHandler,
  CheckVaultForErrorsCommandHandler,
  ExportProblemsCommandHandler,
  ForgetSyntaxResultsCommandHandler,
  StopCheckCommandHandler
} from './command-handlers/check-command-handlers.ts';
import { FixIncompatiblePathsCommandHandler } from './command-handlers/fix-incompatible-paths-command-handler.ts';
import { ImportConsistentAttachmentsAndLinksSettingsCommandHandler } from './command-handlers/import-consistent-attachments-and-links-settings-command-handler.ts';
import { CommunityPluginComponent } from './community-plugin-component.ts';
import { ConsistentAttachmentsAndLinksSettingsImporter } from './consistent-attachments-and-links-settings-importer.ts';
import { EditorProblems } from './editor-problems.ts';
import { ExternalUrlCheckComponent } from './external-url-check-component.ts';
import { FrontmatterSchemaComponent } from './frontmatter-schema-component.ts';
import { HtmlCheckComponent } from './html-check-component.ts';
import { IncompatiblePathFixer } from './incompatible-path-fixer.ts';
import { showIncompatiblePathReviewModal } from './incompatible-path-review-modal.ts';
import {
  LEGACY_PLUGIN_ID,
  LegacyDataImportingDataHandler
} from './legacy-data-import.ts';
import { LinkEngineComponent } from './link-engine-component.ts';
import { LinkEngine } from './link-engine.ts';
import { verifyLinkProblem } from './link-problem-verification.ts';
import { MisplacedAttachmentComponent } from './misplaced-attachment-component.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import { NameSpellingComponent } from './name-spelling-component.ts';
import { NoteSeverityComponent } from './note-severity-component.ts';
import { PathCompatibilityComponent } from './path-compatibility-component.ts';
import {
  escapePathSettingsEntry,
  PathRuleCache
} from './path-rule-cache.ts';
import { PluginSettingsComponent } from './plugin-settings-component.ts';
import { PluginSettingsTab } from './plugin-settings-tab.ts';
import { PluginSettings } from './plugin-settings.ts';
import { orderProblems } from './problem-filter.ts';
import { ProblemFixes } from './problem-fixes.ts';
import { writeProblemReport } from './problem-report.ts';
import {
  getProblemSeverity,
  isCheckEnabled,
  ProblemSeverity
} from './problem-severity.ts';
import {
  PROBLEMS_VIEW_TYPE,
  ProblemsView,
  renderFixPreview
} from './problems-view.ts';
import { ReadableBlockIdComponent } from './readable-block-id-component.ts';
import { RenameHandlerBatchComponent } from './rename-handler-batch-component.ts';
import { showRepairNotice } from './repair-notice.ts';
import {
  downloadText,
  SPELLING_DICTIONARY_STORE_ID,
  SpellingDictionaryLoader
} from './spelling-dictionary-loader.ts';
import { StartupScanScheduler } from './startup-scan-scheduler.ts';
import { SyntaxCheckComponent } from './syntax-check-component.ts';
import { SYNTAX_RESULT_VERSION } from './syntax-check-version.ts';
import {
  SYNTAX_RESULT_STORE_ID,
  SyntaxResultCache
} from './syntax-result-cache.ts';
import { VaultChecker } from './vault-checker.ts';

const DEFAULT_SETTINGS: ReadonlyPluginSettings<PluginSettings> = new PluginSettings();
const MILLISECONDS_PER_SECOND = 1000;
const MILLISECONDS_PER_HOUR = 3_600_000;

/**
Restarts the pass of one group whose run mode changed; links restart every check instead.
*/
const GROUP_REFRESHERS: Readonly<Record<SingleRefreshGroup, (checks: CheckComponents) => void>> = {
  'community-plugins': (checks) => {
    checks.communityPluginComponent.refresh();
  },
  'html': (checks) => {
    checks.htmlCheckComponent.refreshAll();
  },
  'misplaced-attachments': (checks) => {
    checks.misplacedAttachmentComponent.refresh();
  },
  'paths': (checks) => {
    checks.pathCompatibilityComponent.refresh();
  },
  'schema': (checks) => {
    checks.frontmatterSchemaComponent?.refresh();
  },
  'spelling': (checks) => {
    checks.nameSpellingComponent?.refresh();
  },
  'syntax': (checks) => {
    checks.syntaxCheckComponent.refresh();
  }
};

interface AppliedSettings {
  readonly attachmentRules: readonly unknown[];
  readonly externalUrlRules: readonly unknown[];
  readonly fixModes: string;
  readonly htmlRules: readonly unknown[];
  readonly pathRules: readonly (boolean | number | string)[];
  readonly runModes: CheckRunModeSettings;
  readonly schemaRules: string;
  readonly severityRules: string;
  readonly spellingRules: string;
}

/**
The components that judge the vault, which a mode change restarts.
*/
type CheckComponents = Pick<VaultCheckerConstructorParams, 'communityPluginComponent' | 'externalUrlCheckComponent' | 'frontmatterSchemaComponent' | 'htmlCheckComponent' | 'misplacedAttachmentComponent' | 'nameSpellingComponent' | 'pathCompatibilityComponent' | 'syntaxCheckComponent'>;

const GITHUB_REPO = 'mnaoumov/obsidian-vault-caretaker';

export class Plugin extends PluginBase {
  /**
  The HTML checks, whose status the Problems view shows while HTML is not fully checked.
  */
  public htmlCheckComponent: HtmlCheckComponent | null = null;
  /**
  The shared diagnostics source used by views and editor extensions.
  */
  public linkEngine: LinkEngine | null = null;
  public problemFixes: null | ProblemFixes = null;
  /**
  Owns the settings once the plugin has loaded.
  */
  public settingsComponent: null | PluginSettingsComponent = null;
  /**
  The last check the user ran, or `null` before the first since the check mode was chosen.
  */
  public get lastCheck(): null | VaultCheck {
    return this.vaultChecker?.lastCheck ?? null;
  }

  /**
  How many vault and metadata events the link engine has yet to compare; zero once it has caught up, for a caller that
  waits for a batch of outside changes to be judged.
  */
  public get pendingLinkChangeCount(): number {
    return this.linkEngineComponent?.pendingChangeCount ?? 0;
  }

  /**
  How many whole-vault scans are queued or running; `0` once the startup scans have ended. The speed benchmark waits on it.
  */
  public get pendingScanCount(): number {
    return this.startupScanScheduler?.pendingTaskCount ?? 0;
  }

  /**
  The current settings; the defaults until the plugin has loaded.
  */
  public get pluginSettings(): ReadonlyPluginSettings<PluginSettings> {
    return this.settingsComponent?.settings ?? DEFAULT_SETTINGS;
  }

  private autoFixComponent: AutoFixComponent | null = null;
  private checkFixer: CheckFixer | null = null;
  private incompatiblePathFixer: IncompatiblePathFixer | null = null;
  private linkEngineComponent: LinkEngineComponent | null = null;
  private noteSeverityComponent: NoteSeverityComponent | null = null;
  private readonly pathRuleCache = new PathRuleCache();
  private readableBlockIdComponent: null | ReadableBlockIdComponent = null;
  private readonly sharedPathRuleCache = new PathRuleCache();
  private startupScanScheduler: null | StartupScanScheduler = null;
  private vaultChecker: null | VaultChecker = null;

  /**
  Adds one word to the accepted words of the spelling check, unless it is there already, and saves the settings.
  */
  public async addAcceptedWord(word: string): Promise<void> {
    await this.settingsComponent?.editAndSave((settings) => {
      if (!settings.acceptedWords.includes(word)) {
        settings.acceptedWords = [...settings.acceptedWords, word];
      }
    });
  }

  /**
  Adds one line to the web address ignore list, unless it is there already, and saves the settings.
  */
  public async addExternalUrlIgnorePattern(pattern: string): Promise<void> {
    await this.settingsComponent?.editAndSave((settings) => {
      if (!settings.externalUrlIgnorePatterns.includes(pattern)) {
        settings.externalUrlIgnorePatterns = [...settings.externalUrlIgnorePatterns, pattern];
      }
    });
  }

  /**
  Writes the problems the Problems view shows, or every problem not ignored when it is closed, to the report note.
  */
  public async exportProblems(): Promise<void> {
    const { ignoredPaths, reportPath } = this.pluginSettings;
    const shown = this.getProblemsView()?.getShown() ?? {
      problems: orderProblems(this.getProblems(), ignoredPaths),
      scope: VAULT_SCOPE
    };
    try {
      const engine = this.linkEngine;
      await writeProblemReport({ app: this.app, createdAt: new Date(), ...(engine && { getSeverity: (problem: LinkProblem): ProblemSeverity => engine.getSeverity(problem) }), problems: shown.problems, reportPath, scope: shown.scope });
      await this.app.workspace.openLinkText(reportPath, '', true);
    } catch (error) {
      this.showProblemError(error);
    }
  }

  /**
  Renames every file and folder whose name an enabled platform cannot store, after a review.
  */
  public async fixIncompatiblePaths(): Promise<void> {
    try {
      await this.incompatiblePathFixer?.fix();
    } catch (error) {
      this.showProblemError(error);
    }
  }

  /**
  Which misplaced attachments are reported: none while that check is `Off`, so nothing is judged.
  */
  public getExternalAttachmentLinkMode(): ExternalAttachmentLinkMode {
    return isCheckEnabled('misplaced-attachment', this.pluginSettings) ? this.pluginSettings.externalAttachmentLinkMode : ExternalAttachmentLinkMode.Ignore;
  }

  /**
  The web address check's settings as they apply now.
  */
  public getExternalUrlCheckSettings(): ExternalUrlCheckSettings {
    const settings = this.pluginSettings;
    return {
      isEnabled: settings.isExternalUrlCheckEnabled,
      options: {
        cacheDurationInMilliseconds: settings.externalUrlCacheHours * MILLISECONDS_PER_HOUR,
        ignorePatterns: settings.externalUrlIgnorePatterns,
        timeoutInMilliseconds: settings.externalUrlTimeoutInSeconds * MILLISECONDS_PER_SECOND
      },
      severities: settings.externalUrlSeverities
    };
  }

  /**
  The path rules as they apply now, with `0` resolved to the running vault's root.
  */
  public getPathRepairScope(): PathRepairScope {
    const settings = this.pluginSettings;
    const platforms = settings.shouldCheckEveryPlatform ? [...PATH_COMPATIBILITY_PLATFORMS] : settings.pathCompatibilityPlatforms;
    return {
      forbiddenCharacterReplacement: settings.forbiddenCharacterReplacement,
      forbiddenCharacterReplacements: this.pathRuleCache.getReplacements(settings.forbiddenCharacterReplacements),
      isPathExcluded: this.pathRuleCache.getExclusion(settings.pathCompatibilityExcludePaths),
      maxVaultRootPathLength: this.resolveMaxVaultRootPathLength(platforms),
      platforms,
      shouldNormalizeUnicodeNames: settings.shouldNormalizeUnicodeNames
    };
  }

  /**
  Every path that may list a problem, for {@link Plugin.getProblemsOfPath}.
  */
  public getProblemPaths(): Iterable<string> {
    return this.linkEngine?.getProblemPaths() ?? [];
  }

  /**
  The level a problem is reported at under the current settings.
  */
  public getProblemSeverity(problem: LinkProblem): ProblemSeverity {
    return getProblemSeverity(problem, this.pluginSettings, (sourcePath) => this.noteSeverityComponent?.getLevels(sourcePath) ?? null);
  }

  /**
  The problems listed on one path, under the current settings.
  */
  public getProblemsOfPath(path: string): readonly LinkProblem[] {
    return this.linkEngine?.getProblems(path) ?? [];
  }

  /**
  Leaves one item out of the path checks for good: `Always keep` in the Fix incompatible paths review. The path is
  escaped so a name holding `*`, `?`, `[` or `\` is not read as a glob.
  */
  public async keepPathCompatibilityPath(path: string): Promise<void> {
    const entry = escapePathSettingsEntry(path);
    await this.settingsComponent?.editAndSave((settings) => {
      if (!settings.pathCompatibilityExcludePaths.includes(entry)) {
        settings.pathCompatibilityExcludePaths = [...settings.pathCompatibilityExcludePaths, entry];
      }
    });
  }

  /**
  Renames a reviewed list of block ids, each with every link to it, as one step with one Undo; for scripts. Throws
  {@link BlockIdRenameError} naming every entry at fault, and changes nothing then.
  */
  public async renameBlockIds(renames: readonly BlockIdRename[]): Promise<RenameBlockIdsResult> {
    return ensureNonNullable(this.readableBlockIdComponent).renameBlockIds(renames);
  }

  /**
  Asks for a JSON file in the vault holding a reviewed list of block id renames, previews it and renames them.
  */
  public async renameBlockIdsFromList(): Promise<void> {
    const file = await selectItem({
      app: this.app,
      items: this.app.vault.getFiles().filter((candidate) => candidate.extension === 'json').sort((left, right) => left.path.localeCompare(right.path)),
      itemTextFunction: (item) => item.path,
      placeholder: 'Choose the JSON list of { "note", "oldId", "newId" } renames'
    });
    if (!file) {
      return;
    }
    try {
      const renames = parseBlockIdRenameList(await this.app.vault.read(file));
      const notes = new Set(renames.map((rename) => rename.path));
      const isConfirmed = await confirm({
        app: this.app,
        message: `Rename ${String(renames.length)} block id(s) in ${String(notes.size)} note(s), with every link to them? One Undo reverts them all.`,
        okButtonText: 'Rename',
        title: `Rename the block ids listed in ${file.name}`
      });
      if (isConfirmed) {
        await this.renameBlockIds(renames);
      }
    } catch (error) {
      this.showProblemError(error instanceof BlockIdRenameError ? error.message : error);
    }
  }

  /**
  Checks a scope and shows the result in the Problems view, narrowed to that scope.
  */
  public async runCheck(scope: CheckScope): Promise<void> {
    if (!await this.vaultChecker?.check(scope)) {
      return;
    }
    await this.openProblems();
    this.getProblemsView()?.setScope(scope);
    await this.fixCheckedProblems(scope);
  }

  /**
  Checks the vault until the first problem at the `Error` level, then opens it; lower levels do not stop the check.
  */
  public async runErrorCheck(): Promise<void> {
    const checker = this.vaultChecker;
    if (!checker || !await checker.check(VAULT_SCOPE, { shouldStopAtFirstError: true })) {
      return;
    }
    const error = checker.lastCheck?.firstError ?? null;
    if (!error) {
      this.pluginNoticeComponent.showNotice('No errors found.');
      return;
    }
    await this.openProblems();
    this.getProblemsView()?.setScope(VAULT_SCOPE);
    this.pluginNoticeComponent.showNotice(`First error, in ${error.row.sourcePath}: ${error.message}`);
  }

  public showMessage(message: string): void {
    this.pluginNoticeComponent.showNotice(message);
  }

  public showProblemError(error: unknown): void {
    this.pluginNoticeComponent.showNotice(String(error));
  }

  protected override getGitHubRepo(): string {
    return GITHUB_REPO;
  }

  protected override async onloadImpl(): Promise<void> {
    const dataHandler = new LegacyDataImportingDataHandler({
      adapter: this.app.vault.adapter,
      configDirectory: this.app.vault.configDir,
      inner: new PluginDataHandler(this),
      legacyPluginId: LEGACY_PLUGIN_ID,
      onImported: (legacyDataPath): void => {
        this.pluginNoticeComponent.showNotice(createFragment((fragment) => {
          fragment.appendText('Imported the settings of ');
          appendCodeBlock(fragment, 'Vault Problems');
          fragment.appendText(' from ');
          appendCodeBlock(fragment, legacyDataPath);
          fragment.appendText('. That plugin can now be uninstalled.');
        }));
      }
    });
    const settingsComponent = this.addChild(new PluginSettingsComponent({ dataHandler, pluginEventSource: new PluginEventSourceImpl(this) }));
    await settingsComponent.whenLoadedFromFile();
    this.settingsComponent = settingsComponent;
    await this.rememberWindowsVaultRoot(settingsComponent);
    const isContinuous = (group: CheckGroup): boolean => isGroupContinuous(group, this.pluginSettings);
    let brokenLinkNoticeComponent: BrokenLinkNoticeComponent | null = null;
    const linkEngine = new LinkEngine({
      app: this.app,
      getSeverity: (problem): ProblemSeverity => this.getProblemSeverity(problem),
      isContinuous,
      notify: (problems): void => {
        brokenLinkNoticeComponent?.add(problems);
      }
    });
    this.linkEngine = linkEngine;
    // The notice waits for the engine to be quiet and re-reads each note and target, so a break a batch repaired is never announced.
    brokenLinkNoticeComponent = this.addChild(
      new BrokenLinkNoticeComponent({
        app: this.app,
        engine: linkEngine,
        show: (problems): void => {
          this.pluginNoticeComponent.showNotice(`${String(problems.length)} link(s) just broke: ${problems.map((problem) => problem.row.link).join(', ')}`);
        }
      })
    );
    // One queue for every whole-vault scan, so they run after Obsidian's indexing and one after another, not side by side.
    const scheduler = new StartupScanScheduler({ app: this.app });
    this.startupScanScheduler = scheduler;
    // Every startup scan waits in that queue for Obsidian's indexing, so one component shows the indexing notice for all.
    this.addChild(
      new CallbackMetadataCacheReadyComponent(this.app, noop, {
        pluginNoticeComponent: this.pluginNoticeComponent,
        shouldShowIndexingNotice: (): boolean => RUN_MODE_GROUPS.some((group) => isContinuous(group))
      })
    );
    this.linkEngineComponent = this.addChild(new LinkEngineComponent({ app: this.app, engine: linkEngine, scheduler }));
    this.addChild(new RenameHandlerBatchComponent({ app: this.app, engine: this.linkEngine }));
    this.noteSeverityComponent = this.addChild(new NoteSeverityComponent({ app: this.app, engine: this.linkEngine }));
    const syntaxCheckComponent = this.addChild(
      new SyntaxCheckComponent({ app: this.app, engine: this.linkEngine, openResultCache: (): Promise<null | SyntaxResultCache> => this.openSyntaxResultCache(), scheduler })
    );
    const frontmatterSchemaComponent = this.addChild(
      new FrontmatterSchemaComponent({
        app: this.app,
        engine: this.linkEngine,
        getSchemaLines: (): readonly string[] => this.pluginSettings.frontmatterSchemas,
        isEnabled: (): boolean => isCheckEnabled('frontmatter-schema', this.pluginSettings),
        scheduler
      })
    );
    const pathCompatibilityComponent = this.addChild(
      new PathCompatibilityComponent({ app: this.app, engine: this.linkEngine, getScope: (): PathRepairScope => this.getPathRepairScope(), scheduler })
    );
    const communityPluginComponent = this.addChild(new CommunityPluginComponent({ app: this.app, engine: this.linkEngine }));
    const misplacedAttachmentComponent = this.addChild(
      new MisplacedAttachmentComponent({
        app: this.app,
        engine: this.linkEngine,
        getMode: (): ExternalAttachmentLinkMode => this.getExternalAttachmentLinkMode(),
        getTreatAsAttachmentExtensions: (): readonly string[] => this.pluginSettings.treatAsAttachmentExtensions,
        isSharedAttachmentPath: (path): boolean => this.sharedPathRuleCache.getExclusion(this.pluginSettings.sharedAttachmentPaths)(path, false),
        scheduler,
        shouldAcceptSubfolders: (): boolean => this.pluginSettings.shouldAcceptAttachmentSubfolders
      })
    );
    this.htmlCheckComponent = this.addChild(
      new HtmlCheckComponent({
        app: this.app,
        engine: this.linkEngine,
        isEnabled: (): boolean => isCheckEnabled('html', this.pluginSettings) || isCheckEnabled('missing-html-resource', this.pluginSettings),
        onStatusChanged: (): void => {
          this.renderProblemsViews();
        },
        scheduler
      })
    );
    const nameSpellingComponent = this.addChild(
      new NameSpellingComponent({
        app: this.app,
        engine: this.linkEngine,
        getScope: (): NameSpellingScope => getNameSpellingScope(this.pluginSettings),
        loader: new SpellingDictionaryLoader({
          download: downloadText,
          onDownload: (language): void => {
            this.pluginNoticeComponent.showNotice(`Downloading the ${language.name} spelling dictionary.`);
          },
          openStore: (): Promise<LocalDataStore> => LocalDataStore.open({ pluginId: this.manifest.id, storeId: SPELLING_DICTIONARY_STORE_ID, vaultId: this.app.appId }),
          yieldToEventLoop
        }),
        notify: (message): void => {
          this.pluginNoticeComponent.showNotice(message);
        },
        scheduler
      })
    );
    const externalUrlCheckComponent = this.addChild(
      new ExternalUrlCheckComponent({
        app: this.app,
        engine: this.linkEngine,
        getSettings: (): ExternalUrlCheckSettings => this.getExternalUrlCheckSettings(),
        pluginNoticeComponent: this.pluginNoticeComponent,
        userAgent: `Mozilla/5.0 (compatible; ObsidianVaultCaretaker/${this.manifest.version}; +https://github.com/mnaoumov/obsidian-vault-caretaker)`
      })
    );
    const checks: CheckComponents = { communityPluginComponent, externalUrlCheckComponent, frontmatterSchemaComponent, htmlCheckComponent: this.htmlCheckComponent, misplacedAttachmentComponent, nameSpellingComponent, pathCompatibilityComponent, syntaxCheckComponent };
    this.vaultChecker = new VaultChecker({
      abortSignal: this.abortSignalComponent.abortSignal,
      app: this.app,
      engine: this.linkEngine,
      getSeverity: (problem): ProblemSeverity => this.getProblemSeverity(problem),
      pluginNoticeComponent: this.pluginNoticeComponent,
      ...checks
    });
    this.followSettings(settingsComponent, checks);
    const isBulkOperationCommitEnabled = (): boolean => this.pluginSettings.shouldCommitBulkOperations;
    const bulkOperationCommitComponent = this.addChild(
      new BulkOperationCommitComponent({ app: this.app, isEnabled: isBulkOperationCommitEnabled, pluginId: this.manifest.id, pluginNoticeComponent: this.pluginNoticeComponent })
    );
    async function runBulkOperation(summary: string, operation: () => Promise<void>): Promise<void> {
      await bulkOperationCommitComponent.runBulkOperation({ operation, summary });
    }
    const engineForBatch = this.linkEngine;
    this.incompatiblePathFixer = new IncompatiblePathFixer({
      abortSignal: this.abortSignalComponent.abortSignal,
      app: this.app,
      beginBatch: (): () => void => engineForBatch.beginBatch(),
      getPreservation: (): OriginalNamePreservation => ({
        shouldAddOriginalNameAsAlias: this.pluginSettings.shouldAddOriginalNameAsAlias,
        shouldCreateNoteToPreserveOriginalName: this.pluginSettings.shouldCreateNoteToPreserveOriginalName,
        sidecarNoteNamePattern: this.pluginSettings.sidecarNoteNamePattern
      }),
      getScope: (): PathRepairScope => this.getPathRepairScope(),
      keepPath: (path): Promise<void> => this.keepPathCompatibilityPath(path),
      pathCompatibilityComponent,
      pluginNoticeComponent: this.pluginNoticeComponent,
      resourceLockComponent: this.resourceLockComponent,
      reviewRepairs: showIncompatiblePathReviewModal,
      runBulkOperation,
      showNotice: (message): void => {
        this.pluginNoticeComponent.showNotice(message);
      }
    });
    const repairs = this.addChild(
      new AutoRepairComponent({
        app: this.app,
        engine: this.linkEngine,
        isEnabled: (): boolean => this.pluginSettings.isAutoRepairEnabled && isContinuous('links'),
        notify: showRepairNotice.bind(undefined, this.pluginNoticeComponent),
        resourceLockComponent: this.resourceLockComponent
      })
    );
    // Obsidian's CJS declarations and CodeMirror's ESM declarations have distinct private type identities.
    this.registerEditorExtension(castTo(repairs.extension));
    const readableBlockIdComponent = this.addChild(
      new ReadableBlockIdComponent({
        app: this.app,
        applyEdits: (edits): Promise<void> => repairs.applyEdits(edits),
        isOfferEnabled: (): boolean => this.pluginSettings.shouldOfferReadableBlockIdRename,
        notify: showRepairNotice.bind(undefined, this.pluginNoticeComponent),
        pluginNoticeComponent: this.pluginNoticeComponent,
        undoEdits: (edits): Promise<void> => repairs.undo(edits)
      })
    );
    this.readableBlockIdComponent = readableBlockIdComponent;
    this.registerEditorExtension(castTo(readableBlockIdComponent.extension));
    this.problemFixes = new ProblemFixes({
      addAcceptedWord: (word): Promise<void> => this.addAcceptedWord(word),
      addExternalUrlIgnorePattern: (pattern): Promise<void> => this.addExternalUrlIgnorePattern(pattern),
      app: this.app,
      getFolderNoteFileNames: (): readonly string[] => this.pluginSettings.folderNoteFileNames,
      getNameSuggestions: (word): readonly string[] => nameSpellingComponent.suggest(word),
      getPathRepairScope: (): PathRepairScope => this.getPathRepairScope(),
      getProblems: (): readonly import('./link-model.ts').LinkProblem[] => this.getProblems(),
      normalizeUnicodeName: (file): Promise<UnicodeNormalizationOutcome> => pathCompatibilityComponent.normalizeUnicodeName(file),
      notify: showRepairNotice.bind(undefined, this.pluginNoticeComponent),
      onStaleProblem: (problem): void => {
        judgeStaleNote(this.app, linkEngine, problem.row.sourcePath);
      },
      repairs,
      runBulkOperation,
      shouldAcceptAttachmentSubfolders: (): boolean => this.pluginSettings.shouldAcceptAttachmentSubfolders,
      shouldUseGitHistory: (): boolean => this.pluginSettings.shouldUseGitHistory,
      verifyLinkProblem: (problem): Promise<LinkProblemVerdict> => verifyLinkProblem(this.app, problem)
    });
    const engine = this.linkEngine;
    const getFixMode = (problem: LinkProblem): CheckFixMode => getProblemFixMode(problem, this.pluginSettings);
    this.checkFixer = new CheckFixer({
      confirmPlan: (plan: UnambiguousFixPlan, problemCount: number): Promise<boolean> =>
        confirm({
          app: this.app,
          cssClasses: ['vault-caretaker-fix-all-preview'],
          message: renderFixPreview(plan, problemCount),
          okButtonText: `Apply ${String(plan.fixes.length)} fix(es)`,
          title: 'Fix the problems found'
        }),
      getMode: getFixMode,
      problemFixes: this.problemFixes
    });
    this.autoFixComponent = this.addChild(
      new AutoFixComponent({
        app: this.app,
        engine,
        fixer: this.checkFixer,
        isFollowed: (problem): boolean => {
          const group = getProblemGroup(problem);
          return getFixMode(problem) !== CheckFixMode.ReportOnly && group !== null && isContinuous(group);
        },
        onError: (error): void => {
          this.showProblemError(error);
        }
      })
    );
    const diagnostics = new EditorProblems({
      getPath: (state): null | string => state.field(castTo<StateField<MarkdownFileInfo>>(editorInfoField), false)?.file?.path ?? null,
      getProblems: (path): readonly LinkProblem[] => engine.getProblems(path),
      getSeverity: (problem): ProblemSeverity => engine.getSeverity(problem),
      showFixes: (problem, view): void => {
        this.showEditorFixes(problem, view);
      },
      subscribe: (refresh): () => void => {
        const ref = engine.onChanged((change) => {
          for (const path of change.sourcePaths) {
            refresh(path);
          }
        });
        return (): void => {
          engine.offref(ref);
        };
      }
    });
    this.registerEditorExtension(castTo(diagnostics.extension));
    this.addCommand({
      editorCheckCallback: (checking, editor) => {
        const problem = diagnostics.getProblemAtCursor(editor.cm);
        if (!problem) {
          return false;
        }
        if (!checking) {
          this.showEditorFixes(problem, editor.cm);
        }
        return true;
      },
      id: 'quick-fixes-at-cursor',
      name: 'Quick fixes at cursor'
    });
    this.registerView(PROBLEMS_VIEW_TYPE, (leaf) => new ProblemsView(leaf, this));
    this.addCommand({
      callback: () => {
        invokeAsyncSafely(() => this.openProblems());
      },
      id: 'open-problems',
      name: 'Open problems'
    });
    this.addRibbonIcon('list-checks', 'Open problems', () => {
      invokeAsyncSafely(() => this.openProblems());
    });
    const runCheck = (scope: CheckScope): Promise<void> => this.runCheck(scope);
    const settingsImporter = new ConsistentAttachmentsAndLinksSettingsImporter({ app: this.app, pluginNoticeComponent: this.pluginNoticeComponent, settingsComponent });

    // `OpenDemoVaultCommandHandler` is what makes the README's first demo-vault route real: it downloads
    // The `<plugin-id>-demo-vault.zip` attached to the GitHub release and opens it as a vault in
    // A new window. It is not registered automatically -- a demo vault without this command can only be
    // Reached by downloading the asset by hand. It hides itself on mobile, so no platform guard is needed.
    await this.commandHandlerComponent.registerCommandHandlers(() => [
      new OpenDemoVaultCommandHandler({
        app: this.app,
        pluginId: this.manifest.id,
        pluginNoticeComponent: this.pluginNoticeComponent,
        pluginVersion: this.manifest.version
      }),
      new CheckFileCommandHandler(runCheck),
      new CheckFileInEditorCommandHandler(runCheck),
      new CheckFolderCommandHandler(runCheck),
      new CheckSelectedFolderCommandHandler(this.app, runCheck),
      new CheckVaultCommandHandler(runCheck),
      new CheckVaultForErrorsCommandHandler(() => this.runErrorCheck()),
      new CopyLinkToBlockCommandHandler(readableBlockIdComponent),
      new ExportProblemsCommandHandler(() => this.exportProblems()),
      new FixIncompatiblePathsCommandHandler(() => this.fixIncompatiblePaths()),
      new ForgetSyntaxResultsCommandHandler(() => this.forgetSyntaxResults(syntaxCheckComponent)),
      new ImportConsistentAttachmentsAndLinksSettingsCommandHandler(() => settingsImporter.importSettings()),
      new RenameBlockIdCommandHandler(readableBlockIdComponent),
      new RenameBlockIdsFromListCommandHandler(() => this.renameBlockIdsFromList()),
      new StopCheckCommandHandler(() => this.vaultChecker),
      new UndoBulkOperationCommandHandler({ bulkOperationCommitComponent, isEnabled: isBulkOperationCommitEnabled })
    ]);
    // After the commands, so the Commands and menus section lists the context-menu ones.
    this.addChild(
      new PluginSettingsTabComponent({
        commandHandlerComponent: this.commandHandlerComponent,
        gitHubRepo: GITHUB_REPO,
        plugin: this,
        pluginSettingsTab: new PluginSettingsTab({ plugin: this, pluginSettingsComponent: settingsComponent })
      })
    );
  }

  /**
  Ends a check command by fixing the problems it listed whose check is set to fix automatically or on confirm.
  */
  private async fixCheckedProblems(scope: CheckScope): Promise<void> {
    try {
      await this.checkFixer?.fix(() => this.getProblems().filter((problem) => isInScope(problem.row.sourcePath, scope)));
    } catch (error) {
      this.showProblemError(error);
    }
  }

  /**
  Applies a changed setting at once, whether the user changed it here or it synced from another device.
  */
  private followSettings(settingsComponent: PluginSettingsComponent, checks: CheckComponents): void {
    // Copies, because the settings object is edited in place.
    let applied = getAppliedSettings(settingsComponent.settings);
    const apply = (): void => {
      const previous = applied;
      applied = getAppliedSettings(settingsComponent.settings);
      const runModePlan = planRunModeRefresh(previous.runModes, applied.runModes);
      if (runModePlan === 'all') {
        this.restartChecks(checks);
        return;
      }
      for (const group of runModePlan) {
        GROUP_REFRESHERS[group](checks);
      }
      if (applied.fixModes !== previous.fixModes) {
        this.autoFixComponent?.fixAll();
      }
      if (!isDeepEqual(applied.pathRules, previous.pathRules)) {
        checks.pathCompatibilityComponent.refresh();
      }
      if (!isDeepEqual(applied.attachmentRules, previous.attachmentRules)) {
        checks.misplacedAttachmentComponent.refresh();
      }
      if (!isDeepEqual(applied.externalUrlRules, previous.externalUrlRules)) {
        checks.externalUrlCheckComponent.refreshAll();
      }
      if (applied.schemaRules !== previous.schemaRules) {
        checks.frontmatterSchemaComponent?.refresh();
      }
      if (applied.spellingRules !== previous.spellingRules) {
        checks.nameSpellingComponent?.refresh();
      }
      if (!isDeepEqual(applied.htmlRules, previous.htmlRules)) {
        checks.htmlCheckComponent.refreshAll();
      }
      if (applied.severityRules !== previous.severityRules) {
        this.linkEngine?.refreshSeverities();
      }
      this.renderProblemsViews();
    };
    registerAsyncEvent(this, settingsComponent.on('saveSettings', apply));
    registerAsyncEvent(this, settingsComponent.on('loadSettings', apply));
  }

  /**
  Drops the kept syntax results and, in continuous mode, reads every note again.
  */
  private async forgetSyntaxResults(syntaxCheckComponent: SyntaxCheckComponent): Promise<void> {
    await syntaxCheckComponent.forgetResults();
    syntaxCheckComponent.refresh();
    this.pluginNoticeComponent.showNotice(
      this.linkEngine?.isContinuous('syntax') ? 'The kept syntax results were dropped, so every note is read again now.' : 'The kept syntax results were dropped, so the next check reads every note.'
    );
  }

  private getProblems(): readonly import('./link-model.ts').LinkProblem[] {
    return this.linkEngine?.getAllProblems() ?? [];
  }

  private getProblemsView(): null | ProblemsView {
    const view = getLoadedViewOfType(this.app, PROBLEMS_VIEW_TYPE);
    return view instanceof ProblemsView ? view : null;
  }

  private async openProblems(): Promise<void> {
    const leaf = this.app.workspace.getLeavesOfType(PROBLEMS_VIEW_TYPE)[0] ?? this.app.workspace.getRightLeaf(false);
    if (!leaf) {
      return;
    }

    await leaf.setViewState({ active: true, type: PROBLEMS_VIEW_TYPE });
    await this.app.workspace.revealLeaf(leaf);
  }

  /**
  Opens the syntax results kept from the previous start, in this vault's own IndexedDB store.
  */
  private async openSyntaxResultCache(): Promise<SyntaxResultCache> {
    const store = await LocalDataStore.open({ pluginId: this.manifest.id, storeId: SYNTAX_RESULT_STORE_ID, vaultId: this.app.appId });
    try {
      return await SyntaxResultCache.load(store, SYNTAX_RESULT_VERSION);
    } catch (error) {
      store.close();
      throw error;
    }
  }

  /**
  On a Windows device, remembers this vault root's length in the synced settings when it is the longest Windows root seen
  so far, so every other device judges Windows' path budget against a real Windows root.
  */
  private async rememberWindowsVaultRoot(settingsComponent: PluginSettingsComponent): Promise<void> {
    const real = getDataAdapterEx(this.app).basePath.length;
    if (getCurrentPathCompatibilityPlatform() !== PathCompatibilityPlatform.Windows || real <= settingsComponent.settings.rememberedWindowsVaultRootPathLength) {
      return;
    }
    await settingsComponent.editAndSave((settings) => {
      settings.rememberedWindowsVaultRootPathLength = Math.max(settings.rememberedWindowsVaultRootPathLength, real);
    });
  }

  private renderProblemsViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(PROBLEMS_VIEW_TYPE)) {
      if (leaf.view instanceof ProblemsView) {
        leaf.view.refresh();
      }
    }
  }

  /**
  A typed length wins. Otherwise the real root, or, while Windows is checked, the longest Windows root any device
  remembered when that is longer.
  */
  private resolveMaxVaultRootPathLength(platforms: readonly PathCompatibilityPlatform[]): number {
    const settings = this.pluginSettings;
    if (settings.maxVaultRootPathLength !== 0) {
      return settings.maxVaultRootPathLength;
    }
    const real = getDataAdapterEx(this.app).basePath.length;
    return platforms.includes(PathCompatibilityPlatform.Windows) ? Math.max(real, settings.rememberedWindowsVaultRootPathLength) : real;
  }

  /**
  Drops every problem and starts over under the current check mode: a full scan, or nothing until a check runs.
  */
  private restartChecks(checks: CheckComponents): void {
    const engine = ensureNonNullable(this.linkEngine);
    this.vaultChecker?.reset();
    checks.misplacedAttachmentComponent.reset();
    engine.reset();
    invokeAsyncSafely(() => engine.initializeInBatches(ensureNonNullable(this.startupScanScheduler)));
    checks.syntaxCheckComponent.refresh();
    checks.frontmatterSchemaComponent?.refresh();
    checks.pathCompatibilityComponent.refresh();
    checks.communityPluginComponent.refresh();
    checks.nameSpellingComponent?.refresh();
    checks.htmlCheckComponent.refreshAll();
    // Behind the link snapshot, so the notes are judged once, from its rows, as at start.
    checks.misplacedAttachmentComponent.restart();
    this.renderProblemsViews();
  }

  private showEditorFixes(problem: RangedLinkProblem, view: EditorView): void {
    const snapshot = view.state.doc;
    const path = getPath();
    function getPath(): null | string {
      return view.state.field(castTo<StateField<MarkdownFileInfo>>(editorInfoField), false)?.file?.path ?? null;
    }
    invokeAsyncSafely(async () => {
      try {
        const fixes = await this.problemFixes?.getFixes(problem) ?? [];
        const position = problem.row.position;
        if (!view.dom.isConnected || view.state.doc !== snapshot || getPath() !== path) {
          return;
        }
        if (fixes.length === 0) {
          this.pluginNoticeComponent.showNotice('No quick fix for this problem: review it by hand.');
          return;
        }
        const coords = view.coordsAtPos(Math.min(position.start.offset, view.state.doc.length));
        if (!coords) {
          return;
        }
        const menu = new Menu();
        for (const action of fixes) {
          menu.addItem((item) =>
            item.setTitle(action.label).onClick(() => {
              invokeAsyncSafely(async () => {
                try {
                  if (view.state.doc !== snapshot || getPath() !== path) {
                    return;
                  }
                  await action.run();
                } catch (error) {
                  this.showProblemError(error);
                }
              });
            })
          );
        }
        menu.showAtPosition({ x: coords.left, y: coords.bottom });
      } catch (error) {
        this.showProblemError(error);
      }
    });
  }
}

/**
Copies the settings that a running check has to be told about.
*/
function getAppliedSettings(settings: ReadonlyPluginSettings<PluginSettings>): AppliedSettings {
  return {
    attachmentRules: [settings.externalAttachmentLinkMode, isCheckEnabled('misplaced-attachment', settings), [...settings.sharedAttachmentPaths], [...settings.treatAsAttachmentExtensions], settings.shouldAcceptAttachmentSubfolders],
    externalUrlRules: [settings.isExternalUrlCheckEnabled, [...settings.externalUrlIgnorePatterns], { ...settings.externalUrlSeverities }],
    fixModes: JSON.stringify(settings.checkFixModes),
    htmlRules: [isCheckEnabled('html', settings), isCheckEnabled('missing-html-resource', settings)],
    pathRules: [settings.maxVaultRootPathLength, settings.rememberedWindowsVaultRootPathLength, settings.shouldCheckEveryPlatform, settings.shouldNormalizeUnicodeNames, JSON.stringify(settings.pathCompatibilityExcludePaths), ...settings.pathCompatibilityPlatforms],
    runModes: { checkMode: settings.checkMode, checkRunModes: { ...settings.checkRunModes } },
    schemaRules: JSON.stringify([settings.frontmatterSchemas, isCheckEnabled('frontmatter-schema', settings)]),
    severityRules: JSON.stringify([settings.checkSeverities, settings.externalUrlSeverities, settings.severityOverrides, settings.reportPath]),
    spellingRules: JSON.stringify(getNameSpellingScope(settings))
  };
}

function getNameSpellingScope(settings: ReadonlyPluginSettings<PluginSettings>): NameSpellingScope {
  const isDictionaryCheckEnabled = isCheckEnabled('misspelled-name', settings) || isCheckEnabled('unaccented-name', settings);
  return {
    acceptedWords: settings.acceptedWords,
    excludePaths: settings.spellingExcludePaths,
    includePaths: settings.spellingIncludePaths,
    isDictionaryCheckEnabled,
    isEnabled: isDictionaryCheckEnabled || isCheckEnabled('mixed-script-name', settings),
    languages: settings.spellingLanguages,
    shouldCheckAttachments: settings.shouldCheckAttachmentNameSpelling,
    treatAsAttachmentExtensions: settings.treatAsAttachmentExtensions
  };
}

/**
Judges again a note whose listed link problem the disk contradicts, and drops what notes gone from the vault list.

@param app - The app.
@param engine - The link engine.
@param path - The note's path.
*/
function judgeStaleNote(app: App, engine: LinkEngine, path: string): void {
  engine.dropVanishedSources();
  if (app.vault.getFileByPath(path)) {
    engine.checkLinks([path]);
  }
}
