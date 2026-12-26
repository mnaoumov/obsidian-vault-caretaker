import type { PluginNoticeComponentShowNoticeAfterDelayParams } from '@mnaoumov/obsidian-lib/components/plugin-notice-component';
import type { CustomArrayDict } from '@obsidian-typings/obsidian-public-latest';
import type {
  App as AppOriginal,
  CachedMetadata,
  Reference,
  TFile
} from 'obsidian';

import { ResourceLockComponent } from '@mnaoumov/obsidian-lib/resource-lock';
import { noopAsync } from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import dedent from 'dedent';
import { Platform } from 'obsidian';
import { App } from 'obsidian-test-mocks/obsidian';
import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ExternalUrlCheckSettings } from './external-url-check-component.ts';
import type {
  ExternalUrlFinding,
  LinkProblem
} from './link-model.ts';
import type { PathRepairScope } from './problem-fixes.ts';
import type {
  HttpProbeRequest,
  HttpProbeResponse
} from './url-checker.ts';

import { AutoRepairComponent } from './auto-repair-component.ts';
import { ExternalUrlCheckComponent } from './external-url-check-component.ts';
import { LinkEngine } from './link-engine.ts';
import { PROBLEM_KIND_LABELS } from './problem-filter.ts';
import { ProblemFixes } from './problem-fixes.ts';
import {
  DEFAULT_SEVERITY_SETTINGS,
  getProblemSeverity,
  ProblemSeverity
} from './problem-severity.ts';
import { UrlUnreachableError } from './url-checker.ts';

const transports = vi.hoisted(() => ({ desktop: vi.fn(), requestUrl: vi.fn() }));

vi.mock('./desktop-http-transport.ts', () => ({ createDesktopHttpTransport: (): unknown => transports.desktop }));
vi.mock('./request-url-transport.ts', () => ({ createRequestUrlTransport: (): unknown => transports.requestUrl }));

const NOTE = dedent`
  Gone https://example.com/gone
  Moved https://example.com/old
  Fine https://example.com/ok
  Private https://example.com/private
  Offline https://offline.example/
  Local http://localhost:3000/
`;

const ANSWERS: Readonly<Record<string, Error | HttpProbeResponse>> = {
  'https://example.com/gone': { location: null, status: 404 },
  'https://example.com/new': { location: null, status: 200 },
  'https://example.com/ok': { location: null, status: 200 },
  'https://example.com/old': { location: 'https://example.com/new', status: 301 },
  'https://example.com/private': { location: null, status: 403 },
  'https://offline.example/': new UrlUnreachableError('The host name does not exist')
};

interface FixesFixture {
  readonly addPattern: ReturnType<typeof vi.fn>;
  readonly fixes: ProblemFixes;
  readonly fixture: Fixture;
  readonly notify: ReturnType<typeof vi.fn>;
}

interface Fixture {
  readonly abortController: AbortController;
  readonly app: AppOriginal;
  readonly component: ExternalUrlCheckComponent;
  readonly engine: LinkEngine;
  readonly file: TFile;
  readonly hooks: RequestHooks;
  readonly noticeContents: string[];
  readonly notices: PluginNoticeComponentShowNoticeAfterDelayParams[];
  readonly requests: HttpProbeRequest[];
  readonly settings: MutableSettings;
}

type MutableSettings = { -readonly [Key in keyof ExternalUrlCheckSettings]: ExternalUrlCheckSettings[Key] };

interface RequestHooks {
  readonly onRequest: ReturnType<typeof vi.fn<() => void>>;
}

function findings(engine: LinkEngine): (ExternalUrlFinding | undefined)[] {
  return engine.getProblems('Note.md').map((problem) => problem.externalUrl);
}

async function fixture(): Promise<Fixture> {
  const app = App.createConfigured__().asOriginalType__();
  const file = await app.vault.create('Note.md', NOTE);
  vi.spyOn(app.metadataCache, 'getFileCache').mockReturnValue({} satisfies CachedMetadata);
  app.metadataCache.getBacklinksForFile = (): CustomArrayDict<Reference> => castTo({ keys: () => [] });
  const requests: HttpProbeRequest[] = [];
  const hooks: Fixture['hooks'] = { onRequest: vi.fn<() => void>() };
  const settings: Fixture['settings'] = {
    isEnabled: true,
    options: { cacheDurationInMilliseconds: 60_000, ignorePatterns: [], timeoutInMilliseconds: 1000 },
    severities: {
      'gone': ProblemSeverity.Error,
      'moved': ProblemSeverity.Warning,
      'needs-login': ProblemSeverity.Warning,
      'not-checked': ProblemSeverity.Off,
      'site-error': ProblemSeverity.Warning,
      'unreachable': ProblemSeverity.Warning
    }
  };
  // The engine reads the same levels as the component, as the plugin wires them.
  const engine = new LinkEngine({ app, getSeverity: (problem): ProblemSeverity => getProblemSeverity(problem, { checkSeverities: {}, externalUrlSeverities: settings.severities }), notify: vi.fn() });
  engine.initialize();
  const notices: PluginNoticeComponentShowNoticeAfterDelayParams[] = [];
  const noticeContents: string[] = [];
  const component = new ExternalUrlCheckComponent({
    app,
    engine,
    getSettings: (): ExternalUrlCheckSettings => settings,
    hostGapInMilliseconds: 0,
    pluginNoticeComponent: castTo({
      showNoticeAfterDelay: (params: PluginNoticeComponentShowNoticeAfterDelayParams): unknown => {
        notices.push(params);
        noticeContents.push(castTo<() => string>(params.content)());
        return {
          dispose: vi.fn(),
          setContent: (text: string): void => {
            noticeContents.push(text);
          }
        };
      }
    }),
    transport: async (request): Promise<HttpProbeResponse> => {
      requests.push(request);
      hooks.onRequest();
      await noopAsync();
      const answer = ANSWERS[request.url] ?? { location: null, status: 200 };
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
    userAgent: 'test-agent'
  });
  component.load();
  return { abortController: new AbortController(), app, component, engine, file, hooks, noticeContents, notices, requests, settings };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ExternalUrlCheckComponent', () => {
  it('asks nothing while the setting is off', async () => {
    const { abortController, component, engine, file, requests, settings } = await fixture();
    settings.isEnabled = false;
    expect(await component.checkNotes([file], abortController.signal)).toBe(true);
    expect(requests).toEqual([]);
    expect(engine.getAllProblems()).toEqual([]);
  });

  it('skips a note that left the vault before its read, and still fails on any other read error', async () => {
    const { abortController, app, component, engine, file, requests } = await fixture();
    const readError = new Error('Disk on fire');
    vi.spyOn(app.vault, 'cachedRead').mockRejectedValueOnce(readError);
    await expect(component.checkNotes([file], abortController.signal)).rejects.toBe(readError);
    await app.vault.delete(file);
    expect(await component.checkNotes([file], abortController.signal)).toBe(true);
    expect(requests).toEqual([]);
    expect(engine.getAllProblems()).toEqual([]);
  });

  it('lists every address that does not open, with its class and severity, and skips a local one', async () => {
    const { abortController, component, engine, file, noticeContents } = await fixture();
    expect(await component.checkNotes([file], abortController.signal)).toBe(true);
    expect(findings(engine).map((finding) => [finding?.status, finding?.url])).toEqual([
      ['gone', 'https://example.com/gone'],
      ['moved', 'https://example.com/old'],
      ['needs-login', 'https://example.com/private'],
      ['unreachable', 'https://offline.example/']
    ]);
    const problems = engine.getProblems('Note.md');
    expect(problems.map((problem) => problem.row.kind)).toEqual(['external-url', 'external-url', 'external-url', 'external-url']);
    expect(problems[0]?.row.position?.start).toEqual({ col: 5, line: 0, offset: 5 });
    expect(problems.map((problem) => (getProblemSeverity(problem, DEFAULT_SEVERITY_SETTINGS) === ProblemSeverity.Warning))).toEqual([false, true, true, true]);
    expect(problems[2]?.message).toContain('signed in');
    expect(problems[3]?.message).toBe('Unreachable: https://offline.example/. The host name does not exist. It may need a VPN, a proxy or a network this device is not on');
    expect(problems[1]?.message).toBe('Moved: https://example.com/old. Redirects permanently to https://example.com/new');
    expect(PROBLEM_KIND_LABELS['external-url']).toBe('Web addresses');
    expect(noticeContents[0]).toBe('Checking web addresses...');
    expect(noticeContents.at(-1)).toMatch(/^Checking web address 5 of 5 - /u);
  });

  it('reports a skipped address when its severity is on, and drops a class set to Off', async () => {
    const { abortController, component, engine, file, settings } = await fixture();
    settings.severities = { ...settings.severities, 'gone': ProblemSeverity.Off, 'not-checked': ProblemSeverity.Warning };
    await component.checkNotes([file], abortController.signal);
    expect(findings(engine).map((finding) => finding?.status)).toEqual(['moved', 'needs-login', 'unreachable', 'not-checked']);
  });

  it('moves the rows with the text when the note changes, and sends no request', async () => {
    const { abortController, app, component, engine, file, requests } = await fixture();
    await component.checkNotes([file], abortController.signal);
    const requestCount = requests.length;
    app.metadataCache.trigger('changed', file, `New first line\n${NOTE}\nAdded https://example.com/unknown`, {});
    expect(engine.getProblems('Note.md').map((problem) => problem.row.position?.start.line)).toEqual([1, 2, 4, 5]);
    expect(requests).toHaveLength(requestCount);
    const other = await app.vault.create('Other.md', 'https://example.com/gone');
    app.metadataCache.trigger('changed', other, 'https://example.com/gone', {});
    expect(engine.getProblems('Other.md')).toEqual([]);
  });

  it('applies changed settings to the listed rows, and clears them all when the check is turned off', async () => {
    const { abortController, component, engine, file, settings } = await fixture();
    await component.checkNotes([file], abortController.signal);
    settings.options = { ...settings.options, ignorePatterns: ['offline.example'] };
    settings.severities = { ...settings.severities, 'needs-login': ProblemSeverity.Off };
    component.refreshAll();
    await vi.waitFor(() => {
      expect(findings(engine).map((finding) => finding?.status)).toEqual(['gone', 'moved']);
    });
    settings.isEnabled = false;
    component.refreshAll();
    expect(engine.getAllProblems()).toEqual([]);
  });

  it('skips a listed note deleted before the settings changed', async () => {
    const { abortController, app, component, engine, file } = await fixture();
    await component.checkNotes([file], abortController.signal);
    vi.spyOn(app.vault, 'getFileByPath').mockReturnValue(null);
    const read = vi.spyOn(app.vault, 'cachedRead');
    component.refreshAll();
    await noopAsync();
    expect(read).not.toHaveBeenCalled();
    expect(engine.getProblems('Note.md')).toHaveLength(4);
  });

  it('stops and lists nothing when the plugin unloads during the check', async () => {
    const { abortController, component, engine, file, hooks, requests } = await fixture();
    hooks.onRequest.mockImplementation((): void => {
      abortController.abort();
    });
    expect(await component.checkNotes([file], abortController.signal)).toBe(false);
    // Each host's first request is already out; nothing after it is sent.
    expect(requests).toHaveLength(2);
    expect(engine.getAllProblems()).toEqual([]);
  });

  it('lists what was already known when the user cancels from the notice', async () => {
    const { abortController, component, engine, file, hooks, notices } = await fixture();
    hooks.onRequest.mockImplementation((): void => {
      ensureNonNullable(notices.at(-1)?.abortController).abort();
    });
    expect(await component.checkNotes([file], abortController.signal)).toBe(true);
    // The request in flight when the user cancelled still answers; no other host is asked.
    expect(findings(engine).map((finding) => finding?.status)).toEqual(['gone']);
  });

  it('sends with Node on desktop and with requestUrl elsewhere, loading the transport once', async () => {
    const isDesktopApp = Platform.isDesktopApp;
    try {
      for (const [isDesktop, transport] of [[true, transports.desktop], [false, transports.requestUrl]] as const) {
        Object.assign(Platform, { isDesktopApp: isDesktop });
        transport.mockResolvedValue({ location: null, status: 404 });
        const { app, engine } = await fixture();
        const file = ensureNonNullable(app.vault.getFileByPath('Note.md'));
        const component = new ExternalUrlCheckComponent({
          app,
          engine,
          getSettings: (): ExternalUrlCheckSettings => ({ isEnabled: true, options: { cacheDurationInMilliseconds: 0, ignorePatterns: [], timeoutInMilliseconds: 1000 }, severities: { 'gone': ProblemSeverity.Error, 'moved': ProblemSeverity.Off, 'needs-login': ProblemSeverity.Off, 'not-checked': ProblemSeverity.Off, 'site-error': ProblemSeverity.Off, 'unreachable': ProblemSeverity.Off } }),
          pluginNoticeComponent: castTo({ showNoticeAfterDelay: (): unknown => ({ dispose: vi.fn(), setContent: vi.fn() }) }),
          userAgent: 'test-agent'
        });
        await component.checkNotes([file], new AbortController().signal);
        expect(transport).toHaveBeenCalled();
        expect(engine.getProblems('Note.md')).toHaveLength(5);
      }
    } finally {
      Object.assign(Platform, { isDesktopApp });
    }
  });
});

describe('LinkEngine external address problems', () => {
  it('publishes only a real difference, and follows a rename and a delete', async () => {
    const { abortController, app, component, engine, file } = await fixture();
    const changed = vi.fn();
    engine.onChanged(changed);
    await component.checkNotes([file], abortController.signal);
    await component.checkNotes([file], abortController.signal);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(engine.getExternalUrlSourcePaths()).toEqual(['Note.md']);
    await app.vault.rename(file, 'Moved.md');
    engine.update({ kind: 'rename', oldPath: 'Note.md', path: 'Moved.md' });
    expect(engine.getProblems('Moved.md')[0]?.row.sourcePath).toBe('Moved.md');
    await app.fileManager.trashFile(ensureNonNullable(app.vault.getFileByPath('Moved.md')));
    engine.update({ kind: 'delete', path: 'Moved.md' });
    expect(engine.getAllProblems()).toEqual([]);
  });
});

describe('ProblemFixes for web addresses', () => {
  async function fixesFixture(): Promise<FixesFixture> {
    const base = await fixture();
    await base.component.checkNotes([base.file], base.abortController.signal);
    const notify = vi.fn();
    const addPattern = vi.fn(async (): Promise<void> => {
      await noopAsync();
    });
    const repairs = new AutoRepairComponent({ app: base.app, engine: base.engine, isEnabled: (): boolean => false, notify, resourceLockComponent: new ResourceLockComponent(base.app, 'vault-caretaker') });
    const fixes = new ProblemFixes({ addAcceptedWord: vi.fn(), addExternalUrlIgnorePattern: addPattern, app: base.app, getNameSuggestions: (): readonly string[] => [], getPathRepairScope: (): PathRepairScope => ({ forbiddenCharacterReplacement: '-', maxVaultRootPathLength: 0, platforms: [], shouldNormalizeUnicodeNames: false }), getProblems: (): readonly LinkProblem[] => base.engine.getAllProblems(), normalizeUnicodeName: vi.fn(), notify, repairs });
    return { addPattern, fixes, fixture: base, notify };
  }

  function problemOf(engine: LinkEngine, status: ExternalUrlFinding['status']): LinkProblem {
    return ensureNonNullable(engine.getProblems('Note.md').find((problem) => problem.externalUrl?.status === status));
  }

  it('puts the new address in place of a moved one, with undo', async () => {
    const { fixes, fixture: { app, engine, file }, notify } = await fixesFixture();
    const actions = await fixes.getFixes(problemOf(engine, 'moved'));
    expect(actions.map((action) => action.label)).toEqual([
      'Use https://example.com/new',
      'Ignore this address in web address checks',
      'Ignore every address on example.com in web address checks'
    ]);
    await ensureNonNullable(actions[0]).run();
    expect(await app.vault.read(file)).toBe(NOTE.replace('https://example.com/old', 'https://example.com/new'));
    await (ensureNonNullable(notify.mock.calls[0])[1] as () => Promise<void>)();
    expect(await app.vault.read(file)).toBe(NOTE);
  });

  it('offers the Wayback Machine copy of a gone address, and ignore fixes', async () => {
    const { addPattern, fixes, fixture: { app, engine, file } } = await fixesFixture();
    const actions = await fixes.getFixes(problemOf(engine, 'gone'));
    expect(actions[0]?.label).toBe('Use the Wayback Machine copy https://web.archive.org/web/https://example.com/gone');
    await ensureNonNullable(actions[0]).run();
    expect(await app.vault.read(file)).toContain('Gone https://web.archive.org/web/https://example.com/gone\n');
    await ensureNonNullable(actions[1]).run();
    await ensureNonNullable(actions[2]).run();
    expect(addPattern.mock.calls).toEqual([['https://example.com/gone'], ['example.com']]);
  });

  it('refuses to replace an address the note no longer holds where it was found', async () => {
    const { fixes, fixture: { app, engine, file } } = await fixesFixture();
    const [action] = await fixes.getFixes(problemOf(engine, 'moved'));
    await app.vault.modify(file, `Shifted\n${NOTE}`);
    await expect(ensureNonNullable(action).run()).rejects.toThrow('The note changed');
    await app.fileManager.trashFile(file);
    await expect(ensureNonNullable(action).run()).rejects.toThrow('The note changed');
  });

  it('offers no ignore fix for a skipped address, and no host fix without a host', async () => {
    const { fixes, fixture: { engine } } = await fixesFixture();
    const problem = problemOf(engine, 'needs-login');
    const finding = ensureNonNullable(problem.externalUrl);
    expect(await fixes.getFixes({ ...problem, externalUrl: { ...finding, status: 'not-checked' } })).toEqual([]);
    expect(await fixes.getFixes({ ...problem, externalUrl: { ...finding, url: 'not a url' } })).toHaveLength(1);
    expect(await fixes.getFixes({ ...problem, externalUrl: { ...finding, movedTo: null, status: 'moved' } })).toHaveLength(2);
    expect(await fixes.getFixes({ ...problem, externalUrl: { ...finding, url: 'mailto:someone@example.com' } })).toHaveLength(1);
  });

  it('refuses to replace an address whose row has no position', async () => {
    const { fixes, fixture: { engine } } = await fixesFixture();
    const problem = problemOf(engine, 'moved');
    const [action] = await fixes.getFixes({ ...problem, row: { ...problem.row, position: null } });
    await expect(ensureNonNullable(action).run()).rejects.toThrow('The note changed');
  });
});
