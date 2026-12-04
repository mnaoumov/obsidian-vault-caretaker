import { ExternalAttachmentLinkMode } from '@mnaoumov/obsidian-lib/misplaced-attachment';
import {
  getCurrentPathCompatibilityPlatform,
  PATH_COMPATIBILITY_PLATFORMS,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';

import type { ReportableUrlStatus } from './url-checker.ts';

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
How a web address with a given status is reported.
*/
export enum UrlProblemSeverity {
  Error = 'Error',
  Off = 'Off',
  Warning = 'Warning'
}

/**
The plugin's settings, saved in its data file under these names.
*/
export class PluginSettings {
  /**
  When the vault is checked.
  */
  public checkMode = CheckMode.Continuous;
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
  public externalUrlSeverities: Record<ReportableUrlStatus, UrlProblemSeverity> = {
    'gone': UrlProblemSeverity.Error,
    'moved': UrlProblemSeverity.Warning,
    'needs-login': UrlProblemSeverity.Warning,
    'not-checked': UrlProblemSeverity.Off,
    'site-error': UrlProblemSeverity.Warning,
    'unreachable': UrlProblemSeverity.Warning
  };

  /**
  How many seconds a site has to answer before its address is reported as unreachable.
  */
  public externalUrlTimeoutInSeconds = DEFAULT_EXTERNAL_URL_TIMEOUT_IN_SECONDS;
  /**
  What a path repair replaces each forbidden character with; empty deletes it.
  */
  public forbiddenCharacterReplacement = '-';
  /**
  Vault-relative paths, folders and globs whose rows the Problems view hides.
  */
  public ignoredPaths: string[] = [];
  /**
  Whether editor operations may repair links automatically, in continuous mode.
  */
  public isAutoRepairEnabled = true;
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
  The platforms whose naming rules every file and folder name is held to. Only the running platform starts on: every
  other one is the user saying where else the vault is synced.
  */
  public pathCompatibilityPlatforms: PathCompatibilityPlatform[] = getDefaultPlatforms();
  /**
  The note the problems are exported to.
  */
  public reportPath = 'problems-report.md';
  /**
  Whether a name stored on disk in a Unicode form other than NFC is reported. Such names come from outside Obsidian, and
  sync, git and backup tools see the two forms as two different names.
  */
  public shouldNormalizeUnicodeNames = true;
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
