import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  CachedMetadata,
  PluginManifest,
  Reference
} from 'obsidian';

import { noop } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type { SeverityLevels } from './problem-severity.ts';

import { LinkEngine } from './link-engine.ts';
import { NoteSeverityComponent } from './note-severity-component.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  findNoteSettingsError,
  getProblemSeverity,
  isNoteSeverityError,
  NOTE_SETTINGS_PROPERTY,
  parseNoteSeverities,
  PLUGIN_NAME,
  ProblemSeverity,
  readNoteSeverityLevels
} from './problem-severity.ts';
import { findSyntaxIssues } from './syntax-checks.ts';

const POSITION = { end: { col: 1, line: 0, offset: 1 }, start: { col: 0, line: 0, offset: 0 } };

interface ProblemParams {
  readonly extra?: Partial<LinkProblem>;
  readonly sourcePath?: string;
}

function frontmatterText(body: string): string {
  return `---\n${NOTE_SETTINGS_PROPERTY}:\n${body}---\n`;
}

function levels(value: unknown): Record<string, string> | string {
  const parsed = parseNoteSeverities(value);
  return isNoteSeverityError(parsed) ? parsed.message : Object.fromEntries(parsed);
}

function onlyHtml(): SeverityLevels {
  return new Map([['html', ProblemSeverity.Off]]);
}

function problem({ extra = {}, sourcePath = 'Note.md' }: ProblemParams = {}): LinkProblem {
  return { cause: null, message: 'Problem', row: { id: '1', key: null, kind: 'link', link: 'Missing', position: POSITION, sourcePath, target: null, targetPath: null }, status: 'standing', ...extra };
}

function severities(checkSeverities: unknown): Record<string, unknown> {
  return { checkSeverities };
}

describe('Note severity property', () => {
  it('is named after the plugin', () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '../manifest.json'), 'utf-8')) as PluginManifest;
    expect(PLUGIN_NAME).toBe(manifest.name);
    expect(NOTE_SETTINGS_PROPERTY).toBe('vaultCaretaker');
  });

  it('reads a mapping from a check id to a level in any letter case, and false as off', () => {
    expect(levels({ '*': 'suggestion', 'broken-link': 'OFF', 'external-url': 'Warning', 'html': false })).toEqual({
      '*': ProblemSeverity.Suggestion,
      'broken-link': ProblemSeverity.Off,
      'external-url': ProblemSeverity.Warning,
      'html': ProblemSeverity.Off
    });
  });

  it('sets nothing for an empty value', () => {
    expect(levels(null)).toEqual({});
    expect(levels(undefined)).toEqual({});
    expect(levels({})).toEqual({});
    for (const value of [null, undefined, {}, severities(null), severities({}), severities({ html: 'off' })]) {
      expect(findNoteSettingsError(value)).toBeNull();
    }
  });

  it('explains every value it cannot read, naming the key or level at fault', () => {
    const outer = `${NOTE_SETTINGS_PROPERTY} sets no level, so the settings apply to this note: Set ${NOTE_SETTINGS_PROPERTY} to a mapping with checkSeverities under it, such as checkSeverities: { broken-link: off }.`;
    expect(findNoteSettingsError('off')?.message).toBe(outer);
    expect(findNoteSettingsError(['broken-link=off'])?.message).toBe(outer);
    expect(findNoteSettingsError({ unclosedCodeSpan: 'off' })?.message).toBe(`"unclosedCodeSpan" in ${NOTE_SETTINGS_PROPERTY} is not a note setting, so it is ignored. Use checkSeverities.`);
    expect(levels('off')).toBe(`Set ${NOTE_SETTINGS_PROPERTY}.checkSeverities to a mapping from a check id to a level, such as broken-link: off.`);
    expect(levels(['html'])).toContain('to a mapping from a check id to a level');
    expect(levels({ broken: 'off' })).toBe(
      `"broken" in ${NOTE_SETTINGS_PROPERTY}.checkSeverities is not a check id. Use a check id from the severity settings, external-url or "*".`
    );
    expect(levels({ html: 'loud' })).toBe(
      `"loud" for html in ${NOTE_SETTINGS_PROPERTY}.checkSeverities is not a level. Use error, warning, info, suggestion or off.`
    );
    expect(levels({ html: true })).toContain('"true" for html');
    expect(levels({ html: 1 })).toContain('"1" for html');
    expect(findNoteSettingsError({ checkSeverities: { html: 'loud' }, other: 1 })?.message).toContain('sets no level, so the settings apply to this note: "loud" for html');
  });

  it('reads the levels from frontmatter once per frontmatter object, and none from a value it cannot read', () => {
    const frontmatter = { [NOTE_SETTINGS_PROPERTY]: severities({ 'broken-link': 'off' }) };
    const first = readNoteSeverityLevels(frontmatter);
    expect(first && Object.fromEntries(first)).toEqual({ 'broken-link': ProblemSeverity.Off });
    expect(readNoteSeverityLevels(frontmatter)).toBe(first);
    expect(readNoteSeverityLevels({ [NOTE_SETTINGS_PROPERTY]: 'loud' })).toBeNull();
    expect(readNoteSeverityLevels({ [NOTE_SETTINGS_PROPERTY]: severities({}) })).toBeNull();
    const withUnknownMember = readNoteSeverityLevels({ [NOTE_SETTINGS_PROPERTY]: { ...severities({ html: 'off' }), other: 1 } });
    expect(withUnknownMember && Object.fromEntries(withUnknownMember)).toEqual({ html: ProblemSeverity.Off });
    expect(readNoteSeverityLevels({ 'vault-caretaker-severity': 'off' })).toBeNull();
    expect(readNoteSeverityLevels({ title: 'Note' })).toBeNull();
    expect(readNoteSeverityLevels(undefined)).toBeNull();
  });

  it('wins over the settings lines and the check level, and a named check wins over * in the note', () => {
    const settings = { ...DEFAULT_SEVERITY_SETTINGS, severityOverrides: ['Note.md: broken-link=warning'] };
    const noteLevels = new Map<string, null | SeverityLevels>([
      ['Note.md', new Map([['*', ProblemSeverity.Info], ['broken-link', ProblemSeverity.Off]])],
      ['Other.md', new Map([['*', ProblemSeverity.Suggestion]])]
    ]);
    function read(sourcePath: string): null | SeverityLevels {
      return noteLevels.get(sourcePath) ?? null;
    }
    expect(getProblemSeverity(problem(), settings)).toBe(ProblemSeverity.Warning);
    expect(getProblemSeverity(problem(), settings, read)).toBe(ProblemSeverity.Off);
    expect(getProblemSeverity(problem({ extra: { html: castTo({}) } }), settings, read)).toBe(ProblemSeverity.Info);
    expect(getProblemSeverity(problem({ sourcePath: 'Other.md' }), DEFAULT_SEVERITY_SETTINGS, read)).toBe(ProblemSeverity.Suggestion);
    expect(getProblemSeverity(problem({ sourcePath: 'Third.md' }), settings, read)).toBe(ProblemSeverity.Error);
    expect(getProblemSeverity(problem(), settings, onlyHtml)).toBe(ProblemSeverity.Warning);
  });
});

describe('Invalid severity property syntax check', () => {
  function issueText(text: string): string[] {
    return findSyntaxIssues(text)
      .filter((issue) => issue.code === 'invalid-severity-property')
      .map((issue) => text.slice(issue.position.start.offset, issue.position.end.offset));
  }

  it('reports a wrong level at the level, a wrong key at the key, and a wrong shape at the value', () => {
    const text = frontmatterText('  checkSeverities:\n    html: loud\n');
    const [issue, ...rest] = findSyntaxIssues(text);
    expect(rest).toEqual([]);
    expect(issue?.code).toBe('invalid-severity-property');
    expect(issue?.message).toContain('"loud" for html');
    expect(issueText(text)).toEqual(['loud']);
    expect(issueText(frontmatterText('  checkSeverities:\n    broken: off\n'))).toEqual(['broken']);
    expect(issueText(frontmatterText('  severities:\n    html: off\n'))).toEqual(['severities']);
    expect(issueText(frontmatterText('  checkSeverities: off\n'))).toEqual(['off']);
    expect(issueText(frontmatterText('  checkSeverities:\n    html:\n'))).toEqual(['html']);
    expect(issueText(`---\n${NOTE_SETTINGS_PROPERTY}: off\n---\n`)).toEqual(['off']);
  });

  it('reports nothing for a valid, empty or missing value', () => {
    expect(findSyntaxIssues(frontmatterText('  checkSeverities:\n    broken-link: off\n    "*": info\n'))).toEqual([]);
    expect(findSyntaxIssues(frontmatterText('  checkSeverities:\n'))).toEqual([]);
    expect(findSyntaxIssues(frontmatterText(''))).toEqual([]);
    expect(findSyntaxIssues('---\ntitle: Note\n---\n')).toEqual([]);
    expect(findSyntaxIssues('---\n- a list\n---\n')).toEqual([]);
  });

  it('reports at the nearest node it can reach through an alias', () => {
    expect(issueText(`---\nbase: &b\n  html: loud\n${NOTE_SETTINGS_PROPERTY}:\n  checkSeverities: *b\n---\n`)).toEqual(['*b']);
  });

  it('reports a list it cannot read at the whole list', () => {
    expect(issueText(`---\n${NOTE_SETTINGS_PROPERTY}: [[1]]\n---\n`)).toEqual(['[[1]]']);
  });
});

describe('NoteSeverityComponent', () => {
  it('re-publishes only the note whose property changed, and follows renames and deletions', async () => {
    const mock = App.createConfigured__();
    const app = mock.asOriginalType__();
    const note = await app.vault.create('Note.md', '');
    await app.vault.create('Other.md', '');
    vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({} satisfies CachedMetadata);
    app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
    const engine = new LinkEngine({ app, notify: noop });
    engine.initialize();
    engine.setSyntaxIssues('Note.md', [{ code: 'unclosed-comment', fix: null, message: 'Unclosed', position: POSITION }]);
    engine.setSyntaxIssues('Other.md', [{ code: 'unclosed-comment', fix: null, message: 'Unclosed', position: POSITION }]);
    const component = new NoteSeverityComponent({ app, engine });
    component.load();
    const changed = vi.fn();
    engine.onChanged(changed);
    function change(frontmatter?: Record<string, unknown>): void {
      app.metadataCache.trigger('changed', ensureNonNullable(app.vault.getFileByPath(note.path)), '', { ...(frontmatter && { frontmatter }) } satisfies CachedMetadata);
    }

    change({ title: 'Note' });
    expect(changed).not.toHaveBeenCalled();
    change({ [NOTE_SETTINGS_PROPERTY]: severities({ '*': 'off' }) });
    expect(changed).toHaveBeenCalledExactlyOnceWith({ newProblems: [], sourcePaths: ['Note.md'] });
    change({ [NOTE_SETTINGS_PROPERTY]: severities({ '*': 'off' }) });
    expect(changed).toHaveBeenCalledOnce();
    change();
    expect(changed).toHaveBeenCalledTimes(2);

    change({ [NOTE_SETTINGS_PROPERTY]: severities({ '*': 'off' }) });
    await app.vault.rename(note, 'Renamed.md');
    changed.mockClear();
    change({ [NOTE_SETTINGS_PROPERTY]: severities({ '*': 'off' }) });
    expect(changed).not.toHaveBeenCalled();
    await app.vault.delete(note);
    await app.vault.create('Renamed.md', '');
    const recreated = ensureNonNullable(app.vault.getFileByPath('Renamed.md'));
    app.metadataCache.trigger('changed', recreated, '', { frontmatter: { [NOTE_SETTINGS_PROPERTY]: severities({ '*': 'off' }) } } satisfies CachedMetadata);
    expect(changed).not.toHaveBeenCalled();
    component.unload();
  });
});
