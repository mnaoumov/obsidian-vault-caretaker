import type { MarkdownlintCli2ConfigurationSchema } from '@mnaoumov/typescript-dev-toolkit/linters/markdownlint-types/@types/markdownlint-cli2-config-schema';

import { obsidianMarkdownlintCli2Config } from '@mnaoumov/obsidian-dev-toolkit/linters/markdownlint-cli2-config';

export const config: MarkdownlintCli2ConfigurationSchema = {
  ...obsidianMarkdownlintCli2Config,
  config: {
    ...obsidianMarkdownlintCli2Config.config,
    // Turned on here, against the shared default of off: every paragraph in this repo's markdown is one
    // physical line, and this is what stops hard wrapping from coming back. The key has to live inside
    // `config` - the spread above replaces the whole object, so a key beside it would be silently ignored.
    'no-soft-break-in-paragraph': true,
    // The syntax checks are about the raw YAML block, so "frontmatter that does not parse" keeps the storage word.
    // "properties (frontmatter)" is the README one-line, which mirrors the manifest description, where both words keep
    // the plugin findable under either.
    'no-user-facing-frontmatter': {
      allowedPhrases: ['frontmatter that does not parse', 'properties (frontmatter)']
    }
  }
};
