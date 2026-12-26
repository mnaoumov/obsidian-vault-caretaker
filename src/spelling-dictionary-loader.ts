import {
  noop,
  noopAsync
} from '@mnaoumov/typescript-lib/function';
import { requestUrl } from 'obsidian';

import type { SpellingLanguage } from './spelling-languages.ts';

import { HunspellDictionary } from './hunspell-dictionary.ts';
import {
  findSpellingLanguage,
  SPELLING_LANGUAGES
} from './spelling-languages.ts';

/**
The id of the per-vault IndexedDB store that keeps the downloaded dictionaries on this device.
*/
export const SPELLING_DICTIONARY_STORE_ID = 'spelling-dictionaries';

/**
The host the dictionaries are downloaded from.
*/
export const SPELLING_DICTIONARY_HOST = 'cdn.jsdelivr.net';

/**
How long one dictionary file may take to download. Obsidian's request has no time limit of its own.
*/
const DOWNLOAD_TIMEOUT_IN_MILLISECONDS = 120_000;
const NOT_KEPT_MESSAGE = 'Spelling dictionaries could not be kept on this device, so they are downloaded again at the next start.';
const HTTP_OK = 200;

/**
What a load of the chosen languages gave.
*/
export interface LoadedSpellingDictionaries {
  readonly dictionaries: readonly HunspellDictionary[];
  /**
  Why each language that could not be loaded was not, by its name.
  */
  readonly failures: ReadonlyMap<string, string>;
}

/**
Dependencies of {@link SpellingDictionaryLoader}.
*/
export interface SpellingDictionaryLoaderConstructorParams {
  /**
  Gets a text file from the web, and throws when it cannot.
  */
  readonly download: (url: string) => Promise<string>;
  /**
  Told of each language about to be downloaded.
  */
  readonly onDownload: (language: SpellingLanguage) => void;
  readonly openStore: () => Promise<SpellingDictionaryStore>;
  /**
  Awaited every few thousand lines of a dictionary, to give the main thread back.
  */
  readonly yieldToEventLoop: () => Promise<void>;
}

/**
The part of `LocalDataStore` the loader uses, so tests can hand it a store in memory.
*/
export interface SpellingDictionaryStore {
  readonly close: () => void;
  readonly commit: (params: SpellingDictionaryStoreCommitParams) => Promise<void>;
  readonly get: (key: string) => Promise<unknown>;
}

/**
One write to a {@link SpellingDictionaryStore}.
*/
export interface SpellingDictionaryStoreCommitParams {
  readonly entries: readonly (readonly [string, unknown])[];
  readonly removedKeys?: readonly string[];
}

interface StoredDictionary {
  readonly affixes: string;
  readonly version: string;
  readonly words: string;
}

/**
Loads the dictionaries of the chosen languages: from memory, else from this device's store, else from the web, once.
*/
export class SpellingDictionaryLoader {
  private readonly loaded = new Map<string, HunspellDictionary>();
  private readonly params: SpellingDictionaryLoaderConstructorParams;

  public constructor(params: SpellingDictionaryLoaderConstructorParams) {
    this.params = params;
  }

  /**
  Frees the dictionaries held in memory; the store keeps them.
  */
  public clear(): void {
    this.loaded.clear();
  }

  /**
  Loads the languages of the given codes and drops every other one, from memory and from the store. A code that is not
  listed is skipped.
  */
  public async load(codes: readonly string[]): Promise<LoadedSpellingDictionaries> {
    const languages = codes.map((code) => findSpellingLanguage(code)).filter((language) => language !== null);
    for (const code of this.loaded.keys()) {
      if (!codes.includes(code)) {
        this.loaded.delete(code);
      }
    }
    const failures = new Map<string, string>();
    if (languages.some((language) => !this.loaded.has(language.code))) {
      const store = await this.openStore();
      try {
        await commitSafe(store, { entries: [], removedKeys: SPELLING_LANGUAGES.map((language) => language.code).filter((code) => !codes.includes(code)) });
        for (const language of languages) {
          try {
            await this.loadLanguage(language, store);
          } catch (error) {
            console.warn(`The ${language.name} spelling dictionary could not be loaded.`, error);
            failures.set(language.name, error instanceof Error ? error.message : String(error));
          }
        }
      } finally {
        store.close();
      }
    }
    return { dictionaries: languages.map((language) => this.loaded.get(language.code)).filter((dictionary) => dictionary !== undefined), failures };
  }

  private async download(language: SpellingLanguage, store: SpellingDictionaryStore): Promise<StoredDictionary> {
    this.params.onDownload(language);
    const [affixes, words] = await Promise.all([
      this.params.download(getSpellingDictionaryUrl(language, 'aff')),
      this.params.download(getSpellingDictionaryUrl(language, 'dic'))
    ]);
    // A sign-in page of a public network answers any address with its own text.
    if (!/^\u{FEFF}?\s*\d+\s/u.test(words) || /^\s*</u.test(affixes)) {
      throw new Error(`${SPELLING_DICTIONARY_HOST} answered with something other than a dictionary.`);
    }
    const stored: StoredDictionary = { affixes, version: language.version, words };
    await commitSafe(store, { entries: [[language.code, stored]] });
    return stored;
  }

  private async loadLanguage(language: SpellingLanguage, store: SpellingDictionaryStore): Promise<void> {
    if (this.loaded.has(language.code)) {
      return;
    }
    const kept = await store.get(language.code);
    const { affixes, words } = isStoredDictionary(kept) && kept.version === language.version ? kept : await this.download(language, store);
    this.loaded.set(language.code, await HunspellDictionary.parse({ affixes, words, yieldIfDue: this.params.yieldToEventLoop }));
  }

  /**
  Opens the store, or stands in for one that does not open: the dictionaries are then downloaded at each start.
  */
  private async openStore(): Promise<SpellingDictionaryStore> {
    try {
      return await this.params.openStore();
    } catch (error) {
      console.warn(NOT_KEPT_MESSAGE, error);
      return { close: noop, commit: noopAsync, get: noopAsync };
    }
  }
}

/**
Downloads a text file through Obsidian's `requestUrl`, which works on every platform.
*/
export async function downloadText(url: string): Promise<string> {
  let timer = 0;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      reject(new Error('The download took too long.'));
    }, DOWNLOAD_TIMEOUT_IN_MILLISECONDS);
  });
  try {
    const response = await Promise.race([requestUrl({ throw: false, url }), timeout]);
    if (response.status !== HTTP_OK) {
      throw new Error(`${SPELLING_DICTIONARY_HOST} answered with status ${String(response.status)}.`);
    }
    return response.text;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
The address of one file of a language's dictionary: the published `dictionary-<code>` package, at a fixed version.
*/
export function getSpellingDictionaryUrl(language: SpellingLanguage, extension: 'aff' | 'dic'): string {
  return `https://${SPELLING_DICTIONARY_HOST}/npm/dictionary-${language.code.toLowerCase()}@${language.version}/index.${extension}`;
}

/**
Writes to the store; a write that fails costs only another download at the next start.
*/
async function commitSafe(store: SpellingDictionaryStore, params: SpellingDictionaryStoreCommitParams): Promise<void> {
  try {
    await store.commit(params);
  } catch (error) {
    console.warn(NOT_KEPT_MESSAGE, error);
  }
}

function isStoredDictionary(value: unknown): value is StoredDictionary {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Partial<Record<keyof StoredDictionary, unknown>>;
  return typeof record.affixes === 'string' && typeof record.version === 'string' && typeof record.words === 'string';
}
