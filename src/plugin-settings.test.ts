import type { PluginEventMap } from '@mnaoumov/obsidian-lib/plugin/plugin-event-source';
import type { PluginManifest } from 'obsidian';

import {
  getCurrentPathCompatibilityPlatform,
  PathCompatibilityPlatform
} from '@mnaoumov/obsidian-lib/path-compatibility';
import { AsyncEvents } from '@mnaoumov/typescript-lib/async-events';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import {
  Setting,
  SettingGroup
} from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  CheckFixMode,
  isFixableCheck
} from './check-fix-mode.ts';
import {
  RUN_MODE_GROUP_LABELS,
  RUN_MODE_GROUPS
} from './check-run-mode.ts';
import { ExternalAttachmentLinkMode } from './misplaced-attachment.ts';
import { PluginSettingsComponent } from './plugin-settings-component.ts';
import {
  getRunModeDescription,
  parseCheckMode,
  PluginSettingsTab
} from './plugin-settings-tab.ts';
import {
  CheckMode,
  PluginSettings,
  togglePlatform
} from './plugin-settings.ts';
import { Plugin } from './plugin.ts';
import {
  PROBLEM_CHECK_LABELS,
  PROBLEM_CHECKS,
  ProblemSeverity
} from './problem-severity.ts';

interface BindingHost {
  readonly bind: (params: BindingParams) => void;
}

interface BindingParams {
  readonly componentToPluginSettingsValueConverter?: (value: unknown) => unknown;
  readonly pluginSettingsToComponentValueConverter?: (value: unknown) => unknown;
  readonly propertyName: keyof PluginSettings;
}

const manifest: PluginManifest = { author: 'test', description: 'test', id: 'vault-caretaker', minAppVersion: '1.15.1', name: 'Vault Caretaker', version: '0.0.0' };

async function load(data: unknown): Promise<PluginSettingsComponent> {
  const component = new PluginSettingsComponent({
    dataHandler: { loadData: (): Promise<unknown> => Promise.resolve(data), saveData: (): Promise<void> => noopAsync() },
    pluginEventSource: new AsyncEvents<PluginEventMap>()
  });
  await component.loadWithPromises();
  return component;
}

vi.mock('@mnaoumov/obsidian-lib/path-compatibility', async (importOriginal) => {
  const original = await importOriginal<typeof import('@mnaoumov/obsidian-lib/path-compatibility')>();
  return { ...original, getCurrentPathCompatibilityPlatform: vi.fn(() => original.PathCompatibilityPlatform.Linux) };
});

describe('Plugin settings', () => {
  it('starts with the running platform on, or none where the platform has no rules', () => {
    expect(new PluginSettings().pathCompatibilityPlatforms).toEqual([PathCompatibilityPlatform.Linux]);
    vi.mocked(getCurrentPathCompatibilityPlatform).mockReturnValueOnce(null);
    expect(new PluginSettings().pathCompatibilityPlatforms).toEqual([]);
  });

  it('turns one platform on or off', () => {
    const both = togglePlatform([PathCompatibilityPlatform.Linux], PathCompatibilityPlatform.Windows, true);
    expect(both).toHaveLength(2);
    expect(togglePlatform(both, PathCompatibilityPlatform.Linux, false)).toEqual([PathCompatibilityPlatform.Windows]);
  });

  it('reads the data file of every earlier version', async () => {
    const { settings } = await load({ externalAttachmentLinkMode: 'ReportUnowned', forbiddenCharacterReplacement: '_', ignoredPaths: ['A'], isAutoRepairEnabled: false, maxVaultRootPathLength: 40, pathCompatibilityPlatforms: ['Windows'] });
    expect(settings).toMatchObject({
      checkMode: CheckMode.Continuous,
      externalAttachmentLinkMode: ExternalAttachmentLinkMode.ReportUnowned,
      forbiddenCharacterReplacement: '_',
      ignoredPaths: ['A'],
      isAutoRepairEnabled: false,
      maxVaultRootPathLength: 40,
      pathCompatibilityPlatforms: [PathCompatibilityPlatform.Windows]
    });
  });

  it('converts ignore paths and severity override paths saved in the syntax before PathSettings, once', async () => {
    const { settings } = await load({ ignoredPaths: ['Archive', '*.md', 'a[1].md', ' '], severityOverrides: ['*.md: *=off', 'Templates/**: broken-link=off'] });
    expect(settings.ignoredPaths).toEqual(['Archive', String.raw`/^[^/]*\.md(?:\/|$)/`, String.raw`a\[1].md`]);
    expect(settings.severityOverrides).toEqual([String.raw`/^[^/]*\.md(?:\/|$)/: *=off`, 'Templates/**: broken-link=off']);

    const current = await load({ ignoredPaths: ['*.md'], pathEntrySyntaxVersion: 2, severityOverrides: ['*.md: *=off'] });
    expect(current.settings.ignoredPaths).toEqual(['*.md']);
    expect(current.settings.severityOverrides).toEqual(['*.md: *=off']);
  });

  it.each([
    ['ignoredPaths', ['/(/']],
    ['severityOverrides', ['Bad[: *=off']]
  ])('falls back to the default for an invalid %s in the current path syntax', async (propertyName, value) => {
    const component = await load({ pathEntrySyntaxVersion: 2, [propertyName]: value });
    const key = castTo<keyof PluginSettings>(propertyName);
    expect(component.settings[key]).toEqual(component.defaultSettings[key]);
    expect(component.settingsState.validationMessages[key]).not.toBe('');
  });

  it.each([
    ['checkMode', 'Sometimes'],
    ['checkRunModes', { syntax: 'Sometimes' }],
    ['checkRunModes', { 'no-such-group': 'OnDemand' }],
    ['checkSeverities', { 'broken-link': 'Loud' }],
    ['checkSeverities', { 'no-such-check': 'Error' }],
    ['externalUrlCacheHours', -1],
    ['externalUrlSeverities', { gone: 'Loud' }],
    ['externalUrlTimeoutInSeconds', 0],
    ['externalUrlTimeoutInSeconds', 121],
    ['externalAttachmentLinkMode', 'Other'],
    ['forbiddenCharacterReplacement', ':'],
    ['maxVaultRootPathLength', -1],
    ['pathCompatibilityPlatforms', ['Amiga']],
    ['reportPath', 'report.txt'],
    ['reportPath', 'a/../report.md'],
    ['spellingExcludePaths', ['/(/']],
    ['spellingIncludePaths', ['/(/']],
    ['spellingLanguages', ['klingon']]
  ])('falls back to the default for an invalid %s', async (propertyName, value) => {
    const component = await load({ [propertyName]: value });
    const key = castTo<keyof PluginSettings>(propertyName);
    expect(component.settings[key]).toEqual(component.defaultSettings[key]);
    expect(component.settingsState.validationMessages[key]).not.toBe('');
  });

  it('accepts a report in a folder', async () => {
    const component = await load({ reportPath: 'Reports/Problems.md' });
    expect(component.settings.reportPath).toBe('Reports/Problems.md');
  });
});

describe('Settings tab', () => {
  it('binds every setting, one toggle per platform, and hides the repair toggle while checks run on demand', async () => {
    const component = await load({ pathCompatibilityPlatforms: ['Windows'] });
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    const tab = new PluginSettingsTab({ plugin, pluginSettingsComponent: component });
    const bound: BindingParams[] = [];
    vi.spyOn(castTo<BindingHost>(tab), 'bind').mockImplementation((params) => {
      bound.push(params);
    });
    const group = new SettingGroup(tab.containerEl);
    const definitions = tab.getSettingDefinitions();
    for (const definition of definitions) {
      if ('render' in definition) {
        definition.render(new Setting(tab.containerEl), group);
      }
    }
    // The path entry syntax version is bookkeeping for the load-time conversion, with nothing to show.
    expect(new Set(bound.map((params) => params.propertyName))).toEqual(new Set(Object.keys(new PluginSettings()).filter((key) => key !== 'pathEntrySyntaxVersion')));
    const toggles = bound.filter((params) => params.propertyName === 'pathCompatibilityPlatforms');
    const values = toggles.map((params) => params.pluginSettingsToComponentValueConverter?.([PathCompatibilityPlatform.Windows]));
    expect(values.filter(Boolean)).toHaveLength(1);
    expect(toggles[values.indexOf(true)]?.componentToPluginSettingsValueConverter?.(false)).toEqual([]);
    const platformSetting = definitions.find((definition) => 'name' in definition && definition.name === 'Path compatibility: Windows');
    const { visible: isPlatformVisible } = castTo<Record<'visible', () => boolean>>(platformSetting);
    expect(isPlatformVisible()).toBe(true);
    await component.setProperty('shouldCheckEveryPlatform', true);
    expect(isPlatformVisible()).toBe(false);
    const repair = definitions.find((definition) => 'name' in definition && definition.name === 'Automatically repair links');
    const { visible } = castTo<Record<'visible', () => boolean>>(repair);
    expect(visible()).toBe(true);
    await component.setProperty('checkMode', CheckMode.OnDemand);
    expect(visible()).toBe(false);
    const severities = bound.filter((params) => params.propertyName === 'externalUrlSeverities');
    expect(severities).toHaveLength(6);
    expect(severities[0]?.pluginSettingsToComponentValueConverter?.(component.settings.externalUrlSeverities)).toBe(ProblemSeverity.Error);
    expect(severities[0]?.componentToPluginSettingsValueConverter?.(ProblemSeverity.Warning)).toMatchObject({ gone: ProblemSeverity.Warning, moved: ProblemSeverity.Warning });
    expect(severities[0]?.componentToPluginSettingsValueConverter?.('Unknown')).toMatchObject({ gone: ProblemSeverity.Off });
    const severityBindings = bound.filter((params) => params.propertyName === 'checkSeverities');
    expect(severityBindings.length).toBeGreaterThan(10);
    expect(severityBindings[0]?.pluginSettingsToComponentValueConverter?.({})).toBe(ProblemSeverity.Error);
    expect(severityBindings[0]?.componentToPluginSettingsValueConverter?.(ProblemSeverity.Info)).toEqual({ 'broken-fragment': ProblemSeverity.Info });
    expect(severityBindings[0]?.componentToPluginSettingsValueConverter?.('Unknown')).toEqual({ 'broken-fragment': ProblemSeverity.Off });
    const webSettings = definitions.filter((definition) => 'name' in definition && /^Web address|^Remember web/u.test(definition.name));
    expect(webSettings).toHaveLength(9);
    expect(webSettings.map((definition) => castTo<Record<'visible', () => boolean>>(definition).visible())).toEqual(Array.from({ length: 9 }, () => false));
    await component.setProperty('isExternalUrlCheckEnabled', true);
    expect(webSettings.map((definition) => castTo<Record<'visible', () => boolean>>(definition).visible())).toEqual(Array.from({ length: 9 }, () => true));
    tab.hide();
  });

  it('shows the settings of the spelling checks only while one of those checks is on', async () => {
    const component = await load({});
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    const tab = new PluginSettingsTab({ plugin, pluginSettingsComponent: component });
    const definitions = tab.getSettingDefinitions().filter((definition) => 'name' in definition && definition.name.startsWith('Spelling: '));
    function getVisibilities(): boolean[] {
      return definitions.map((definition) => castTo<Record<'visible', () => boolean>>(definition).visible());
    }
    expect(getVisibilities()).toEqual(Array.from({ length: 5 }, () => false));
    await component.setProperty('checkSeverities', { 'mixed-script-name': ProblemSeverity.Warning });
    expect(getVisibilities()).toEqual(Array.from({ length: 5 }, () => true));
    tab.hide();
  });

  it('shows the import offer toggle inverted: on while the offer is unanswered', async () => {
    const component = await load({});
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    const tab = new PluginSettingsTab({ plugin, pluginSettingsComponent: component });
    const bound: BindingParams[] = [];
    vi.spyOn(castTo<BindingHost>(tab), 'bind').mockImplementation((params) => {
      bound.push(params);
    });
    const group = new SettingGroup(tab.containerEl);
    for (const definition of tab.getSettingDefinitions()) {
      if ('render' in definition) {
        definition.render(new Setting(tab.containerEl), group);
      }
    }
    const importOffer = bound.find((params) => params.propertyName === 'isConsistentAttachmentsAndLinksImportAnswered');
    expect(importOffer?.pluginSettingsToComponentValueConverter?.(false)).toBe(true);
    expect(importOffer?.componentToPluginSettingsValueConverter?.(true)).toBe(false);
    tab.hide();
  });

  it('offers a run mode per group of checks, in continuous mode only, disabled while the whole group is off', async () => {
    const component = await load({});
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    const tab = new PluginSettingsTab({ plugin, pluginSettingsComponent: component });
    const bound: BindingParams[] = [];
    vi.spyOn(castTo<BindingHost>(tab), 'bind').mockImplementation((params) => {
      bound.push(params);
    });
    const group = new SettingGroup(tab.containerEl);
    const definitions = tab.getSettingDefinitions();
    const runDefinitions = definitions.filter((definition) => 'name' in definition && definition.name.startsWith('Run: '));
    expect(runDefinitions.map((definition) => 'name' in definition && definition.name)).toEqual(RUN_MODE_GROUPS.map((checkGroup) => `Run: ${RUN_MODE_GROUP_LABELS[checkGroup]}`));
    for (const definition of runDefinitions) {
      if ('render' in definition) {
        definition.render(new Setting(tab.containerEl), group);
      }
    }
    const [links] = bound;
    expect(links?.pluginSettingsToComponentValueConverter?.({})).toBe(CheckMode.Continuous);
    expect(links?.pluginSettingsToComponentValueConverter?.({ links: CheckMode.OnDemand })).toBe(CheckMode.OnDemand);
    expect(links?.componentToPluginSettingsValueConverter?.(CheckMode.OnDemand)).toEqual({ links: CheckMode.OnDemand });
    expect(links?.componentToPluginSettingsValueConverter?.('Unknown')).toEqual({});
    const { disabled, visible } = castTo<Record<'disabled' | 'visible', () => boolean>>(runDefinitions[0]);
    expect([disabled(), visible()]).toEqual([false, true]);
    await component.setProperty('checkSeverities', { 'broken-fragment': ProblemSeverity.Off, 'broken-link': ProblemSeverity.Off });
    await component.setProperty('checkMode', CheckMode.OnDemand);
    expect([disabled(), visible()]).toEqual([true, false]);
    expect(getRunModeDescription('misplaced-attachments')).toContain('while links do');
    expect(getRunModeDescription('syntax')).not.toContain('while links do');
    expect(parseCheckMode(CheckMode.OnDemand)).toBe(CheckMode.OnDemand);
    tab.hide();
  });

  it('offers a fix mode beside each check that takes one, disabled while the check is off', async () => {
    const component = await load({});
    const plugin = new Plugin(App.createConfigured__().asOriginalType__(), manifest);
    const tab = new PluginSettingsTab({ plugin, pluginSettingsComponent: component });
    const bound: BindingParams[] = [];
    vi.spyOn(castTo<BindingHost>(tab), 'bind').mockImplementation((params) => {
      bound.push(params);
    });
    const group = new SettingGroup(tab.containerEl);
    const fixDefinitions = tab.getSettingDefinitions().filter((definition) => 'name' in definition && definition.name.startsWith('Fix: '));
    expect(fixDefinitions.map((definition) => 'name' in definition && definition.name)).toEqual(PROBLEM_CHECKS.filter((check) => isFixableCheck(check)).map((check) => `Fix: ${PROBLEM_CHECK_LABELS[check]}`));
    for (const definition of fixDefinitions) {
      if ('render' in definition) {
        definition.render(new Setting(tab.containerEl), group);
      }
    }
    const [first] = bound;
    expect(first?.pluginSettingsToComponentValueConverter?.({})).toBe(CheckFixMode.ReportOnly);
    expect(first?.componentToPluginSettingsValueConverter?.(CheckFixMode.AutoFix)).toEqual({ 'broken-fragment': CheckFixMode.AutoFix });
    expect(first?.componentToPluginSettingsValueConverter?.('Unknown')).toEqual({});
    const { disabled } = castTo<Record<'disabled', () => boolean>>(fixDefinitions[0]);
    expect(disabled()).toBe(false);
    await component.setProperty('checkSeverities', { 'broken-fragment': ProblemSeverity.Off });
    expect(disabled()).toBe(true);
    tab.hide();
  });

  it('reads a saved fix mode for a check that takes none, or that is not a mode, as unset', async () => {
    const component = await load({ checkFixModes: { 'name-collision': CheckFixMode.AutoFix } });
    expect(component.settings.checkFixModes).toEqual({});
    const other = await load({ checkFixModes: { 'broken-link': 'Sometimes' } });
    expect(other.settings.checkFixModes).toEqual({});
    const valid = await load({ checkFixModes: { 'broken-link': CheckFixMode.FixOnConfirm } });
    expect(valid.settings.checkFixModes).toEqual({ 'broken-link': CheckFixMode.FixOnConfirm });
  });
});
