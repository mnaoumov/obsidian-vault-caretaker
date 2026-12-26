/**
A language names can be checked in, and the published dictionary that knows it.
*/
export interface SpellingLanguage {
  /**
  The language's code, which the settings save.
  */
  readonly code: string;
  readonly name: string;
  /**
  The version of the `dictionary-<code>` package the dictionary is taken from. A published version never changes, so the
  same words are known on every device.
  */
  readonly version: string;
}

/**
Every language that can be chosen, by name.

Of the published dictionaries, these are left out because `HunspellDictionary` does not read them well: Hungarian and
Korean reject words that Hunspell accepts, and Kinyarwanda takes seconds and hundreds of megabytes.
*/
export const SPELLING_LANGUAGES: readonly SpellingLanguage[] = [
  { code: 'hy', name: 'Armenian (Eastern)', version: '2.0.0' },
  { code: 'hyw', name: 'Armenian (Western)', version: '2.0.0' },
  { code: 'eu', name: 'Basque', version: '4.0.0' },
  { code: 'br', name: 'Breton', version: '2.0.0' },
  { code: 'bg', name: 'Bulgarian', version: '2.0.0' },
  { code: 'ca', name: 'Catalan', version: '3.0.0' },
  { code: 'ca-valencia', name: 'Catalan (Valencian)', version: '3.0.0' },
  { code: 'hr', name: 'Croatian', version: '2.0.0' },
  { code: 'cs', name: 'Czech', version: '4.0.0' },
  { code: 'da', name: 'Danish', version: '6.0.0' },
  { code: 'nl', name: 'Dutch', version: '2.0.0' },
  { code: 'en-AU', name: 'English (Australia)', version: '3.0.0' },
  { code: 'en-CA', name: 'English (Canada)', version: '3.0.0' },
  { code: 'en-ZA', name: 'English (South Africa)', version: '3.0.0' },
  { code: 'en-GB', name: 'English (UK)', version: '3.0.0' },
  { code: 'en', name: 'English (US)', version: '4.0.0' },
  { code: 'eo', name: 'Esperanto', version: '2.0.0' },
  { code: 'et', name: 'Estonian', version: '2.0.0' },
  { code: 'fo', name: 'Faroese', version: '3.0.0' },
  { code: 'fr', name: 'French', version: '3.0.0' },
  { code: 'fur', name: 'Friulian', version: '2.0.0' },
  { code: 'gl', name: 'Galician', version: '3.0.0' },
  { code: 'ka', name: 'Georgian', version: '2.0.0' },
  { code: 'de', name: 'German', version: '3.0.0' },
  { code: 'de-AT', name: 'German (Austria)', version: '3.0.0' },
  { code: 'de-CH', name: 'German (Switzerland)', version: '3.0.0' },
  { code: 'el', name: 'Greek', version: '4.0.0' },
  { code: 'el-polyton', name: 'Greek (polytonic)', version: '2.0.0' },
  { code: 'he', name: 'Hebrew', version: '2.0.0' },
  { code: 'is', name: 'Icelandic', version: '2.0.0' },
  { code: 'ia', name: 'Interlingua', version: '2.0.0' },
  { code: 'ie', name: 'Interlingue', version: '2.0.0' },
  { code: 'ga', name: 'Irish', version: '3.0.0' },
  { code: 'it', name: 'Italian', version: '2.0.0' },
  { code: 'ltg', name: 'Latgalian', version: '2.0.0' },
  { code: 'la', name: 'Latin', version: '2.0.0' },
  { code: 'lv', name: 'Latvian', version: '2.0.0' },
  { code: 'lt', name: 'Lithuanian', version: '2.0.0' },
  { code: 'nds', name: 'Low German', version: '2.0.0' },
  { code: 'lb', name: 'Luxembourgish', version: '4.0.0' },
  { code: 'mk', name: 'Macedonian', version: '2.0.0' },
  { code: 'mn', name: 'Mongolian', version: '3.0.0' },
  { code: 'ne', name: 'Nepali', version: '2.0.0' },
  { code: 'nb', name: 'Norwegian (Bokmål)', version: '3.0.0' },
  { code: 'nn', name: 'Norwegian (Nynorsk)', version: '3.0.0' },
  { code: 'oc', name: 'Occitan', version: '2.0.0' },
  { code: 'fa', name: 'Persian', version: '2.0.0' },
  { code: 'pl', name: 'Polish', version: '2.0.0' },
  { code: 'pt', name: 'Portuguese (Brazil)', version: '4.0.0' },
  { code: 'pt-PT', name: 'Portuguese (Portugal)', version: '2.0.0' },
  { code: 'ro', name: 'Romanian', version: '3.0.0' },
  { code: 'ru', name: 'Russian', version: '3.0.0' },
  { code: 'gd', name: 'Scottish Gaelic', version: '2.0.0' },
  { code: 'sr', name: 'Serbian (Cyrillic)', version: '4.0.0' },
  { code: 'sr-Latn', name: 'Serbian (Latin)', version: '4.0.0' },
  { code: 'sk', name: 'Slovak', version: '2.0.0' },
  { code: 'sl', name: 'Slovenian', version: '3.0.0' },
  { code: 'es', name: 'Spanish', version: '4.0.0' },
  { code: 'es-AR', name: 'Spanish (Argentina)', version: '2.0.0' },
  { code: 'es-BO', name: 'Spanish (Bolivia)', version: '2.0.0' },
  { code: 'es-CL', name: 'Spanish (Chile)', version: '2.0.0' },
  { code: 'es-CO', name: 'Spanish (Colombia)', version: '2.0.0' },
  { code: 'es-CR', name: 'Spanish (Costa Rica)', version: '2.0.0' },
  { code: 'es-CU', name: 'Spanish (Cuba)', version: '2.0.0' },
  { code: 'es-DO', name: 'Spanish (Dominican Republic)', version: '2.0.0' },
  { code: 'es-EC', name: 'Spanish (Ecuador)', version: '2.0.0' },
  { code: 'es-SV', name: 'Spanish (El Salvador)', version: '2.0.0' },
  { code: 'es-GT', name: 'Spanish (Guatemala)', version: '2.0.0' },
  { code: 'es-HN', name: 'Spanish (Honduras)', version: '2.0.0' },
  { code: 'es-MX', name: 'Spanish (Mexico)', version: '2.0.0' },
  { code: 'es-NI', name: 'Spanish (Nicaragua)', version: '2.0.0' },
  { code: 'es-PA', name: 'Spanish (Panama)', version: '2.0.0' },
  { code: 'es-PY', name: 'Spanish (Paraguay)', version: '2.0.0' },
  { code: 'es-PE', name: 'Spanish (Peru)', version: '2.0.0' },
  { code: 'es-PH', name: 'Spanish (Philippines)', version: '2.0.0' },
  { code: 'es-PR', name: 'Spanish (Puerto Rico)', version: '2.0.0' },
  { code: 'es-US', name: 'Spanish (United States)', version: '2.0.0' },
  { code: 'es-UY', name: 'Spanish (Uruguay)', version: '2.0.0' },
  { code: 'es-VE', name: 'Spanish (Venezuela)', version: '2.0.0' },
  { code: 'sv', name: 'Swedish', version: '4.0.0' },
  { code: 'sv-FI', name: 'Swedish (Finland)', version: '2.0.0' },
  { code: 'tr', name: 'Turkish', version: '2.0.0' },
  { code: 'tk', name: 'Turkmen', version: '3.0.0' },
  { code: 'uk', name: 'Ukrainian', version: '4.0.0' },
  { code: 'vi', name: 'Vietnamese', version: '3.0.0' },
  { code: 'cy', name: 'Welsh', version: '2.0.0' },
  { code: 'fy', name: 'Western Frisian', version: '2.0.0' }
];

/**
The language of a code, or `null` for a code that is not listed.
*/
export function findSpellingLanguage(code: string): null | SpellingLanguage {
  return SPELLING_LANGUAGES.find((language) => language.code === code) ?? null;
}
