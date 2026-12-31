# Prior art

## Prior art

Searched on 2026-11-01: the community registry (9801 plugins) for the vocabulary of broken, dangling, orphaned and unresolved links, link checks, link repair, vault health, lint, diagnostics, problems, validation and refactoring, plus each candidate's README.

1. **Reporters** list broken links on demand or on a refresh timer, in a side panel or a dashboard: `Link Doctor` (`link-doctor`; notes, headings, blocks, embeds; no fixes by design), `Link Integrity` (`link-integrity`; continuous refresh, no edits), `Vault Inspector` (`vault-inspector`; a scan with severity levels and link removal), `Vault Plus` (`vault-plus`; a health dashboard with one-click fixes), `Dangling links` (`obsidian-dangling-links`), `Broken Links` (`broken-links`), `Vault Link Check` (`vault-link-check`; near-miss names), `Cairn Vault Linter` (`cairn-vault-linter`).
2. **Repairers of one move:** `Persistent Links` (`persistent-links`) rewrites heading and block links when a heading or block is cut and pasted to another note, for wikilinks only, and has had no commit since 2023.
3. **In-editor diagnostics** exist for other rule sets: `Markdownlint` (`markdownlint`) and `rumdl` (`rumdl`) for markdown style, `Structured Context` (`structured-context`) and `Note Schemas` (`note-schemas`) for frontmatter against a schema.
4. `Consistent Attachments and Links` (`consistent-attachments-and-links`) keeps attachments with their notes and links in one format, and reports the vault's consistency on demand.

**What this plugin does that none of them does:** it ties a problem to the change that caused it, at the moment of the change, repairs it when the repair is unambiguous, and keeps one live list of link and syntax problems with quick fixes, both in a view and as underlines in the editor. Every reporter above answers "what is broken now?"; none answers "what did I just break?".

The README `## See also` table supersedes this prior-art list as the maintained comparison.
