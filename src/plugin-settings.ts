import {
  getCurrentPathCompatibilityPlatform,
  PATH_COMPATIBILITY_PLATFORMS,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';

import type { CheckFixMode } from './check-fix-mode.ts';
import type { CheckGroup } from './check-run-mode.ts';
import type {
  ProblemCheck,
  ProblemSeverity
} from './problem-severity.ts';
import type { ReportableUrlStatus } from './url-checker.ts';

import { PATH_ENTRY_SYNTAX_VERSION } from './legacy-path-entries.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import { FOLDER_NOTE_FILE_NAMES } from './missing-targets.ts';
import { DEFAULT_EXTERNAL_URL_SEVERITIES } from './problem-severity.ts';

const DEFAULT_EXTERNAL_URL_CACHE_HOURS = 24;
const DEFAULT_EXTERNAL_URL_TIMEOUT_IN_SECONDS = 10;

/**
When the vault is checked.
*/
export enum CheckMode {
  /**
  Every change is checked as it happens, after one vault scan at startup.
  */
  Continuous = 'Continuous',
  /**
  Nothing is checked until a check command runs; after that, only the notes listed as problems are followed.
  */
  OnDemand = 'OnDemand'
}

/**
The plugin's settings, saved in its data file under these names.
*/
export class PluginSettings {
  /**
  The words the spelling check of names takes as right, in any letter case.
  */
  public acceptedWords: string[] = [];
  /**
  What happens to a problem of each check once it is found, where the user chose other than report only. Only the
  checks in `FIXABLE_CHECKS` take a mode.
  */
  public checkFixModes: Partial<Record<ProblemCheck, CheckFixMode>> = {};
  /**
  When the vault is checked.
  */
  public checkMode = CheckMode.Continuous;
  /**
  The groups of checks the user set to run on demand while {@link checkMode} is continuous. A group missing here runs
  continuously.
  */
  public checkRunModes: Partial<Record<CheckGroup, CheckMode>> = {};
  /**
  The level each check reports at, where the user chose one other than its default. `Off` stops a check reporting, and
  where that saves work, stops it running.
  */
  public checkSeverities: Partial<Record<ProblemCheck, ProblemSeverity>> = {};
  /**
  Which references to an attachment outside the referencing note's attachment folder are reported.
  */
  public externalAttachmentLinkMode = ExternalAttachmentLinkMode.Report;
  /**
  How many hours an answer about a web address is reused before the site is asked again; `0` asks every time.
  */
  public externalUrlCacheHours = DEFAULT_EXTERNAL_URL_CACHE_HOURS;
  /**
  Host names and addresses the web address check skips. See `isIgnoredByPattern`.
  */
  public externalUrlIgnorePatterns: string[] = [];
  /**
  How each status of a web address is reported. Only an address the site says is gone is an error by default; the
  others say why the check could not tell.
  */
  public externalUrlSeverities: Record<ReportableUrlStatus, ProblemSeverity> = { ...DEFAULT_EXTERNAL_URL_SEVERITIES };

  /**
  How many seconds a site has to answer before its address is reported as unreachable.
  */
  public externalUrlTimeoutInSeconds = DEFAULT_EXTERNAL_URL_TIMEOUT_IN_SECONDS;
  /**
  The file names a folder note is stored under, such as `index.md`. Such a name says nothing about which note it is, so a
  broken link's candidates match a moved folder note by its folder's name too.
  */
  public folderNoteFileNames: string[] = [...FOLDER_NOTE_FILE_NAMES];
  /**
  What a path repair replaces each forbidden character with; empty deletes it.
  */
  public forbiddenCharacterReplacement = '-';
  /**
  Per-character replacements that take precedence over {@link forbiddenCharacterReplacement}, one
  `<character>=<replacement>` line each, such as `:= -` or `?=` (which deletes `?`).
  */
  public forbiddenCharacterReplacements: string[] = [];
  /**
  The JSON Schemas notes' frontmatter is held to, one `<path, folder, glob or /regular expression/>: <schema file>` line
  each, or a schema file alone for every note. A note covered by several lines is held to each of them.
  */
  public frontmatterSchemas: string[] = [];
  /**
  Vault-relative paths, folders, globs and `/regular expressions/flags` whose rows the Problems view hides, in the
  `PathSettings` syntax.
  */
  public ignoredPaths: string[] = [];
  /**
  Whether editor operations may repair links automatically, in continuous mode.
  */
  public isAutoRepairEnabled = true;
  /**
  Whether the user has answered the offer to import the settings of `Consistent Attachments and Links`, by importing
  them or by dismissing it. The offer is shown once, at the first start that finds that plugin's data.
  */
  public isConsistentAttachmentsAndLinksImportAnswered = false;
  /**
  Whether a check command also asks each web address written in the checked notes whether it still opens. Off by
  default, because it sends a request to every site the notes link.
  */
  public isExternalUrlCheckEnabled = false;
  /**
  The length of the longest vault root path the vault is expected to live under; `0` means the running vault's own root.
  */
  public maxVaultRootPathLength = 0;
  /**
  Folders, globs or `/regular expressions/flags` whose names the path checks leave as they are: neither reported nor
  repaired, while every other check still reads them. For names another tool owns, such as a Calibre library.
  */
  public pathCompatibilityExcludePaths: string[] = [];
  /**
  The platforms whose naming rules every file and folder name is held to. Only the running platform starts on: every
  other one is the user saying where else the vault is synced.
  */
  public pathCompatibilityPlatforms: PathCompatibilityPlatform[] = getDefaultPlatforms();
  /**
  The syntax {@link ignoredPaths} and the path part of {@link severityOverrides} are written in. Saved data without it
  predates `PathSettings` there, and is converted once at load.
  */
  public pathEntrySyntaxVersion = PATH_ENTRY_SYNTAX_VERSION;
  /**
  The length of the longest vault root seen on a Windows device, `0` until one is seen. Kept in the synced data, so
  another device judges Windows' path budget against a real Windows root while {@link maxVaultRootPathLength} is `0`.
  */
  public rememberedWindowsVaultRootPathLength = 0;
  /**
  The note the problems are exported to.
  */
  public reportPath = 'problems-report.md';
  /**
  Per-path levels, one rule per line, `<path or glob>: <check>=<level>, ...`, a later line winning over an earlier one,
  like ESLint's `overrides`.
  */
  public severityOverrides: string[] = [];
  /**
  Folders, globs or `/regular expressions/flags` where any note may keep attachments; no reference into one is
  misplaced.
  */
  public sharedAttachmentPaths: string[] = [];
  /**
  Whether the misplaced-attachment check accepts an attachment in a subfolder of the note's attachment folder, such as
  `Attachments/Diagrams/a.png` for `Attachments`. Never when that folder is the vault root or the note's own folder.
  */
  public shouldAcceptAttachmentSubfolders = true;
  /**
  Whether a renamed item's original name is added to the `aliases` of the note that describes it, beside the `title` it
  is written to when the note has none.
  */
  public shouldAddOriginalNameAsAlias = true;
  /**
  Whether the spelling check reads the names of attachments too, beside those of notes and folders.
  */
  public shouldCheckAttachmentNameSpelling = false;
  /**
  Whether every platform's naming rules apply at once, whatever {@link pathCompatibilityPlatforms} says.
  */
  public shouldCheckEveryPlatform = false;
  /**
  Whether `Fix incompatible paths` and `Fix all unambiguous` record each run as git commits (`chore: before OP<n>`,
  then `OP<n>: <summary>`), so `git revert` or `Undo a bulk operation...` undoes it. Desktop only, for a vault inside a
  git work tree.
  */
  public shouldCommitBulkOperations = false;
  /**
  Whether a missing folder note or sidecar note may be created to hold the original name of a renamed item.
  */
  public shouldCreateNoteToPreserveOriginalName = false;
  /**
  Whether a name stored on disk in a Unicode form other than NFC is reported. Such names come from outside Obsidian, and
  sync, git and backup tools see the two forms as two different names.
  */
  public shouldNormalizeUnicodeNames = true;
  /**
  Whether a notice offers readable words for the random block id Obsidian's `Copy link to block` writes.
  */
  public shouldOfferReadableBlockIdRename = true;
  /**
  Whether a broken link's candidates include the renames in the `git` history of the repository the vault lives in, on
  desktop. The strongest evidence of where a missing file went; it costs one `git log` when fixes are asked for.
  */
  public shouldUseGitHistory = true;
  /**
  Names the sidecar note that carries an attachment's original name. Tokens: `{{fileName}}` (the whole name),
  `{{basename}}`, `{{extension}}`. The default makes `diagram.png` answer `diagram.png.md`, which cannot collide with a
  real note the way `{{basename}}.md` can.
  */
  public sidecarNoteNamePattern = '{{fileName}}.md';
  /**
  Folders, globs or `/regular expressions/flags` whose names, and every name in them, the spelling check skips. Wins
  over {@link spellingIncludePaths}.
  */
  public spellingExcludePaths: string[] = [];
  /**
  The only folders, globs or `/regular expressions/flags` whose names the spelling check reads; every name when empty.
  */
  public spellingIncludePaths: string[] = [];
  /**
  The codes of the languages names are written in, from `SPELLING_LANGUAGES`. A word is right when the dictionary of any
  of them knows it. Each dictionary is downloaded once per device, while a check that needs it is on.
  */
  public spellingLanguages: string[] = [];
  /**
  The full-name endings of notes judged as attachments by the misplaced-attachment check, such as `.excalidraw.md`.
  */
  public treatAsAttachmentExtensions: string[] = ['.excalidraw.md'];
}

/**
Turns one platform on or off, keeping the platforms in their listed order.
*/
export function togglePlatform(platforms: readonly PathCompatibilityPlatform[], platform: PathCompatibilityPlatform, isEnabled: boolean): PathCompatibilityPlatform[] {
  return PATH_COMPATIBILITY_PLATFORMS.filter((candidate) => candidate === platform ? isEnabled : platforms.includes(candidate));
}

function getDefaultPlatforms(): PathCompatibilityPlatform[] {
  // A platform with no profile starts with every check off.
  return [getCurrentPathCompatibilityPlatform()].filter((platform): platform is PathCompatibilityPlatform => platform !== null);
}
