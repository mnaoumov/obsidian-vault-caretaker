import type { RequestUrlResponse } from 'obsidian';
import type { Mock } from 'vitest';

import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { castTo } from '@mnaoumov/typescript-lib/object-utils';
import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import { requestUrl } from 'obsidian';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type {
  SpellingDictionaryStore,
  SpellingDictionaryStoreCommitParams
} from './spelling-dictionary-loader.ts';

import {
  downloadText,
  getSpellingDictionaryUrl,
  SpellingDictionaryLoader
} from './spelling-dictionary-loader.ts';
import {
  findSpellingLanguage,
  SPELLING_LANGUAGES
} from './spelling-languages.ts';

vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl: vi.fn()
}));

interface Fixture {
  readonly close: Mock<() => void>;
  readonly download: Mock<(url: string) => Promise<string>>;
  readonly loader: SpellingDictionaryLoader;
  readonly onDownload: Mock<() => void>;
  readonly records: Map<string, unknown>;
}

function fixture(records = new Map<string, unknown>()): Fixture {
  const download = vi.fn(async (url: string): Promise<string> => {
    await noopAsync();
    return url.endsWith('.aff') ? 'SET UTF-8\n' : '1\nword\n';
  });
  const close = vi.fn<() => void>();
  const onDownload = vi.fn<() => void>();
  const loader = new SpellingDictionaryLoader({
    download,
    onDownload,
    openStore: async (): Promise<SpellingDictionaryStore> => {
      await noopAsync();
      return {
        close,
        commit: async ({ entries, removedKeys = [] }: SpellingDictionaryStoreCommitParams): Promise<void> => {
          await noopAsync();
          for (const key of removedKeys) {
            records.delete(key);
          }
          for (const [key, value] of entries) {
            records.set(key, value);
          }
        },
        get: async (key): Promise<unknown> => {
          await noopAsync();
          return records.get(key);
        }
      };
    },
    yieldToEventLoop: noopAsync
  });
  return { close, download, loader, onDownload, records };
}

describe('SpellingDictionaryLoader', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('downloads a chosen language once, keeps it, and reads it from the store after a restart', async () => {
    const { close, download, loader, onDownload, records } = fixture();
    const { dictionaries, failures } = await loader.load(['en', 'no-such-language']);
    expect(dictionaries.map((dictionary) => dictionary.has('word'))).toEqual([true]);
    expect(failures.size).toBe(0);
    expect(download.mock.calls.map(([url]) => url)).toEqual(['aff', 'dic'].map((extension) => `https://cdn.jsdelivr.net/npm/dictionary-en@${ensureNonNullable(findSpellingLanguage('en')).version}/index.${extension}`));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);

    await loader.load(['en']);
    loader.clear();
    await loader.load(['en']);
    const restarted = fixture(records);
    await restarted.loader.load(['en']);
    expect(download).toHaveBeenCalledTimes(2);
    expect(restarted.download).not.toHaveBeenCalled();
  });

  it('drops a language no longer chosen, and downloads again what was kept from another version or shape', async () => {
    const { download, loader, records } = fixture(new Map<string, unknown>([['en', { affixes: '', version: '0', words: '1\nold' }], ['fr', 'broken'], ['uk', null]]));
    const { dictionaries } = await loader.load(['en', 'fr']);
    expect(dictionaries).toHaveLength(2);
    expect(download).toHaveBeenCalledTimes(4);
    expect([...records.keys()].sort()).toEqual(['en', 'fr']);
    await loader.load(['en', 'uk']);
    expect([...records.keys()].sort()).toEqual(['en', 'uk']);
  });

  it('names the language that could not be loaded, and loads the others', async () => {
    const { download, loader, records } = fixture();
    download.mockImplementation(async (url) => {
      await noopAsync();
      if (url.includes('dictionary-fr')) {
        throw new Error('offline');
      }
      if (url.includes('dictionary-uk')) {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- Obsidian's request may reject with anything.
        throw 'odd';
      }
      return url.includes('dictionary-es') ? '<html>Sign in</html>' : '1\nword\n';
    });
    const { dictionaries, failures } = await loader.load(['en', 'fr', 'uk', 'es']);
    expect(dictionaries).toHaveLength(1);
    expect([...failures]).toEqual([['French', 'offline'], ['Ukrainian', 'odd'], ['Spanish', 'cdn.jsdelivr.net answered with something other than a dictionary.']]);
    expect([...records.keys()]).toEqual(['en']);
  });
});

describe('SpellingDictionaryLoader with a store that fails', () => {
  it('still loads the dictionaries when the store does not open or does not write', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
    const params = {
      download: (url: string): Promise<string> => Promise.resolve(url.endsWith('.aff') ? '' : '1\nword'),
      onDownload: noop,
      yieldToEventLoop: noopAsync
    };
    const unopened = new SpellingDictionaryLoader({ ...params, openStore: (): Promise<SpellingDictionaryStore> => Promise.reject(new Error('blocked')) });
    const fromUnopened = await unopened.load(['en']);
    expect(fromUnopened.dictionaries).toHaveLength(1);
    const full = new SpellingDictionaryLoader({ ...params, openStore: (): Promise<SpellingDictionaryStore> => Promise.resolve({ close: noop, commit: () => Promise.reject(new Error('full')), get: noopAsync }) });
    const fromFull = await full.load(['en']);
    expect(fromFull.dictionaries).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});

describe('getSpellingDictionaryUrl', () => {
  it('writes a regional code in lower case, as the package names do', () => {
    expect(getSpellingDictionaryUrl({ code: 'en-GB', name: 'English (UK)', version: '3.0.0' }, 'dic')).toBe('https://cdn.jsdelivr.net/npm/dictionary-en-gb@3.0.0/index.dic');
  });
});

describe('SPELLING_LANGUAGES', () => {
  it('lists each code and name once', () => {
    expect(new Set(SPELLING_LANGUAGES.map((language) => language.code)).size).toBe(SPELLING_LANGUAGES.length);
    expect(new Set(SPELLING_LANGUAGES.map((language) => language.name)).size).toBe(SPELLING_LANGUAGES.length);
  });
});

describe('downloadText', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives the text of an answer, and refuses an error status', async () => {
    vi.mocked(requestUrl).mockReturnValueOnce(castTo(Promise.resolve(castTo<RequestUrlResponse>({ status: 200, text: 'text' }))));
    await expect(downloadText('https://cdn.jsdelivr.net/a')).resolves.toBe('text');
    vi.mocked(requestUrl).mockReturnValueOnce(castTo(Promise.resolve(castTo<RequestUrlResponse>({ status: 404, text: '' }))));
    await expect(downloadText('https://cdn.jsdelivr.net/a')).rejects.toThrow('cdn.jsdelivr.net answered with status 404.');
  });

  it('gives up on an answer that never comes', async () => {
    vi.useFakeTimers();
    vi.mocked(requestUrl).mockReturnValueOnce(castTo(new Promise(noop)));
    const download = expect(downloadText('https://cdn.jsdelivr.net/a')).rejects.toThrow('The download took too long.');
    await vi.runAllTimersAsync();
    await download;
  });
});
