import { extractNoteSettings } from '@mnaoumov/obsidian-lib/note-settings';
import { getNoteSettingsKey } from '@mnaoumov/obsidian-lib/note-settings-key';
import { PathCompatibilityViolationType } from '@mnaoumov/obsidian-lib/path-compatibility';
import { pathsValidator } from '@mnaoumov/obsidian-lib/path-settings';

import type { LinkProblem } from './link-model.ts';
import type { NameSpellingKind } from './name-spelling.ts';
import type { PathMatcher } from './path-rule-cache.ts';
import type { SyntaxIssueCode } from './syntax-checks.ts';
import type { ReportableUrlStatus } from './url-checker.ts';

import { getPathMatcher } from './path-rule-cache.ts';

/**
How a problem is reported, highest first, like ESLint's rule levels and VS Code's diagnostic severities.

The string values `Error`, `Warning` and `Off` are the ones saved web address severities already hold, so no saved
setting needs migrating.
*/
export enum ProblemSeverity {
  /**
  The vault is broken here: a dead link, an unparsable frontmatter block.
  */
  Error = 'Error',
  /**
  A fact worth knowing, not a problem to fix.
  */
  Info = 'Info',
  /**
  The check does not report, and where that saves work, does not run.
  */
  Off = 'Off',
  /**
  An improvement that may be taken or left.
  */
  Suggestion = 'Suggestion',
  /**
  Likely wrong and worth fixing soon.
  */
  Warning = 'Warning'
}

/**
Every check that has its own severity. A web address has one severity per status instead.
*/
export type ProblemCheck =
  | 'broken-fragment'
  | 'broken-link'
  | 'frontmatter-schema'
  | 'html'
  | 'incompatible-path'
  | 'misplaced-attachment'
  | 'missing-community-plugin'
  | 'missing-html-resource'
  | 'misspelled-name'
  | 'mixed-script-name'
  | 'name-collision'
  | 'unaccented-name'
  | 'unicode-not-normalized'
  | SyntaxIssueCode;

/**
The levels that report, highest first.
*/
export const REPORTED_SEVERITIES: readonly ProblemSeverity[] = [ProblemSeverity.Error, ProblemSeverity.Warning, ProblemSeverity.Info, ProblemSeverity.Suggestion];

/**
Every level, highest first, as the settings list them.
*/
export const PROBLEM_SEVERITIES: readonly ProblemSeverity[] = [...REPORTED_SEVERITIES, ProblemSeverity.Off];

/**
How each level is named to a reader.
*/
export const PROBLEM_SEVERITY_LABELS: Readonly<Record<ProblemSeverity, string>> = {
  [ProblemSeverity.Error]: 'Error',
  [ProblemSeverity.Info]: 'Info',
  [ProblemSeverity.Off]: 'Off',
  [ProblemSeverity.Suggestion]: 'Suggestion',
  [ProblemSeverity.Warning]: 'Warning'
};

/**
Each check's level until the user sets another. A break is an error; a candidate to review is a warning.
*/
export const DEFAULT_CHECK_SEVERITIES: Readonly<Record<ProblemCheck, ProblemSeverity>> = {
  'broken-fragment': ProblemSeverity.Error,
  'broken-link': ProblemSeverity.Error,
  'duplicate-frontmatter-key': ProblemSeverity.Error,
  // The first definition wins and the note still renders.
  'duplicate-reference-definition': ProblemSeverity.Warning,
  'frontmatter-parse-error': ProblemSeverity.Error,
  // The frontmatter parses; only the value YAML warns about is read other than written.
  'frontmatter-parse-warning': ProblemSeverity.Warning,
  // The note still works; only a rule the user wrote for its properties is broken.
  'frontmatter-schema': ProblemSeverity.Warning,
  // A finding from a lexical index is a candidate, reviewed rather than asserted.
  'html': ProblemSeverity.Warning,
  'incompatible-path': ProblemSeverity.Error,
  // The note still reports at the levels the settings give.
  'invalid-severity-property': ProblemSeverity.Warning,
  // The attachment still resolves; only its place is questioned.
  'misplaced-attachment': ProblemSeverity.Warning,
  // An enabled id with no plugin may be one still syncing to this device.
  'missing-community-plugin': ProblemSeverity.Warning,
  'missing-html-resource': ProblemSeverity.Error,
  // The spelling of names is a matter of taste to most vaults, and needs the languages chosen first.
  'misspelled-name': ProblemSeverity.Off,
  'mixed-script-name': ProblemSeverity.Off,
  'name-collision': ProblemSeverity.Error,
  // Many people leave accents out of names on purpose.
  'unaccented-name': ProblemSeverity.Off,
  'unclosed-code-fence': ProblemSeverity.Error,
  'unclosed-code-span': ProblemSeverity.Error,
  'unclosed-comment': ProblemSeverity.Error,
  'unclosed-link-destination': ProblemSeverity.Error,
  'unicode-not-normalized': ProblemSeverity.Error,
  'unquoted-frontmatter-link': ProblemSeverity.Error,
  'unterminated-quote': ProblemSeverity.Error
};

/**
Every check, in the order the settings list them.
*/
export const PROBLEM_CHECKS: readonly ProblemCheck[] = Object.keys(DEFAULT_CHECK_SEVERITIES) as ProblemCheck[];

/**
How each check is named in the settings.
*/
export const PROBLEM_CHECK_LABELS: Readonly<Record<ProblemCheck, string>> = {
  'broken-fragment': 'Link to a missing heading or block',
  'broken-link': 'Link to a missing note or attachment',
  'duplicate-frontmatter-key': 'Repeated frontmatter key',
  'duplicate-reference-definition': 'Repeated reference definition',
  'frontmatter-parse-error': 'Frontmatter that does not parse',
  'frontmatter-parse-warning': 'Frontmatter value read other than written',
  'frontmatter-schema': 'Properties that break their schema',
  'html': 'HTML problem',
  'incompatible-path': 'Name a platform cannot store',
  'invalid-severity-property': 'Severity property that does not parse',
  'misplaced-attachment': 'Misplaced attachment',
  'missing-community-plugin': 'Enabled community plugin that is not installed',
  'missing-html-resource': 'HTML image or media pointing at a missing file',
  'misspelled-name': 'Misspelled word in a name',
  'mixed-script-name': 'Name mixing Latin and Cyrillic look-alike letters',
  'name-collision': 'Names that collide',
  'unaccented-name': 'Word in a name written without its accents',
  'unclosed-code-fence': 'Unclosed code fence',
  'unclosed-code-span': 'Unclosed code span',
  'unclosed-comment': 'Unclosed comment',
  'unclosed-link-destination': 'Unclosed link destination',
  'unicode-not-normalized': 'Name not stored in Unicode NFC',
  'unquoted-frontmatter-link': 'Unquoted link in frontmatter',
  'unterminated-quote': 'Unterminated quote in frontmatter'
};

/**
How each status of a web address is reported until the user sets another. Only an address the site says is gone is an
error; the others say why the check could not tell.
*/
export const DEFAULT_EXTERNAL_URL_SEVERITIES: Readonly<Record<ReportableUrlStatus, ProblemSeverity>> = {
  'gone': ProblemSeverity.Error,
  'moved': ProblemSeverity.Warning,
  'needs-login': ProblemSeverity.Warning,
  'not-checked': ProblemSeverity.Off,
  'site-error': ProblemSeverity.Warning,
  'unreachable': ProblemSeverity.Warning
};

/**
The settings a severity is read from.
*/
export interface ProblemSeveritySettings {
  /**
  The levels the user chose; a check missing here takes its default.
  */
  readonly checkSeverities: Readonly<Partial<Record<ProblemCheck, ProblemSeverity>>>;
  readonly externalUrlSeverities: Readonly<Record<ReportableUrlStatus, ProblemSeverity>>;
  /**
  The problems report note. It quotes other notes' problems, so its own problems are always {@link ProblemSeverity.Off}:
  otherwise every check would flag the report for what it quotes.
  */
  readonly reportPath?: string;
  /**
  Per-path levels, one rule per line, `<path or glob>: <check>=<level>, ...`. See {@link parseSeverityOverride}.
  */
  readonly severityOverrides?: readonly string[];
}

/**
What one entry of an override sets: a check, every web address (`external-url`), or every check (`*`).
*/
export type SeverityOverrideTarget = '*' | 'external-url' | ProblemCheck;

/**
The target that covers every web address, whatever its status.
*/
export const EXTERNAL_URL_OVERRIDE_TARGET = 'external-url';

/**
The target that covers every check.
*/
export const ALL_CHECKS_OVERRIDE_TARGET = '*';

/**
The level set for each target, by an override line or by a note.
*/
export type SeverityLevels = ReadonlyMap<SeverityOverrideTarget, ProblemSeverity>;

/**
One parsed override line: the paths it covers and the level it sets for each target.
*/
export interface SeverityOverride {
  readonly levels: SeverityLevels;
  readonly pattern: string;
}

/**
The plugin's name, equal to `name` in `manifest.json`. A constant rather than the running plugin's manifest, because
`findSyntaxIssues` takes a note's text alone, so its results can be kept by that text.
*/
export const PLUGIN_NAME = 'Vault Caretaker';

/**
The frontmatter property that holds a note's own settings: the plugin name in camelCase, with members named as the
`PluginSettings` fields they override.
*/
export const NOTE_SETTINGS_PROPERTY = getNoteSettingsKey(PLUGIN_NAME);

/**
The member of {@link NOTE_SETTINGS_PROPERTY} that sets levels for the problems in its own note, as an `eslint-disable`
comment does for its file. It wins over the settings, and is named after the `checkSeverities` setting.
*/
export const NOTE_SEVERITY_KEY = 'checkSeverities';

/**
Why a {@link NOTE_SETTINGS_PROPERTY} value, or a part of it, is not read: the message, and the keys from the property's value down to
the node at fault, which is that key itself when {@link NoteSeverityError.isKey} is set and its value otherwise.
*/
export interface NoteSeverityError {
  readonly isKey: boolean;
  readonly message: string;
  readonly path: readonly string[];
}

/**
Reads the levels a note sets for its own problems, or `null` when it sets none.
*/
export type NoteSeverityReader = (sourcePath: string) => null | SeverityLevels;

/**
The settings a note can set under {@link NOTE_SETTINGS_PROPERTY}. The entries are checked by {@link parseNoteSeverities}.
*/
interface NoteSettings {
  readonly checkSeverities: Readonly<Record<string, unknown>>;
}

/**
The check each kind of spelling problem belongs to.
*/
const NAME_SPELLING_CHECKS: Readonly<Record<NameSpellingKind, ProblemCheck>> = {
  'accent': 'unaccented-name',
  'misspelled': 'misspelled-name',
  'mixed-script': 'mixed-script-name'
};

const parsedOverridesCache = new WeakMap<readonly string[], readonly SeverityOverride[]>();
const overrideMatchersCache = new WeakMap<SeverityOverride, PathMatcher>();
const noteLevelsCache = new WeakMap<object, null | SeverityLevels>();

/**
The levels every check takes while the user has set none.
*/
export const DEFAULT_SEVERITY_SETTINGS: ProblemSeveritySettings = {
  checkSeverities: {},
  externalUrlSeverities: DEFAULT_EXTERNAL_URL_SEVERITIES
};

/**
Finds what is wrong with the value of a note's {@link NOTE_SETTINGS_PROPERTY} property, or `null` when all of it is
read: a value that is not a mapping, a {@link NOTE_SEVERITY_KEY} member that does not parse, or a member that is no note
setting. Only the first two leave the note without levels.
*/
export function findNoteSettingsError(value: unknown): NoteSeverityError | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (!isPlainMapping(value)) {
    return explainNoLevels({
      isKey: false,
      message: `Set ${NOTE_SETTINGS_PROPERTY} to a mapping with ${NOTE_SEVERITY_KEY} under it, such as ${NOTE_SEVERITY_KEY}: { broken-link: off }.`,
      path: []
    });
  }
  const parsed = parseNoteSeverities(value[NOTE_SEVERITY_KEY]);
  if (isNoteSeverityError(parsed)) {
    return explainNoLevels(parsed);
  }
  const unknownKey = Object.keys(value).find((key) => key !== NOTE_SEVERITY_KEY);
  return unknownKey === undefined
    ? null
    : { isKey: true, message: `"${unknownKey}" in ${NOTE_SETTINGS_PROPERTY} is not a note setting, so it is ignored. Use ${NOTE_SEVERITY_KEY}.`, path: [unknownKey] };
}

/**
The level the last override covering a path sets for a target, or `null` when none does. A line naming the target wins
over a `*` entry of the same line; a later line wins over an earlier one, as ESLint's `overrides` do.
*/
export function findSeverityOverride(path: string, target: SeverityOverrideTarget, overrides: readonly SeverityOverride[]): null | ProblemSeverity {
  for (const override of [...overrides].reverse()) {
    const level = getOverrideLevel(override, target);
    if (level && isOverridden(path, override)) {
      return level;
    }
  }
  return null;
}

/**
The level a check reports at: the user's choice, else its default.
*/
export function getCheckSeverity(check: ProblemCheck, settings: ProblemSeveritySettings): ProblemSeverity {
  return readSeverity(settings.checkSeverities[check]) ?? DEFAULT_CHECK_SEVERITIES[check];
}

/**
The parsed override lines of the settings; a line that does not parse is skipped.
*/
export function getParsedSeverityOverrides(settings: ProblemSeveritySettings): readonly SeverityOverride[] {
  const lines = settings.severityOverrides;
  if (!lines || lines.length === 0) {
    return [];
  }
  let parsed = parsedOverridesCache.get(lines);
  if (!parsed) {
    parsed = parseSeverityOverrides(lines);
    parsedOverridesCache.set(lines, parsed);
  }
  return parsed;
}

/**
The check that reported a problem, or `null` for a web address, whose level comes from its status.
*/
export function getProblemCheck(problem: LinkProblem): null | ProblemCheck {
  return problem.externalUrl ? null : getNonUrlCheck(problem);
}

/**
The level a problem is reported at: {@link ProblemSeverity.Off} in the problems report note, else the level its own note sets through {@link NOTE_SETTINGS_PROPERTY}, else the last
override line covering its path, else the check's level.
*/
export function getProblemSeverity(problem: LinkProblem, settings: ProblemSeveritySettings, readNoteLevels?: NoteSeverityReader): ProblemSeverity {
  if (settings.reportPath !== undefined && problem.row.sourcePath === settings.reportPath) {
    return ProblemSeverity.Off;
  }
  const overrides = getParsedSeverityOverrides(settings);
  const noteLevels = readNoteLevels?.(problem.row.sourcePath) ?? null;
  if (overrides.length > 0 || noteLevels) {
    const target: SeverityOverrideTarget = problem.externalUrl ? EXTERNAL_URL_OVERRIDE_TARGET : getNonUrlCheck(problem);
    const override = (noteLevels && getLevel(noteLevels, target)) ?? findSeverityOverride(problem.row.sourcePath, target, overrides);
    if (override) {
      return override;
    }
  }
  return problem.externalUrl ? readSeverity(settings.externalUrlSeverities[problem.externalUrl.status]) ?? ProblemSeverity.Off : getCheckSeverity(getNonUrlCheck(problem), settings);
}

/**
Why the override lines cannot be saved, or an empty string when every line parses.
*/
export function getSeverityOverridesValidationMessage(lines: readonly string[]): string {
  for (const line of lines) {
    const parsed = parseSeverityOverride(line);
    if (typeof parsed === 'string') {
      return parsed;
    }
  }
  return '';
}

/**
Whether a check reports at all, so a check set to `off` can skip its work. A check that is off by its level still runs
while an override turns it on for some paths.
*/
export function isCheckEnabled(check: ProblemCheck, settings: ProblemSeveritySettings): boolean {
  if (getCheckSeverity(check, settings) !== ProblemSeverity.Off) {
    return true;
  }
  return getParsedSeverityOverrides(settings).some((override) => {
    const level = getOverrideLevel(override, check);
    return level !== null && level !== ProblemSeverity.Off;
  });
}

/**
Whether {@link parseNoteSeverities} answered why the value does not parse rather than with levels.
*/
export function isNoteSeverityError(parsed: NoteSeverityError | SeverityLevels): parsed is NoteSeverityError {
  return !(parsed instanceof Map);
}

/**
Whether a saved value is one of the levels.
*/
export function isProblemSeverity(value: unknown): value is ProblemSeverity {
  return PROBLEM_SEVERITIES.includes(value as ProblemSeverity);
}

/**
Parses the {@link NOTE_SEVERITY_KEY} member of a note's {@link NOTE_SETTINGS_PROPERTY} property, which maps a check id,
`external-url` or `"*"` to a level in any letter case.

```yaml
vaultCaretaker:
  checkSeverities:
    broken-link: off
    "*": info
```

`false` reads as off, for a YAML 1.1 parser that reads a bare `off` as a boolean. An empty value sets nothing. Returns
the levels, or why the value does not parse.
*/
export function parseNoteSeverities(severities: unknown): NoteSeverityError | SeverityLevels {
  const levels = new Map<SeverityOverrideTarget, ProblemSeverity>();
  if (severities === null || severities === undefined) {
    return levels;
  }
  const severitiesName = `${NOTE_SETTINGS_PROPERTY}.${NOTE_SEVERITY_KEY}`;
  if (!isPlainMapping(severities)) {
    return {
      isKey: false,
      message: `Set ${severitiesName} to a mapping from a check id to a level, such as broken-link: off.`,
      path: [NOTE_SEVERITY_KEY]
    };
  }
  for (const [target, rawLevel] of Object.entries(severities)) {
    if (!isSeverityOverrideTarget(target)) {
      return {
        isKey: true,
        message: `"${target}" in ${severitiesName} is not a check id. Use a check id from the severity settings, external-url or "*".`,
        path: [NOTE_SEVERITY_KEY, target]
      };
    }
    const level = rawLevel === false ? ProblemSeverity.Off : findLevel(rawLevel);
    if (!level) {
      return {
        isKey: false,
        message: `"${String(rawLevel)}" for ${target} in ${severitiesName} is not a level. Use error, warning, info, suggestion or off.`,
        path: [NOTE_SEVERITY_KEY, target]
      };
    }
    levels.set(target, level);
  }
  return levels;
}

/**
Parses one override line, `<path or glob>: <check>=<level>, ...`, such as `Templates/**: broken-link=off` or
`Archive: *=info, html=off`. The path is everything before the last colon, a plain path, folder, glob or `/regular expression/` matched like
Ignore paths in Problems. Each
entry names a check id, `external-url` for every web address, or `*` for every check, and a level in any letter case.
Returns `null` for a blank line and the reason for a line that does not parse.
*/
export function parseSeverityOverride(line: string): null | SeverityOverride | string {
  if (line.trim() === '') {
    return null;
  }
  const colonIndex = line.lastIndexOf(':');
  const pattern = colonIndex === -1 ? '' : line.slice(0, colonIndex).trim();
  if (!pattern) {
    return `Start "${line}" with a path, folder or glob and a colon, such as Templates/**: broken-link=off.`;
  }
  const patternError = pathsValidator([pattern]);
  if (patternError) {
    return patternError;
  }
  const levels = new Map<SeverityOverrideTarget, ProblemSeverity>();
  return parseOverrideEntries(line.slice(colonIndex + 1), line, levels) ?? { levels, pattern };
}

/**
Parses every override line, skipping blank lines and lines that do not parse.
*/
export function parseSeverityOverrides(lines: readonly string[]): readonly SeverityOverride[] {
  const overrides: SeverityOverride[] = [];
  for (const line of lines) {
    const parsed = parseSeverityOverride(line);
    if (parsed && typeof parsed !== 'string') {
      overrides.push(parsed);
    }
  }
  return overrides;
}

/**
The levels the {@link NOTE_SETTINGS_PROPERTY} property of a note's frontmatter sets, or `null` when it sets none or does
not parse. Parsed once per frontmatter object, which the metadata cache replaces whenever the note changes.
*/
export function readNoteSeverityLevels(frontmatter: unknown): null | SeverityLevels {
  if (typeof frontmatter !== 'object' || frontmatter === null) {
    return null;
  }
  let levels = noteLevelsCache.get(frontmatter);
  if (levels === undefined) {
    const { checkSeverities } = extractNoteSettings<NoteSettings>({ frontmatter, pluginName: PLUGIN_NAME, typeGuards: { checkSeverities: isPlainMapping } });
    const parsed = parseNoteSeverities(checkSeverities);
    levels = isNoteSeverityError(parsed) || parsed.size === 0 ? null : parsed;
    noteLevelsCache.set(frontmatter, levels);
  }
  return levels;
}

function explainNoLevels(error: NoteSeverityError): NoteSeverityError {
  return { ...error, message: `${NOTE_SETTINGS_PROPERTY} sets no level, so the settings apply to this note: ${error.message}` };
}

function findLevel(value: unknown): null | ProblemSeverity {
  return typeof value === 'string' ? PROBLEM_SEVERITIES.find((severity) => severity.toLowerCase() === value.trim().toLowerCase()) ?? null : null;
}

function getLevel(levels: SeverityLevels, target: SeverityOverrideTarget): null | ProblemSeverity {
  return levels.get(target) ?? levels.get(ALL_CHECKS_OVERRIDE_TARGET) ?? null;
}

function getNonUrlCheck(problem: LinkProblem): ProblemCheck {
  if (problem.syntax) {
    return problem.syntax.code;
  }
  if (problem.schemaViolation) {
    return 'frontmatter-schema';
  }
  if (problem.html) {
    return problem.html.kind === 'missing' ? 'missing-html-resource' : 'html';
  }
  if (problem.misplacedAttachment) {
    return 'misplaced-attachment';
  }
  if (problem.missingCommunityPluginId !== undefined) {
    return 'missing-community-plugin';
  }
  if (problem.pathViolation) {
    return getPathCheck(problem.pathViolation.type);
  }
  if (problem.nameSpelling) {
    return NAME_SPELLING_CHECKS[problem.nameSpelling.kind];
  }
  return problem.row.targetPath === null ? 'broken-link' : 'broken-fragment';
}

function getOverrideLevel(override: SeverityOverride, target: SeverityOverrideTarget): null | ProblemSeverity {
  return getLevel(override.levels, target);
}

function getPathCheck(type: PathCompatibilityViolationType): ProblemCheck {
  switch (type) {
    case PathCompatibilityViolationType.NameCollision: {
      return 'name-collision';
    }
    case PathCompatibilityViolationType.UnicodeNotNormalized: {
      return 'unicode-not-normalized';
    }
    default: {
      return 'incompatible-path';
    }
  }
}

/**
Whether an override covers a path. Its matcher is kept, since the levels of a whole vault's problems are read in one go.
*/
function isOverridden(path: string, override: SeverityOverride): boolean {
  let isMatch = overrideMatchersCache.get(override);
  if (!isMatch) {
    isMatch = getPathMatcher([override.pattern]);
    overrideMatchersCache.set(override, isMatch);
  }
  return isMatch(path);
}

function isPlainMapping(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSeverityOverrideTarget(value: string): value is SeverityOverrideTarget {
  return value === ALL_CHECKS_OVERRIDE_TARGET || value === EXTERNAL_URL_OVERRIDE_TARGET || PROBLEM_CHECKS.some((check) => check === value);
}

function parseOverrideEntries(text: string, context: string, levels: Map<SeverityOverrideTarget, ProblemSeverity>): null | string {
  for (const entry of text.split(',')) {
    const [rawTarget = '', rawLevel, ...rest] = entry.split('=').map((part) => part.trim());
    if (rawLevel === undefined || rest.length > 0) {
      return `Write each entry of "${context}" as <check>=<level>, such as broken-link=off.`;
    }
    const error = setOverrideLevel(levels, rawTarget, rawLevel, context);
    if (error) {
      return error;
    }
  }
  return null;
}

function readSeverity(value: unknown): null | ProblemSeverity {
  return isProblemSeverity(value) ? value : null;
}

function setOverrideLevel(levels: Map<SeverityOverrideTarget, ProblemSeverity>, rawTarget: string, rawLevel: string, context: string): null | string {
  if (!isSeverityOverrideTarget(rawTarget)) {
    return `"${rawTarget}" in "${context}" is not a check id. Use a check id from the severity settings, external-url or *.`;
  }
  const level = findLevel(rawLevel);
  if (!level) {
    return `"${rawLevel.trim()}" in "${context}" is not a level. Use error, warning, info, suggestion or off.`;
  }
  levels.set(rawTarget, level);
  return null;
}
