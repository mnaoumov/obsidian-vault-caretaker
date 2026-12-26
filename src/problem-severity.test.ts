import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  CachedMetadata,
  PluginManifest,
  Reference
} from 'obsidian';

import { PathCompatibilityViolationType } from '@mnaoumov/obsidian-lib/path-compatibility';
import { noop } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { LinkProblem } from './link-model.ts';
import type {
  ProblemSeveritySettings,
  SeverityLevels
} from './problem-severity.ts';

import { getUnderlineClass } from './editor-problems.ts';
import { HtmlCheckComponent } from './html-check-component.ts';
import { LinkEngine } from './link-engine.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import { setCheckSeverity } from './plugin-settings-tab.ts';
import { Plugin } from './plugin.ts';
import { groupListedProblems } from './problem-filter.ts';
import {
  DEFAULT_CHECK_SEVERITIES,
  DEFAULT_SEVERITY_SETTINGS,
  findSeverityOverride,
  getCheckSeverity,
  getParsedSeverityOverrides,
  getProblemCheck,
  getProblemSeverity,
  getSeverityOverridesValidationMessage,
  isCheckEnabled,
  isProblemSeverity,
  parseSeverityOverride,
  parseSeverityOverrides,
  PROBLEM_CHECK_LABELS,
  PROBLEM_CHECKS,
  PROBLEM_SEVERITIES,
  PROBLEM_SEVERITY_LABELS,
  ProblemSeverity,
  REPORTED_SEVERITIES
} from './problem-severity.ts';
import { ProblemsView } from './problems-view.ts';

const POSITION = { end: { col: 1, line: 0, offset: 1 }, start: { col: 0, line: 0, offset: 0 } };

interface EngineFixture {
  readonly app: ReturnType<typeof App.createConfigured__>;
  readonly engine: LinkEngine;
}

async function engineFixture(getSeverity?: (problem: LinkProblem) => ProblemSeverity): Promise<EngineFixture> {
  const app = App.createConfigured__();
  await app.asOriginalType__().vault.create('Note.md', '');
  vi.spyOn(app.asOriginalType__().metadataCache, 'getFileCache').mockReturnValue({} satisfies CachedMetadata);
  app.asOriginalType__().metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  const engine = new LinkEngine({ app: app.asOriginalType__(), ...(getSeverity && { getSeverity }), notify: noop });
  engine.initialize();
  return { app, engine };
}

function problem(extra: Partial<LinkProblem> = {}, targetPath: null | string = null): LinkProblem {
  return { cause: null, message: 'Problem', row: { id: '1', key: null, kind: 'link', link: 'Missing', position: POSITION, sourcePath: 'Note.md', target: null, targetPath }, status: 'standing', ...extra };
}

function settings(levels: ProblemSeveritySettings['checkSeverities']): ProblemSeveritySettings {
  return { checkSeverities: levels, externalUrlSeverities: DEFAULT_SEVERITY_SETTINGS.externalUrlSeverities };
}

describe('Problem severity', () => {
  it('lists five levels, highest first, and names every check', () => {
    expect(PROBLEM_SEVERITIES).toEqual([ProblemSeverity.Error, ProblemSeverity.Warning, ProblemSeverity.Info, ProblemSeverity.Suggestion, ProblemSeverity.Off]);
    expect(REPORTED_SEVERITIES).not.toContain(ProblemSeverity.Off);
    expect(PROBLEM_SEVERITIES.map((severity) => PROBLEM_SEVERITY_LABELS[severity])).toEqual(['Error', 'Warning', 'Info', 'Suggestion', 'Off']);
    expect(PROBLEM_CHECKS.every((check) => PROBLEM_CHECK_LABELS[check].length > 0)).toBe(true);
    expect(isProblemSeverity('Warning')).toBe(true);
    expect(isProblemSeverity('Loud')).toBe(false);
  });

  it('names the check behind every kind of problem', () => {
    const syntax = { code: 'unclosed-comment' as const, fix: null, message: 'm', position: POSITION };
    expect(getProblemCheck(problem())).toBe('broken-link');
    expect(getProblemCheck(problem({}, 'Target.md'))).toBe('broken-fragment');
    expect(getProblemCheck(problem({ syntax }))).toBe('unclosed-comment');
    expect(getProblemCheck(problem({ html: castTo({}) }))).toBe('html');
    expect(getProblemCheck(problem({ misplacedAttachment: { attachmentPath: 'a.png', properAttachmentFolderPath: '/' } }))).toBe('misplaced-attachment');
    expect(getProblemCheck(problem({ missingCommunityPluginId: 'gone' }))).toBe('missing-community-plugin');
    expect(getProblemCheck(problem({ externalUrl: { detail: 'd', movedTo: null, status: 'gone', url: 'https://example.com' } }))).toBeNull();
    for (
      const [type, check] of [
        [PathCompatibilityViolationType.NameCollision, 'name-collision'],
        [PathCompatibilityViolationType.UnicodeNotNormalized, 'unicode-not-normalized'],
        [PathCompatibilityViolationType.ForbiddenCharacter, 'incompatible-path']
      ] as const
    ) {
      expect(getProblemCheck(problem({ pathViolation: castTo({ type }) }))).toBe(check);
    }
  });

  it('reads the chosen level, falls back to the default for a missing or unknown one, and takes a web address level from its status', () => {
    expect(getCheckSeverity('broken-link', settings({}))).toBe(ProblemSeverity.Error);
    expect(getCheckSeverity('broken-link', settings({ 'broken-link': ProblemSeverity.Suggestion }))).toBe(ProblemSeverity.Suggestion);
    expect(getCheckSeverity('broken-link', settings(castTo({ 'broken-link': 'Loud' })))).toBe(ProblemSeverity.Error);
    expect(isCheckEnabled('html', settings({ html: ProblemSeverity.Off }))).toBe(false);
    expect(isCheckEnabled('html', settings({}))).toBe(true);
    const gone = problem({ externalUrl: { detail: 'd', movedTo: null, status: 'gone', url: 'https://example.com' } });
    expect(getProblemSeverity(gone, DEFAULT_SEVERITY_SETTINGS)).toBe(ProblemSeverity.Error);
    expect(getProblemSeverity(gone, { checkSeverities: {}, externalUrlSeverities: castTo({ gone: 'Loud' }) })).toBe(ProblemSeverity.Off);
    expect(getProblemSeverity(problem({ html: castTo({}) }), DEFAULT_SEVERITY_SETTINGS)).toBe(DEFAULT_CHECK_SEVERITIES.html);
  });

  it('turns off every problem of the problems report note, whatever the overrides and its own properties say', () => {
    const reportSettings = { ...settings({}), reportPath: 'Meta/Report.md', severityOverrides: ['Meta: *=error'] };
    const report = problem({ row: { ...problem().row, sourcePath: 'Meta/Report.md' } });
    function read(): SeverityLevels {
      return new Map([['*', ProblemSeverity.Error]]);
    }
    expect(getProblemSeverity(report, reportSettings, read)).toBe(ProblemSeverity.Off);
    expect(getProblemSeverity(problem(), reportSettings, read)).toBe(ProblemSeverity.Error);
    expect(getProblemSeverity(report, settings({}))).toBe(DEFAULT_CHECK_SEVERITIES['broken-link']);
  });

  it('parses override lines and explains each line it cannot parse', () => {
    const parsed = parseSeverityOverride('Daily: notes/**: broken-link=OFF, *=info');
    expect(parsed).toEqual({ levels: new Map([['*', ProblemSeverity.Info], ['broken-link', ProblemSeverity.Off]]), pattern: 'Daily: notes/**' });
    expect(parseSeverityOverride('  ')).toBeNull();
    expect(parseSeverityOverride('broken-link=off')).toContain('Start');
    expect(parseSeverityOverride(': broken-link=off')).toContain('Start');
    expect(parseSeverityOverride('A: broken-link')).toContain('<check>=<level>');
    expect(parseSeverityOverride('A: broken-link=off=on')).toContain('<check>=<level>');
    expect(parseSeverityOverride('A: loud-link=off')).toContain('not a check id');
    expect(parseSeverityOverride('A: external-url=loud')).toContain('not a level');
    expect(getSeverityOverridesValidationMessage(['A: html=off', '', 'B: html'])).toContain('"B: html"');
    expect(getSeverityOverridesValidationMessage(['A: html=off', ''])).toBe('');
    expect(parseSeverityOverrides(['A: html=off', 'bad', ''])).toHaveLength(1);
  });

  it('applies the last override covering the path, a named check before *, web addresses by external-url', () => {
    const overrides = {
      ...settings({}),
      severityOverrides: ['Archive/**: *=info', 'Archive/Keep/**: broken-link=error', 'Templates: broken-link=off, external-url=suggestion', 'bad line']
    };
    const archived = problem({ row: { ...problem().row, sourcePath: 'Archive/Old.md' } });
    const kept = problem({ row: { ...problem().row, sourcePath: 'Archive/Keep/Note.md' } });
    const keptHtml = problem({ html: castTo({}), row: { ...problem().row, sourcePath: 'Archive/Keep/Note.md' } });
    const template = problem({ row: { ...problem().row, sourcePath: 'Templates/Day.md' } });
    const templateUrl = problem({ externalUrl: { detail: 'd', movedTo: null, status: 'gone', url: 'https://example.com' }, row: { ...problem().row, sourcePath: 'Templates/Day.md' } });
    const templateHtml = problem({ html: castTo({}), row: { ...problem().row, sourcePath: 'Templates/Day.md' } });
    expect(getProblemSeverity(archived, overrides)).toBe(ProblemSeverity.Info);
    expect(getProblemSeverity(kept, overrides)).toBe(ProblemSeverity.Error);
    expect(getProblemSeverity(keptHtml, overrides)).toBe(ProblemSeverity.Info);
    expect(getProblemSeverity(template, overrides)).toBe(ProblemSeverity.Off);
    expect(getProblemSeverity(templateUrl, overrides)).toBe(ProblemSeverity.Suggestion);
    expect(getProblemSeverity(templateHtml, overrides)).toBe(DEFAULT_CHECK_SEVERITIES.html);
    expect(getProblemSeverity(problem(), overrides)).toBe(ProblemSeverity.Error);
    expect(getParsedSeverityOverrides(overrides)).toBe(getParsedSeverityOverrides(overrides));
    expect(findSeverityOverride('Note.md', 'html', [])).toBeNull();
  });

  it('keeps a check that is off running while an override turns it on for some paths', () => {
    const off = settings({ html: ProblemSeverity.Off });
    expect(isCheckEnabled('html', { ...off, severityOverrides: ['A: html=warning'] })).toBe(true);
    expect(isCheckEnabled('html', { ...off, severityOverrides: ['A: *=info'] })).toBe(true);
    expect(isCheckEnabled('html', { ...off, severityOverrides: ['A: html=off', 'B: broken-link=error'] })).toBe(false);
    expect(isCheckEnabled('html', { ...off, severityOverrides: [] })).toBe(false);
  });

  it('saves only the levels that differ from their default', () => {
    expect(setCheckSeverity({}, 'html', ProblemSeverity.Info)).toEqual({ html: ProblemSeverity.Info });
    expect(setCheckSeverity({ html: ProblemSeverity.Info }, 'html', ProblemSeverity.Warning)).toEqual({});
  });

  it('styles the underline by level', () => {
    expect(getUnderlineClass(ProblemSeverity.Suggestion)).toBe('vault-caretaker-underline is-suggestion');
  });

  it('shows only the chosen level', () => {
    const error = problem();
    const warning = problem({ misplacedAttachment: { attachmentPath: 'a.png', properAttachmentFolderPath: '/' } });
    const problems = [error, warning].map((candidate) => ({ level: getProblemSeverity(candidate, DEFAULT_SEVERITY_SETTINGS), missingPath: null, problem: candidate }));
    const paths = [{ isIgnored: false, path: 'Note.md', problems }];
    expect(groupListedProblems(paths, { folder: '', kind: '', severity: ProblemSeverity.Warning }, 'file').get('Note.md')).toEqual([problems[1]]);
    expect(groupListedProblems(paths, { folder: '', kind: '', severity: '' }, 'file').get('Note.md')).toEqual(problems);
  });
});

describe('LinkEngine severity', () => {
  it('keeps an Off problem out of every list and notice, and publishes every listed path again when the levels change', async () => {
    let level = ProblemSeverity.Off;
    const { engine } = await engineFixture(() => level);
    const changed = vi.fn();
    engine.onChanged(changed);
    engine.refreshSeverities();
    expect(changed).not.toHaveBeenCalled();
    engine.setSyntaxIssues('Note.md', [{ code: 'unclosed-comment', fix: null, message: 'Unclosed', position: POSITION }]);
    expect(engine.getAllProblems()).toEqual([]);
    expect(engine.getProblems('Note.md')).toEqual([]);
    changed.mockClear();
    level = ProblemSeverity.Info;
    engine.refreshSeverities();
    expect(changed).toHaveBeenCalledWith({ newProblems: [], sourcePaths: ['Note.md'] });
    const [listed] = engine.getProblems('Note.md');
    expect(engine.getSeverity(ensureNonNullable(listed))).toBe(ProblemSeverity.Info);
  });

  it('uses each check default when no levels are given', async () => {
    const { engine } = await engineFixture();
    engine.setSyntaxIssues('Note.md', [{ code: 'duplicate-reference-definition', fix: null, message: 'Twice', position: POSITION }]);
    expect(engine.getAllProblems().map((listed) => engine.getSeverity(listed))).toEqual([ProblemSeverity.Warning]);
  });
});

describe('HTML check turned off', () => {
  it('asks nothing, lists nothing and has no status to show', async () => {
    const { app, engine } = await engineFixture();
    const component = new HtmlCheckComponent({ app: app.asOriginalType__(), engine, isEnabled: (): boolean => false, onStatusChanged: noop });
    component.load();
    expect(component.statusMessage).toBeNull();
    await component.check('Note.md');
    app.asOriginalType__().metadataCache.trigger('changed', ensureNonNullable(app.asOriginalType__().vault.getFileByPath('Note.md')), '', {});
    expect(engine.getAllProblems()).toEqual([]);
    component.unload();
  });
});

describe('Severity in the plugin', () => {
  it('reads the saved levels, follows a change, and filters the Problems view by level', async () => {
    const app = App.createConfigured__().asOriginalType__();
    const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.15.1', name: 'Vault Caretaker', version: '0.0.0' };
    const plugin = new Plugin(app, manifest);
    vi.spyOn(plugin, 'loadData').mockResolvedValue({ checkSeverities: { 'broken-link': ProblemSeverity.Suggestion } });
    vi.spyOn(plugin, 'saveData').mockResolvedValue();
    await plugin.onload();
    const broken = problem();
    expect(plugin.getProblemSeverity(broken)).toBe(ProblemSeverity.Suggestion);
    const engine = ensureNonNullable(plugin.linkEngine);
    const refreshSeverities = vi.spyOn(engine, 'refreshSeverities');
    const settingsComponent = ensureNonNullable(plugin.settingsComponent);
    await settingsComponent.editAndSave((edited) => {
      edited.checkSeverities = { 'html': ProblemSeverity.Off, 'missing-html-resource': ProblemSeverity.Off };
    });
    expect(refreshSeverities).toHaveBeenCalledOnce();
    expect(plugin.htmlCheckComponent?.statusMessage).toBeNull();
    expect(plugin.getProblemSeverity(broken)).toBe(ProblemSeverity.Error);
    expect(plugin.getExternalAttachmentLinkMode()).toBe(ExternalAttachmentLinkMode.Report);
    await settingsComponent.editAndSave((edited) => {
      edited.checkSeverities = { 'misplaced-attachment': ProblemSeverity.Off };
    });
    expect(plugin.getExternalAttachmentLinkMode()).toBe(ExternalAttachmentLinkMode.Ignore);
    await settingsComponent.editAndSave((edited) => {
      edited.checkSeverities = {};
    });

    const problems = [broken, problem({ misplacedAttachment: { attachmentPath: 'a.png', properAttachmentFolderPath: '/' } })];
    vi.spyOn(plugin, 'getProblemPaths').mockImplementation(() => problems.map((candidate) => candidate.row.sourcePath));
    vi.spyOn(plugin, 'getProblemsOfPath').mockImplementation((path) => problems.filter((candidate) => candidate.row.sourcePath === path));
    const view = new ProblemsView(ensureNonNullable(app.workspace.getRightLeaf(false)), plugin);
    view.load();
    await view.onOpen();
    const severity = ensureNonNullable(view.contentEl.querySelector<HTMLSelectElement>('select[aria-label="Severity"]'));
    function levels(): string[] {
      return [...view.contentEl.querySelectorAll('.vault-caretaker-severity')].map((element) => element.textContent);
    }
    expect(levels()).toEqual(['Error', 'Warning']);
    severity.value = ProblemSeverity.Warning;
    severity.dispatchEvent(new Event('change'));
    expect(levels()).toEqual(['Warning']);
    severity.value = 'Unknown';
    severity.dispatchEvent(new Event('change'));
    expect(levels()).toEqual(['Error', 'Warning']);
    view.unload();
    plugin.unload();
  });
});
