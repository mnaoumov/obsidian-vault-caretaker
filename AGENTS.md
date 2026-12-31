# AGENTS.md

This file provides guidance to AI coding agents working with code in this repository.

## Filing an issue (for AI agents and humans)

Open issues through the [issue forms](https://github.com/mnaoumov/obsidian-vault-caretaker/issues/new/choose), not as blank issues.

Filing from the CLI or the API (`gh issue create --body`, or an AI agent filing for you) skips the form, and `gh issue create --template` cannot load an issue form. In that case, open the matching form in [`.github/ISSUE_TEMPLATE/`](https://github.com/mnaoumov/obsidian-vault-caretaker/tree/HEAD/.github/ISSUE_TEMPLATE), copy every field as a `### <label>` heading in the form's order, and fill in each one. Always state the plugin version, the Obsidian version and your operating system.

## Topic Files: Read One Before the Work It Names

This file holds only what every edit here needs. The rest is in `docs/agents/`, which the documentation site does not include. When a line below matches your work, read its file before you start:

1. **`src/link-engine*.ts`, `link-model.ts`, `linkpath-resolver.ts`, `backlink-index.ts`, `broken-link-notice-component.ts`, `link-problem-verification.ts` or `rename-handler-batch-component.ts`, or a burst of changes made outside Obsidian**: [link-engine.md](docs/agents/link-engine.md)
2. **What is repaired without asking, `auto-repair*.ts`, the repair notice or its Undo**: [automatic-repairs.md](docs/agents/automatic-repairs.md)
3. **A quick fix, `problem-fixes.ts`, `broken-link-candidates.ts` or `fragment-candidates.ts`**: [quick-fixes.md](docs/agents/quick-fixes.md)
4. **A new check of any kind, a severity level, the `vaultCaretaker` property of a note, or `check-fix-mode.ts`, `check-fixer.ts` and `auto-fix-component.ts`**: [severity-and-fix-modes.md](docs/agents/severity-and-fix-modes.md)
5. **Continuous or on-demand checking, `check-run-mode.ts`, `vault-checker.ts`, `check-scope.ts`, a check command or the report note**: [check-modes.md](docs/agents/check-modes.md)
6. **A pass over the whole vault at the start, `startup-scan-scheduler.ts`, `syntax-result-cache.ts`, or a read that times out**: [startup-scans.md](docs/agents/startup-scans.md)
7. **Any change to a walk of the whole vault, or a run of the speed benchmark**: [speed-budget.md](docs/agents/speed-budget.md)
8. **`syntax-checks.ts`, `syntax-check-component.ts`, or how frontmatter, code, comments and links are parsed**: [syntax-checks.md](docs/agents/syntax-checks.md)
9. **`html-check-component.ts`, `html-resources.ts`, or the API of `Advanced Metadata Cache`**: [html-checks.md](docs/agents/html-checks.md)
10. **`frontmatter-schema*.ts`**: [frontmatter-schemas.md](docs/agents/frontmatter-schemas.md)
11. **`name-spelling*.ts`, `hunspell-dictionary.ts`, or the spelling dictionaries**: [name-spelling.md](docs/agents/name-spelling.md)
12. **`external-url*.ts`, `url-checker.ts` or the HTTP transports**: [web-addresses.md](docs/agents/web-addresses.md)
13. **Incompatible or colliding names, Unicode NFC, misplaced attachments, or missing community plugins**: [paths-and-attachments.md](docs/agents/paths-and-attachments.md)
14. **`problems-view.ts`, `missing-targets.ts`, `path-rule-cache.ts`, the **Ignore paths in Problems** setting, or `editor-problems.ts`**: [problems-view-and-editor.md](docs/agents/problems-view-and-editor.md)
15. **`readable-block-id*.ts` or `block-id-renamer.ts`**: [readable-block-ids.md](docs/agents/readable-block-ids.md)
16. **The old `vault-problems` listing and its data, or the import from `Consistent Attachments and Links`**: [former-name-and-import.md](docs/agents/former-name-and-import.md)
17. **An integration suite, a screenshot or the README film**: [tests-and-captures.md](docs/agents/tests-and-captures.md)
18. **A demo vault note, or the documentation site**: [docs-site.md](docs/agents/docs-site.md)
19. **A release**: [releases.md](docs/agents/releases.md)
20. **The README comparison, or whether another plugin already does something**: [prior-art.md](docs/agents/prior-art.md)

**New text goes into a topic file, never here.** A new topic gets a line above in the same commit. AI coding tools load this whole file into every session, so it stays under 40000 characters.

## Overview

`Vault Caretaker` is live analysis for a vault, in the way an IDE analyses code while it is typed. Today a broken link is found when somebody runs a vault check, often weeks after the edit that broke it, when nobody remembers the edit. This plugin finds it at the moment it breaks:

1. It keeps every link as an entity with two ends: the source position in a note and the target (a note, a heading, a block, an attachment).
2. After every change it compares the links before and after. A change that breaks either end is caught at once:
   1. When exactly one repair exists, it is applied at once, as a refactoring, and can be undone as one step.
   2. Otherwise the problem is reported at once, with the change that caused it.
3. A **Problems** view lists every current problem in the vault, grouped by note, with in-place quick fixes, like the problems panel of an IDE.
4. The editor underlines a problem where it is, with the same quick fixes on the underline.

A second family of checks covers syntax that silently changes meaning: frontmatter that does not parse as YAML, a quoted value that swallowed the lines after it, an unclosed link destination or code span, a stray comment opener.

## Current state

The repo was generated on 2026-11-01 with `create-obsidian-plugin` (preset `all-in-one`, desktop and mobile, the unofficial API subset, CodeMirror editor extensions). Its answers are in `.create-obsidian-plugin.json`.

## Rules that hold in every edit

The reasons and the measurements are in the topic file each rule links.

1. A scan of the whole vault goes through `StartupScanScheduler`, or gives the main thread back with `yieldToEventLoop`, never with a timer ([startup-scans.md](docs/agents/startup-scans.md)).
2. Never call `metadataCache.getFirstLinkpathDest` or `getBacklinksForFile` in a loop: `LinkpathResolver` and `src/backlink-index.ts` answer the same without the cost ([link-engine.md](docs/agents/link-engine.md)).
3. A change that makes a syntax check answer differently raises `SYNTAX_CHECK_VERSION` ([startup-scans.md](docs/agents/startup-scans.md)).
4. A new check needs its `ProblemCheck` id, its default level and a sample in `src/batch-coverage.test.ts` ([severity-and-fix-modes.md](docs/agents/severity-and-fix-modes.md), [quick-fixes.md](docs/agents/quick-fixes.md)).
5. The plugin never repeats what the rename and delete handlers already do ([automatic-repairs.md](docs/agents/automatic-repairs.md)).
6. Never push this code to `mnaoumov/obsidian-vault-problems`, and never make that repo a redirect to this one ([former-name-and-import.md](docs/agents/former-name-and-import.md)).
7. Every text describes `Consistent Attachments and Links` by what it does, never as replaced by this plugin ([former-name-and-import.md](docs/agents/former-name-and-import.md)).
8. A demo note opens on its H1. Its spelling words go in `cspell.json`, never in a comment above the H1 ([releases.md](docs/agents/releases.md)).
