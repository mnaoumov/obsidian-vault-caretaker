import { ExternalAttachmentLinkMode } from '@mnaoumov/obsidian-lib/misplaced-attachment';
import {
  getCurrentPathCompatibilityPlatform,
  PATH_COMPATIBILITY_PLATFORMS,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';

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
  When the vault is checked.
  */
  public checkMode = CheckMode.Continuous;
  /**
  Which references to an attachment outside the referencing note's attachment folder are reported.
  */
  public externalAttachmentLinkMode = ExternalAttachmentLinkMode.Report;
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
