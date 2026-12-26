# Vault Caretaker

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/mnaoumov) [![GitHub release](https://img.shields.io/github/v/release/mnaoumov/obsidian-vault-caretaker)](https://github.com/mnaoumov/obsidian-vault-caretaker/releases) [![Obsidian downloads](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json&query=%24%5B%27vault-caretaker%27%5D.downloads&label=Obsidian%20downloads)](https://community.obsidian.md/plugins/vault-caretaker) [![Minimum Obsidian version](https://img.shields.io/github/manifest-json/minAppVersion/mnaoumov/obsidian-vault-caretaker?label=Obsidian)](https://github.com/mnaoumov/obsidian-vault-caretaker/blob/main/manifest.json) [![CI](https://img.shields.io/github/actions/workflow/status/mnaoumov/obsidian-vault-caretaker/ci.yml?branch=main&label=CI)](https://github.com/mnaoumov/obsidian-vault-caretaker/actions/workflows/ci.yml) [![Coverage: 100%](https://img.shields.io/badge/coverage-100%25-brightgreen)](https://github.com/mnaoumov/obsidian-vault-caretaker)

Catches a broken link or broken properties (frontmatter) the moment they break, fixes what is unambiguous, and lists every vault problem in one view with quick fixes.

<!-- markdownlint-disable MD033 -->

<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/films/heading-repair.mp4"><picture><source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/mnaoumov/obsidian-vault-caretaker/HEAD/images/films/heading-repair.png"><img src="images/films/heading-repair.gif" alt="The Problems view lists a roadmap's broken links beside their underlines, quick fixes open at a missing heading, then a heading edited in the meeting notes takes the roadmap's link with it, and the notice's Undo puts it back" width="600"></picture></a>

<!-- markdownlint-enable MD033 -->

- Every broken link, embed, link in properties and reference link is found the moment it breaks, with the change that broke it.
- A heading or block id edited or moved takes its links with it, with one-step Undo.
- One Problems view and editor underlines, with quick fixes and Fix all unambiguous.
- Syntax that silently changes a note's meaning: frontmatter that does not parse, unclosed quotes, code fences and comments.
- Path, attachment, HTML, community plugin and web address checks, each with its own severity.

## Quick start

1. Install the plugin from [the official Community Plugins repository](https://community.obsidian.md/plugins/vault-caretaker) and enable it.
2. Run `Vault Caretaker: Open problems`, or select the checklist ribbon icon: the vault is checked at startup and the list stays live as you edit.

The documentation is an interactive demo vault, with buttons that break and repair links for you to watch. You can open it by:

1. [Browsing it online](https://mnaoumov.dev/obsidian-vault-caretaker/), with nothing installed.
2. Running the `Vault Caretaker: Open demo vault` command, on desktop.
3. Downloading `vault-caretaker-demo-vault.zip` from the [Releases](https://github.com/mnaoumov/obsidian-vault-caretaker/releases).

Coming from `Vault Problems` or `Consistent Attachments and Links`? Your settings carry over: see [Moving from other plugins](https://mnaoumov.dev/obsidian-vault-caretaker/guides/moving-from-other-plugins/).

## Feature tour

### Live links

Every link is kept with its two ends, the place in a note and the note, heading, block or attachment it points to. After every change the links are compared before and after, so a break is reported at once, with the rename, delete or edit that caused it.

More: [Live links](https://mnaoumov.dev/obsidian-vault-caretaker/guides/live-links/)

### Automatic repairs

A heading or block id edited in place, or a heading or block cut from one note and pasted into another, takes every link to it along: wikilinks, Markdown links, embeds, properties and reference definitions. A notice names what changed and offers one-step Undo.

<!-- markdownlint-disable MD033 -->

<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-desktop-3.png"><img src="images/screenshots/screenshot-desktop-3.png" alt="Edit a heading and its links follow, with one-step Undo" width="600"></a>

<!-- markdownlint-enable MD033 -->

Block ids are written from the block's own words, such as `^call-the-bank-about-the-loan` rather than Obsidian's random `^3f9a1c`, and an id is renamed with every link to it, one block at a time or from a reviewed list.

More: [Automatic repairs](https://mnaoumov.dev/obsidian-vault-caretaker/guides/automatic-repairs/), [Readable block ids](https://mnaoumov.dev/obsidian-vault-caretaker/guides/readable-block-ids/)

### Problems view and quick fixes

One live list of every problem in the vault, grouped by note, and the same problems underlined in the editor. Quick fixes pick the heading or note you meant, create it, or remove the link and keep its text; **Fix all unambiguous** applies every single-candidate fix after a preview, with one Undo.

<!-- markdownlint-disable MD033 -->

<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-desktop-2.png"><img src="images/screenshots/screenshot-desktop-2.png" alt="Quick fixes: pick the heading you meant, create it, or unlink" width="600"></a>

<!-- markdownlint-enable MD033 -->

More: [Problems](https://mnaoumov.dev/obsidian-vault-caretaker/guides/problems/)

### Syntax, property and HTML checks

Frontmatter that does not parse, repeats a key, swallowed its properties or holds a bare wikilink, and an unclosed link, code span, code block or `%%` comment. Properties that break a JSON Schema file you keep in the vault, such as a note with no `title`. With `Advanced Metadata Cache` installed, HTML tags that Obsidian's sanitizer changes or removes are listed too, and so are images and media whose `src` points at a missing vault file.

More: [Syntax checks](https://mnaoumov.dev/obsidian-vault-caretaker/guides/syntax-checks/), [Property schemas](https://mnaoumov.dev/obsidian-vault-caretaker/guides/property-schemas/), [HTML problems](https://mnaoumov.dev/obsidian-vault-caretaker/guides/html-problems/)

### Name, attachment and web address checks

File and folder names a platform the vault syncs to cannot store, attachments kept outside their note's attachment folder, enabled community plugins that are not installed, and, when you turn it on, websites your notes link to that no longer open. Also when you turn it on, spelling mistakes in the names of notes and folders, in several languages at once, with a rename that takes the links along: on 2026-12-26 no other community plugin checked the spelling of names.

More: [Path and attachment checks](https://mnaoumov.dev/obsidian-vault-caretaker/guides/path-and-attachment-checks/), [Spelling in names](https://mnaoumov.dev/obsidian-vault-caretaker/guides/spelling-in-names/), [Web addresses](https://mnaoumov.dev/obsidian-vault-caretaker/guides/web-addresses/)

## Documentation

- [Documentation](https://mnaoumov.dev/obsidian-vault-caretaker/): the demo vault as a website, one guide per feature.
- [Check modes](https://mnaoumov.dev/obsidian-vault-caretaker/guides/check-modes/): check continuously or on demand, one file, one folder or the vault, and export a report note.
- [Severity and fix modes](https://mnaoumov.dev/obsidian-vault-caretaker/guides/severity-and-fix-modes/): each check's level, per path and per note, and checks that fix their own problems.
- [Community plugin check](https://mnaoumov.dev/obsidian-vault-caretaker/guides/community-plugin-check/): enabled plugin ids with no installed plugin.
- [Web addresses](https://mnaoumov.dev/obsidian-vault-caretaker/guides/web-addresses/#network-use): what the web address check sends, and to whom.
- [Spelling in names](https://mnaoumov.dev/obsidian-vault-caretaker/guides/spelling-in-names/#dictionaries-and-network-use): which dictionaries the spelling check downloads, and from where.
- [Moving from other plugins](https://mnaoumov.dev/obsidian-vault-caretaker/guides/moving-from-other-plugins/): settings imported from `Vault Problems` and `Consistent Attachments and Links`.
- [Parity with `Consistent Attachments and Links`](https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/docs/consistent-attachments-and-links-parity.md): each of its commands and settings, mapped here.
- [Debugging](https://mnaoumov.dev/obsidian-lib/guides/debugging/): debug messages for this plugin (id: `vault-caretaker`) are hidden by default.
- [Changelog](https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/CHANGELOG.md)
- [Contributing](https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/CONTRIBUTING.md)
- [Beta versions](https://github.com/mnaoumov/obsidian-vault-caretaker/releases): install the latest beta with [BRAT](https://community.obsidian.md/plugins/obsidian42-brat), by clicking [Install via BRAT](https://intradeus.github.io/http-protocol-redirector?r=obsidian://brat?plugin=https://github.com/mnaoumov/obsidian-vault-caretaker).

## See also

[My other Obsidian resources](https://mnaoumov.dev/obsidian/)

| Plugin | Features | How `Vault Caretaker` differs |
| --- | --- | --- |
| [`BlueProof`](https://community.obsidian.md/plugins/blueproof) | Checks spelling and grammar in many languages as the user types, with style suggestions on request | Complements `BlueProof`, a neighbor, not a rival: it checks the text of a note, while `Vault Caretaker` checks the names of notes and folders |
| [`Broken Heading Links`](https://community.obsidian.md/plugins/broken-heading-links) | On-demand scan for heading and block links that no longer resolve; suggests the closest heading; Fix and Fix all | Same goal as `Broken Heading Links` for headings and blocks; live instead of on demand; ties each break to its cause; repairs heading edits and moves automatically; Fix all unambiguous with a preview and one Undo; adds missing notes, properties and syntax |
| [`Broken Link Cleaner`](https://community.obsidian.md/plugins/broken-link-cleaner) | On-demand scan for broken wikilinks; closest-note suggestion with a confidence threshold; removes selected links in bulk | Same goal as `Broken Link Cleaner`; live instead of on demand; adds headings, blocks, Markdown links and links in properties, causes and one-step Undo; no bulk removal |
| [`Broken Links`](https://community.obsidian.md/plugins/broken-links) | Lists links to notes that do not exist | Same goal as `Broken Links`; adds headings, blocks, embeds, properties and reference links; ties each break to its cause; quick fixes |
| [`Cairn Vault Linter`](https://community.obsidian.md/plugins/cairn-vault-linter) | Offline vault health report: broken links, duplicate references, block ids, dangling stubs | Same goal as `Cairn Vault Linter`; live instead of a report; repairs unambiguous breaks; quick fixes |
| [`Consistent Attachments and Links`](https://community.obsidian.md/plugins/consistent-attachments-and-links) (maintained by me) | Moves attachments with notes; batch consistency check; broken-links view | Covers every category of its consistency report live (broken links, path compatibility, misplaced attachments), from the same shared library, including the Unicode-normalization check and name collisions; adds editor underlines, heading and block repairs, syntax checks |
| [`Dangling links`](https://community.obsidian.md/plugins/obsidian-dangling-links) | Sidebar of links that point at nothing | Same goal as `Dangling links`; adds headings, blocks and properties; the cause of each break; quick fixes; automatic repairs |
| [`Dangling links with replace`](https://community.obsidian.md/plugins/dangling-links-with-replace) | Lists dangling links in the vault and replaces them | Same goal as `Dangling links with replace`; adds headings, blocks and properties, the cause of each break, automatic repairs and editor underlines |
| [`Find orphaned files and broken links`](https://community.obsidian.md/plugins/find-unlinked-files) | Lists files with no backlinks and links to missing files, on demand | Same goal as `Find orphaned files and broken links` for broken links; live instead of on demand; adds headings, blocks, causes and repairs; omits orphaned files |
| [`Format Automatically with Prettier`](https://community.obsidian.md/plugins/prettier-format) | Formats the current note with `Prettier`, on save or by command, with the editor's tab settings | Complements `Format Automatically with Prettier`, a neighbor, not a rival: it restyles a note's Markdown, while `Vault Caretaker` finds and repairs broken links, attachments and syntax across the vault, live, and changes no style |
| [`Formiqo`](https://community.obsidian.md/plugins/formiqo) | Repairs malformed Markdown as it is pasted (tables, checkboxes, unclosed fences); formatting commands; a cleaner Reading View | Complements `Formiqo`, a neighbor, not a rival: it repairs text as it is pasted, while `Vault Caretaker` reports meaning-changing syntax, broken links and attachments in notes already written, across the vault, live |
| [`Frontmatter Link Repair`](https://community.obsidian.md/plugins/frontmatter-link-repair) | Finds unquoted wikilinks in properties and quotes them, with a preview and a restore copy | Same goal as `Frontmatter Link Repair` for bare wikilinks: reports each one live, in every key, and quotes it as a quick fix or with Fix all unambiguous, with one Undo; also reports YAML that does not parse and closes an unterminated quote |
| [`Gentle Speller`](https://community.obsidian.md/plugins/gentle-speller) | Corrects Russian, English and Ukrainian spelling in a note with the `Yandex Speller` service | Complements `Gentle Speller`, a neighbor, not a rival: it checks the text of a note, while `Vault Caretaker` checks the names of notes and folders, with dictionaries kept on the device |
| [`Heading Link Sync`](https://community.obsidian.md/plugins/heading-link-sync) | Updates heading wikilinks when a heading is retyped, with Undo; link counts beside headings and block ids | Same goal as `Heading Link Sync` for heading edits; adds block id edits, Markdown and reference links, heading and block moves between notes, and reports what it cannot repair; no link counts |
| [`Hunspell Spellchecker`](https://community.obsidian.md/plugins/hunspell-spellchecker) | Offline spell check of a note with the user's own Hunspell dictionary files | Complements `Hunspell Spellchecker`, a neighbor, not a rival: it checks the text of a note, while `Vault Caretaker` checks the names of notes and folders, with the same kind of dictionaries |
| [`Image Relinker`](https://community.obsidian.md/plugins/image-relinker) | Repairs broken image embeds in a note or folder by a unique file name in a chosen attachment folder, after a preview | Covers part of `Image Relinker`: offers a same-name file as a quick fix for any broken link; live; no folder-wide batch |
| [`LanguageTool Integration`](https://community.obsidian.md/plugins/obsidian-languagetool-plugin) | Grammar and spell check of a note with `LanguageTool` | Complements `LanguageTool Integration`, a neighbor, not a rival: it checks the text of a note, while `Vault Caretaker` checks the names of notes and folders |
| [`Link Doctor`](https://community.obsidian.md/plugins/link-doctor) | Side panel and dashboard of broken links, headings, blocks and embeds; empty notes; no fixes by design | Same goal as `Link Doctor`; adds the change that caused each break, automatic repairs, quick fixes, editor underlines, syntax checks |
| [`Link Integrity`](https://community.obsidian.md/plugins/link-integrity) | Continuously finds broken internal links and isolated files; no edits | Same goal as `Link Integrity`; adds headings, blocks and properties, causes, automatic repairs and quick fixes; omits isolated files |
| [`Linter`](https://community.obsidian.md/plugins/obsidian-linter) | Rewrites a note's formatting by rules: YAML properties, headings, spacing, lists, footnotes, custom regex rules; on save or by command | Complements `Linter`, a neighbor, not a rival: it rewrites a note's formatting by rules, while `Vault Caretaker` finds and repairs broken links, attachments and meaning-changing syntax across the vault, live, and changes no style |
| [`Markdown prettifier`](https://community.obsidian.md/plugins/markdown-prettifier) | Reformats a note's Markdown (lists, headings, properties) by command | Complements `Markdown prettifier`, a neighbor, not a rival: it reformats one note, while `Vault Caretaker` finds and repairs broken links, attachments and syntax across the vault, live, and changes no style |
| [`Markdownlint`](https://community.obsidian.md/plugins/markdownlint) | `markdownlint` style rules in the editor | Different rule set from `Markdownlint`: links and meaning-changing syntax rather than style |
| [`Note Schemas`](https://community.obsidian.md/plugins/note-schemas) | Property validation against typed schemas; autocomplete; autofix | Overlaps with `Note Schemas` on property validation: `Vault Caretaker` holds properties to standard JSON Schema files kept in the vault and lists what breaks them beside its other problems, with no autocomplete or autofix; adds frontmatter that does not parse at all, links and syntax |
| [`Offline Custom Linter`](https://community.obsidian.md/plugins/offline-custom-linter) | Checks and fixes typos, formatting and style as the user types, by regex and dictionary rules the user writes; offline, mobile too | Complements `Offline Custom Linter`, a neighbor, not a rival: its rules are about the text the user writes, while `Vault Caretaker`'s checks are about links, attachments and syntax that changes meaning |
| [`Orbital`](https://community.obsidian.md/plugins/orbital) | Sidebar of note relations; fixes dangling links in bulk; recent files | Narrower than `Orbital`: problems only; adds headings, blocks, causes, automatic repairs, syntax checks |
| [`Persistent Links`](https://community.obsidian.md/plugins/persistent-links) | Repairs heading and block links when a heading or block is moved between notes; wikilinks only | Same goal as `Persistent Links` for moves; adds Markdown links, links in properties and reference links, heading edits in place, one-step Undo, and reports what it cannot repair |
| [`Prettier`](https://community.obsidian.md/plugins/prettier) | Formats notes and their embedded code blocks with `Prettier`; a per-note switch in properties | Complements `Prettier`, a neighbor, not a rival: it restyles a note's Markdown and code, while `Vault Caretaker` finds and repairs broken links, attachments and syntax across the vault, live, and changes no style |
| [`Prettier Format`](https://community.obsidian.md/plugins/obsidian-plugin-prettier) | Formats a note or a selection with `Prettier`, on save or by command | Complements `Prettier Format`, a neighbor, not a rival: it restyles a note's Markdown, while `Vault Caretaker` finds and repairs broken links, attachments and syntax across the vault, live, and changes no style |
| [`prosefix`](https://community.obsidian.md/plugins/prosefix) | Fixes spelling, style, typos and punctuation in notes, and asks about what it cannot decide | Complements `prosefix`, a neighbor, not a rival: it fixes the text of notes, while `Vault Caretaker` checks the names of notes and folders |
| [`rumdl`](https://community.obsidian.md/plugins/rumdl) | Markdown lint with the `rumdl` linter | Different rule set from `rumdl`: links and meaning-changing syntax rather than style |
| [`Safe Filename Linter`](https://community.obsidian.md/plugins/safe-filename-linter) | Renames files whose names hold troublesome or platform-invalid characters, on command or automatically on create | Overlaps `Safe Filename Linter` on file names: reports names a chosen platform cannot store, with a rename quick fix and Undo; never renames on its own |
| [`Structured Context`](https://community.obsidian.md/plugins/structured-context) | Validates notes against structured-context schemas, with inline editor diagnostics | Overlaps with `Structured Context` on schemas only: `Vault Caretaker` holds properties to standard JSON Schema files, in its Problems view rather than inline; adds links and syntax |
| [`Vault Doctor`](https://community.obsidian.md/plugins/vault-doctor) | Nine-category health scan: broken note and image links, unreferenced attachments, empty files and folders, duplicates; image compression | Narrower than `Vault Doctor`: links and syntax only; live instead of a scan; causes, automatic repairs, quick fixes; mobile too |
| [`Vault Health Report`](https://community.obsidian.md/plugins/vault-health-report) | Report of property drift: lookalike names, near-duplicate values, mixed types and date formats, rare names | Different rule set from `Vault Health Report`: frontmatter that does not parse, rather than drift between notes |
| [`Vault Inspector`](https://community.obsidian.md/plugins/vault-inspector) | Vault scan for broken links, orphan attachments, duplicates, properties, unused tags, large files | Narrower than `Vault Inspector`: links and syntax only; live instead of a scan; causes, automatic repairs, quick fixes |
| [`Vault Link Check`](https://community.obsidian.md/plugins/vault-link-check) | Scans for broken internal links; near-miss names versus planned notes | Same goal as `Vault Link Check`; live instead of a scan; adds headings, blocks, causes and automatic repairs |
| [`Vault Plus`](https://community.obsidian.md/plugins/vault-plus) | Vault health dashboard: orphans, broken links, empty notes, duplicates, unused tags; one-click fixes | Narrower than `Vault Plus`: links and syntax only; live instead of a dashboard; ties each break to its cause; automatic repairs |
| [`VCoder IDE`](https://community.obsidian.md/plugins/vcoder-ide) | Serves a note's diagnostics (unresolved links, missing headings and blocks, property names, unclosed fences) to the `vcoder` CLI agent | Same diagnostics goal as `VCoder IDE`, shown to the user in a view and the editor rather than to an agent; adds causes, repairs and quick fixes |
| [`Write Good`](https://community.obsidian.md/plugins/write-good) | Inline suggestions for English prose: passive voice, weasel words, repeated words | Complements `Write Good`, a neighbor, not a rival: it checks prose style, while `Vault Caretaker` checks links, attachments and syntax that changes meaning |

Last searched for similar plugins on 2026-12-26.

## Support

<!-- markdownlint-disable MD033 -->

<a href="https://www.buymeacoffee.com/mnaoumov" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="60" width="217"></a>

<!-- markdownlint-enable MD033 -->

### Filing an issue (for AI agents and humans)

Open issues through the [issue forms](https://github.com/mnaoumov/obsidian-vault-caretaker/issues/new/choose), not as blank issues.

To report a bug from inside Obsidian, run the `Vault Caretaker: Report a bug` command. It opens the bug form with the plugin version, the Obsidian version and your operating system already filled in. `Vault Caretaker: Request a feature` opens the feature request form with the plugin version filled in, and `Vault Caretaker: Start a discussion` opens a new question in the repository's Discussions.

Filing from the CLI or the API (`gh issue create --body`, or an AI agent filing for you) skips the form, and `gh issue create --template` cannot load an issue form. In that case, open the matching form in [`.github/ISSUE_TEMPLATE/`](https://github.com/mnaoumov/obsidian-vault-caretaker/tree/HEAD/.github/ISSUE_TEMPLATE), copy every field as a `### <label>` heading in the form's order, and fill in each one. Always state the plugin version, the Obsidian version and your operating system.

## License

© [Michael Naumov](https://github.com/mnaoumov/)
