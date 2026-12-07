# Vault Caretaker

[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?logo=buy-me-a-coffee&logoColor=black)](https://www.buymeacoffee.com/mnaoumov) [![GitHub release](https://img.shields.io/github/v/release/mnaoumov/obsidian-vault-caretaker)](https://github.com/mnaoumov/obsidian-vault-caretaker/releases) [![Obsidian downloads](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fobsidianmd%2Fobsidian-releases%2Fmaster%2Fcommunity-plugin-stats.json&query=%24%5B%27vault-caretaker%27%5D.downloads&label=Obsidian%20downloads)](https://community.obsidian.md/plugins/vault-caretaker) [![Minimum Obsidian version](https://img.shields.io/github/manifest-json/minAppVersion/mnaoumov/obsidian-vault-caretaker?label=Obsidian)](https://github.com/mnaoumov/obsidian-vault-caretaker/blob/main/manifest.json) [![CI](https://img.shields.io/github/actions/workflow/status/mnaoumov/obsidian-vault-caretaker/ci.yml?branch=main&label=CI)](https://github.com/mnaoumov/obsidian-vault-caretaker/actions/workflows/ci.yml) [![Coverage: 100%](https://img.shields.io/badge/coverage-100%25-brightgreen)](https://github.com/mnaoumov/obsidian-vault-caretaker)

Catches a broken link or broken properties (frontmatter) the moment they break, fixes what is unambiguous, and lists every vault problem in one view with quick fixes.

Today a broken link is usually found weeks after the edit that broke it, when nobody remembers the edit. `Vault Caretaker` analyses the vault live, the way an IDE analyses code while it is typed: it compares the links before and after every change, repairs a break at once when exactly one repair exists, and otherwise reports it with the change that caused it.

<!-- markdownlint-disable MD033 -->

<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-desktop-1.png"><img src="images/screenshots/screenshot-desktop-1.png" alt="Every broken link and syntax problem in one live list" width="600"></a>

<details>
<summary>More screenshots</summary>
<div>
<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-desktop-2.png"><img src="images/screenshots/screenshot-desktop-2.png" alt="Quick fixes: pick the heading you meant, create it, or unlink" width="600"></a>
<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-desktop-3.png"><img src="images/screenshots/screenshot-desktop-3.png" alt="Edit a heading and its links follow, with one-step Undo" width="600"></a>
<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-desktop-4.png"><img src="images/screenshots/screenshot-desktop-4.png" alt="Broken frontmatter and unclosed comments are caught too" width="600"></a>
<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-mobile-1.png"><img src="images/screenshots/screenshot-mobile-1.png" alt="Every broken link and syntax problem in one live list" width="270"></a>
<a href="https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/images/screenshots/screenshot-mobile-2.png"><img src="images/screenshots/screenshot-mobile-2.png" alt="Quick fixes: pick the right heading, create it, or unlink" width="270"></a>
</div>
</details>

<!-- markdownlint-enable MD033 -->

## Demo vault

**The documentation is a demo vault.** Every feature has a note that explains what it does and why you would want it, with a button you can press to watch it happen.

**[Start reading here](<./demo-vault/00 Start.md>)** — it is plain markdown, so it works on `GitHub` with nothing installed.

A copy of the vault ships with every release. You can access it via any of the following:

1. Running the `Vault Caretaker: Open demo vault` command, on desktop. The command is not available on mobile, so use the next option there.
2. Downloading `vault-caretaker-demo-vault.zip` from the [Releases](https://github.com/mnaoumov/obsidian-vault-caretaker/releases). It unzips into a single `vault-caretaker-demo-vault-<version>` folder.
3. Browsing its source in [`demo-vault/`](./demo-vault/README.md) in this repository.

## What it does

1. **Live link analysis.** Every link, embed, frontmatter link and reference-style link is kept with its two ends. After every change the links are compared before and after, so a break is tied to the rename, delete or edit that caused it. See [Live links](<./demo-vault/01 Live links.md>).
2. **Automatic repairs.** A heading or block id edited in place, or a heading or block cut from one note and pasted into another, takes its links with it. Each repair shows a notice with a one-step **Undo**. See [Automatic repairs](<./demo-vault/02 Automatic repairs.md>).
3. **Problems view.** One live list of every problem in the vault, grouped by note, with quick fixes. See [Problems](<./demo-vault/03 Problems.md>).
4. **Editor problems.** The same problems underlined where they are, with the same quick fixes on hover and at the cursor.
5. **Syntax checks.** Frontmatter that does not parse, parses with a warning (such as a value opening with `!`, read as a tag), repeats a key, swallowed its properties or holds a bare wikilink, an unclosed link destination, code span, code block or `%%` comment, and a repeated reference definition. See [Syntax checks](<./demo-vault/04 Syntax checks.md>).
6. **HTML problems.** Tags that Obsidian's sanitizer changes or removes, with `Advanced Metadata Cache` installed. See [HTML problems](<./demo-vault/05 HTML problems.md>).
7. **Path and attachment checks.** A file or folder name that a platform the vault syncs to cannot store, and a link to an attachment kept outside the note's attachment folder. See [Path and attachment checks](<./demo-vault/06 Path and attachment checks.md>).
8. **Check modes.** Check continuously, or only when you ask: one file, one folder or the entire vault, with a report note to export. See [Check modes](<./demo-vault/07 Check modes.md>).
9. **Community plugin check.** A community plugin id that is enabled but not installed, which Obsidian skips silently. See [Community plugin check](#community-plugin-check).
10. **Web address check.** Off by default. When you run a check, it asks each website your notes link to whether the page still opens, and says why when it cannot tell: the page is gone, it moved, the site wants a sign-in, or the site did not answer. See [Web address check](#web-address-check).

## Check modes and commands

The **Check mode** setting decides when the vault is checked:

1. **Continuous** (the default) checks every change as you work, after one scan at startup.
2. **On demand** checks nothing until you ask. After a check, only the listed problems are kept up to date, so a fixed one disappears and a big vault pays nothing in between. Automatic repairs and break notices are off in this mode.

In continuous mode, each group of checks has its own **Run** setting, continuous or on demand: links, syntax, HTML, file and folder names, misplaced attachments, and community plugins. Set a costly group to on demand to keep the rest live. Misplaced attachments are judged from the links, so they run on demand while links do. A group whose checks are all set to **Off** cannot be changed.

Each check runs every rule and opens the Problems view narrowed to what was checked. In continuous mode the same commands force a re-check.

1. **The current file**: `Vault Caretaker: Check current file`, or **Check for problems** in the file and editor menus.
2. **A folder with everything under it**: `Vault Caretaker: Check current folder`, `Vault Caretaker: Check folder...`, or **Check for problems** in the folder menu.
3. **The entire vault**: `Vault Caretaker: Check entire vault`.
4. **The entire vault, errors only**: `Vault Caretaker: Check entire vault for errors, stopping at the first`. It checks one note at a time, stops at the first problem whose level is **Error**, and opens it. Warnings and lower levels do not stop it, and web addresses are not checked.

`Vault Caretaker: Export problems to a note`, and the **Export** button of the Problems view, write the shown problems to the **Report note**. Each section lists up to 1,000 problems and counts the rest. An export replaces an earlier report, never a note you wrote.

The settings tab groups the menu commands in a submenu, or shows and hides each of them.

## Severity

Every check has its own level in settings, under **Severity**, like an `ESLint` rule:

1. **Error**: the vault is broken here, such as a link to a missing note or frontmatter that does not parse.
2. **Warning**: likely wrong and worth fixing soon, such as a misplaced attachment or a repeated reference definition.
3. **Info**: a fact worth knowing, not a problem to fix.
4. **Suggestion**: an improvement you may take or leave. It is shown faintly, with a dotted underline, as `VS Code` shows a hint.
5. **Off**: the check reports nothing. The HTML check and the misplaced-attachment check then do not run at all, so they cost nothing.

Each check starts at the level it always had: breaks are errors; misplaced attachments, HTML problems, enabled plugins that are not installed, repeated reference definitions and frontmatter values read other than written are warnings. A link that breaks under a check set to **Off** raises no notice. Web addresses keep one level per answer, described under [Web address check](#web-address-check).

**Severity overrides** set a different level for some paths, like `ESLint`'s `overrides`. Write one rule per line: a path, folder or glob, a colon, then `check=level` entries separated by commas:

```text
Templates/**: broken-link=off, broken-fragment=off
Archive: *=info
Archive/Current: *=error, html=warning
Clippings: external-url=off
```

1. The path is matched like **Ignore paths in Problems**: a folder covers everything under it, `*` is part of a name, `**` any folders and `?` one character. For a link or syntax problem, it is the note the problem is in.
2. Each check's id is shown under its level in settings, such as `broken-link` or `misplaced-attachment`. `external-url` covers every web address answer, and `*` covers every check.
3. A level is `error`, `warning`, `info`, `suggestion` or `off`, in any letter case.
4. A later line wins over an earlier one, and in one line a named check wins over `*`. In the example, a broken link in `Archive/Current` is an error, an HTML problem there is a warning, and everything else in `Archive` is info.
5. A check set to **Off** still runs while an override turns it on for some paths.

A note can set levels for its own problems with the `vault-caretaker-severity` property, as an `eslint-disable` comment does for one file. It wins over the settings and the override lines:

```yaml
---
vault-caretaker-severity:
  - broken-link=off
  - "*=info"
---
```

1. The value is a level alone (`off` covers every check in the note), entries in one text (`broken-link=off, html=info`), a list with one entry per item, which the Properties panel edits, or a mapping (`{ broken-link: off }`). Quote `*` in YAML.
2. In the note, a named check wins over `*`.
3. A value that does not parse is reported in the note as **Severity property that does not parse**, and the note then takes the levels from the settings.
4. The HTML and misplaced-attachment checks do not run at all while they are **Off** in settings and no override line turns them on, so a note property cannot turn them on.

## Problems view

Run `Vault Caretaker: Open problems` or select the checklist ribbon icon. The side panel lists unresolved links, syntax problems and HTML problems by note, with their location and the change that broke them when known. Click a problem to open its source, or choose **Quick fixes** to select a replacement, create a note or heading, restore a block id, or remove the link while keeping its caption. Related links to a renamed endpoint can be updated together. Every applied fix offers **Undo** and refuses to overwrite later edits.

Each note is one collapsible group headed by its problem count. A note with more than 10 problems starts collapsed, so one noisy note does not push the rest off screen. **Expand all** and **Collapse all** act on every group. Switch **Group by file** to **Group by kind** to see all broken links, embeds, syntax problems and so on together, each row naming its note. Large results are shown 100 groups, and 100 rows per group, at a time, with a **Show more** button, so the panel stays responsive on a vault with tens of thousands of problems.

**Fix all unambiguous** applies, in one step, the one quick fix of every problem the filters show that has exactly one: a link to a missing note with a single candidate stronger than a similar name (a rename, an alias, a title, a case change, a renamed folder, the same name elsewhere), a link to a missing heading or block whose note has exactly one close match, and a frontmatter quote left open. It acts on every shown problem, including collapsed groups and pages not yet shown. A preview lists each fix first, and one **Undo** reverts every note it changed. Problems with several candidates, renames and attachment moves are left for you to choose.

A link to a note or file that does not exist is labelled one of two ways:

1. **Near miss**: a file the link probably meant exists. Its name may be a typo away (`Meeting nots` for `Meeting notes`), differ only in letter case, or match an alias, a title, or the same name in another folder. **Quick fixes** lists those files.
2. **Planned note**: nothing in the vault is close, so it is most likely a note you have not written yet.

Turn on **Hide planned notes** to keep only the links that are probably broken. This is useful in a vault that holds many intentional links to notes still to be written.

Use the kind, severity and folder filters to narrow the list. **Ignore paths in Problems** in settings accepts one path, folder or glob per line: `Archive`, `**/Drafts/**`, or `Private/*.md`. These filters affect the panel. Reference-style unlinking is unavailable in notes containing `%%` comments; replacement targets remain available.

### Fix modes

The checks whose problems **Fix all unambiguous** can fix also have a **Fix** setting, shown under their severity. These are links to a missing note, links to a missing heading or block, a frontmatter value that does not parse or that YAML reads differently from how it is written, an unclosed code fence, an unquoted link in frontmatter, and an unterminated quote.

1. **Report only** (the default): the problem is listed, and you fix it yourself.
2. **Fix automatically**: in continuous mode, the one quick fix is applied as soon as the problem is found. A check command applies it at the end of the check. A notice names each change and offers **Undo**.
3. **Fix after confirming**: the same fixes, but a preview lists them first and nothing changes until you confirm.

Only a problem with exactly one fix is ever changed, and the same rules as **Fix all unambiguous** decide which problems qualify. A problem with several candidates stays listed for you to choose. A note is left alone while you type in it, and is fixed once you switch to another tab. A problem that has no single fix is tried once, not on every keystroke. The setting is disabled while its check is **Off**.

## Editor problems

Problems with a known source range are underlined in the editor: a wavy line for an error or a warning, a dotted one for info or a suggestion. Hover over an underline and choose **Quick fixes**, or place the cursor inside the link and run `Vault Caretaker: Quick fixes at cursor`. These use the same repairs and Undo as the Problems view. Underlines clear while edits await fresh metadata. Frontmatter links remain in the panel because Obsidian does not supply their exact text ranges.

## Syntax checks

Some mistakes change what a note means without any visible error, so they are reported as problems too:

1. A quoted frontmatter value whose closing quote is missing, so it swallows the property lines after it and Obsidian drops the note's properties. Its quick fix closes the quote at the end of the line.
2. Frontmatter that does not parse as YAML, reported at the line of the error. When the value opens with a character YAML reserves (`@`, `%` or a backtick), its quick fix wraps the value in double quotes.
3. A link destination with no closing `)`, which shows as plain text.
4. A code span with no closing backticks in its paragraph.
5. A `%%` comment opener with no closer, which hides the rest of the note.
6. A code block fence (```` ``` ```` or `~~~`) with no closing fence, which turns the rest of the note into code and hides its links and headings. Its quick fix adds the matching closing fence at the end of the note.
7. A frontmatter key that appears twice, reported at its second occurrence. Obsidian then rejects the whole frontmatter, so none of the note's properties apply.
8. A reference definition (`[label]: destination`) whose label an earlier definition already uses, compared without case. Obsidian uses the first one and ignores this one, so it is reported as a warning.
9. A frontmatter value or list item written as a bare wikilink, such as `related: [[Note]]`. YAML reads it as a list inside a list, so Obsidian does not take it as a link. Its quick fix wraps the link in double quotes.
10. Frontmatter that parses with a YAML warning, which Obsidian only prints to its developer console. The common one is an unquoted value that opens with `!`, such as `title: !2021-02-05 Note`: YAML reads `!2021-02-05` as a tag and drops it, so the title becomes `Note`. It is reported as a warning, and its quick fix wraps the tag and the value in double quotes.

They appear in the Problems view under the **syntax** kind and as editor underlines. Fenced code blocks and code spans are skipped.

## HTML problems

Obsidian renders a note's HTML through its own sanitizer, so a tag it does not know, or one it changes or removes, such as `<script>`, renders differently from what the source says. These tags are listed as **Warning** rows under the **html** kind and underlined in the editor.

They come from the shared HTML index of [`Advanced Metadata Cache`](https://github.com/mnaoumov/obsidian-advanced-metadata-cache), 2.5.0 or later, with its opt-in **HTML module** turned on. That plugin keeps one persisted index of each note's HTML and judges every tag with Obsidian's own sanitizer, so this plugin never parses notes for HTML itself and an unchanged note is not read again. Without it, or with the module off, the Problems view says that HTML is not checked. Code spans and code blocks are skipped; a custom element such as `<alpha-widget>` is not called unknown, but is reported when the sanitizer drops it.

There is no quick fix: a tag is found by a lexical scan, so an unusual Markdown construct can produce a false candidate, and deleting markup on one could lose content.

## Path and attachment checks

1. **Path compatibility.** Every file and folder name is checked against the naming rules of the platforms you turn on in settings: forbidden characters, reserved names, trailing dots and spaces, and name and path lengths, counted with the **Longest vault folder path** you give. Only the platform you are running on is on by default. The quick fix renames the file or folder to a name every enabled platform accepts, putting the **Forbidden character replacement** in place of each forbidden character. Obsidian updates the links to it. Names of one folder that differ only in letter case are reported for each case-insensitive platform you turn on, and left for you to resolve. With **Unicode name form** on (the default), a name stored on disk in a Unicode form other than NFC is reported too; its quick fix stores the name in NFC on disk without renaming it in the vault, so no link changes.
2. **Misplaced attachments.** A link or embed to an attachment that sits outside the attachment folder the linking note is configured to use, including folders that `Custom Attachment Location` sets. The **Misplaced attachments** setting reports every such link, only links to an attachment that no linking note holds in its own folder, or none. These rows are **Warning** rows, because the link still works. The quick fix moves the attachment into the right folder.

Both quick fixes offer **Undo**, which moves the file back. See [Path and attachment checks](<./demo-vault/06 Path and attachment checks.md>) to create one case of each and try them.

**Path compatibility: every platform** holds every name to all platforms' rules at once. While Windows is checked and **Longest vault folder path** is `0`, the length of the longest Windows vault folder any device has opened the vault from counts too. Each Windows device records it in **Remembered Windows vault folder path**, which syncs with the settings, so a phone judges a path against the Windows folder it must fit under.

**Shared attachment paths** lists folders, globs or `/regular expressions/` where any note may keep attachments, so a link into one is never misplaced. **Treat as attachments** lists the endings of notes that are judged as attachments, `.excalidraw.md` by default.

A broken link's quick fixes match a moved folder note by its folder's name when its file name is listed in **Folder note file names** (`!.md` and `index.md` by default). On desktop, they also read the renames in the vault's `git` history, unless **Use `git` history for broken links** is off.

**Per-character replacements** in **Forbidden character replacements** win over the single **Forbidden character replacement**, one `<character>=<replacement>` line each, such as `:= -` or `?=`, which deletes `?`. **Keep names unchanged in these paths** takes folders, globs or `/regular expressions/` whose names the path checks leave alone, such as a Calibre library whose database stores each path; their links are still checked.

`Vault Caretaker: Fix incompatible paths` repairs every incompatible name in the vault at once. A review first lists each item with its old path, its new path and the reasons. Every repairable item starts ticked. Clear an item's checkbox to leave it for this run, or choose **Always keep** to add it to **Keep names unchanged in these paths**. Folders are renamed before what is inside them, and each item is checked again just before its rename. A name whose only problem is its Unicode form is stored in NFC on disk. When the number added to a name that is already taken pushes a name back over a limit, the name is shortened and tried again. Name collisions are reported and left for you. The original name of each renamed item goes into the note that describes it: the note itself, a folder's folder note, or an attachment's sidecar note (**Sidecar note name**, `{{fileName}}.md` by default, renamed along with the attachment). It goes into `title` when the note has none, and into `aliases` unless **Add the original name as an alias** is off. **Create a note to preserve the original name** creates a missing folder note or sidecar note for it.

With **Commit bulk operations** on, on desktop, in a vault inside a `git` repository, each run of `Fix incompatible paths` and of **Fix all unambiguous** is committed on its own: `chore: before OP<n>` with whatever was pending, then `OP<n>: <summary>` with what the run changed. One `git revert`, or `Vault Caretaker: Undo a bulk operation...`, undoes the run.

## Community plugin check

Obsidian loads the community plugins listed in `community-plugins.json` in the vault's config folder (`.obsidian` by default). An id listed there with no installed plugin is skipped at startup with no notice, so the plugin never loads and nothing says why. Such an id is often left over after a plugin changed its id, or after its folder was deleted by hand.

Each such id is a **Warning** row under the **community-plugin** kind, grouped under that file, because it can also be a plugin that has not finished syncing to this device yet. The check runs when the layout is ready and again whenever a plugin is installed, enabled, disabled or uninstalled. The quick fix removes the id from the enabled list through Obsidian's own plugin manager, which rewrites the file; **Undo** puts it back.

## Web address check

Turn on **Check web addresses** in settings. From then on, each check command (one file, one folder or the entire vault) also asks every website the checked notes link to whether the page still opens. It never runs on its own, even in continuous mode. Addresses inside code blocks and code spans are skipped.

Each address gets one of these answers:

1. **Gone**: the site says the page does not exist (HTTP 404 or 410).
2. **Moved**: the site sends it to another address for good (a permanent redirect).
3. **Needs sign-in**: the site asks for a sign-in, or refuses automated checks (HTTP 401 or 403). The page may still open in your browser.
4. **Site error**: the site answered with an error, such as HTTP 500.
5. **Unreachable**: no answer. The host name does not exist, the connection failed, or the site took too long. The page may need a VPN or a network this device is not on.
6. **Not checked**: an address on your own device or a private network (such as `localhost` or `192.168.1.1`), one on the **Web addresses to skip** list, or a site that limited the requests.

They appear in the Problems view under the **external-url** kind and as editor underlines. Each answer has its own [severity](#severity): **Error**, **Warning**, **Info**, **Suggestion** or **Off**. By default only **Gone** is an error, **Not checked** is not reported, and the rest are warnings, because the check cannot always tell a broken page from one it is not allowed to see.

Quick fixes put the new address in place of a moved one, link the [Wayback Machine](https://web.archive.org/) copy of a gone one, or add the address or its whole host to **Web addresses to skip**. A host name there, such as `example.com`, also covers its subdomains. An address there skips exactly that page, and one ending in `*` skips every page under it.

Answers are kept in memory for **Remember web address answers** hours (24 by default), so checking again soon sends no new requests. The **Web address timeout** (10 seconds by default) is how long a site has to answer. Requests to one site go one at a time with a short pause between them, and at most four sites are asked at once.

The check follows redirects itself, so it can tell a permanent move from a temporary one. On desktop it sends its requests with Node. On mobile they go through Obsidian's own `requestUrl`, which on Android hands back each redirect, so a move is reported there too. On iOS this has not been checked: if `requestUrl` follows a redirect by itself there, the check sees only the final page, and the move is not reported.

### Network use

With **Check web addresses** turned on, the plugin sends a `HEAD` request, and a `GET` request when `HEAD` is refused, to each website your checked notes link to. That uses data, and it tells each site which of its pages your notes link to. The body of each answer is not read and nothing is stored outside the current session. The plugin sends nothing over the network while this setting is off, and nothing to any other server.

## See also

[My other Obsidian resources](https://mnaoumov.dev/obsidian/)

| Plugin | Features | How `Vault Caretaker` differs |
| --- | --- | --- |
| [`Broken Heading Links`](https://community.obsidian.md/plugins/broken-heading-links) | On-demand scan for heading and block links that no longer resolve; suggests the closest heading; Fix and Fix all | Same goal as `Broken Heading Links` for headings and blocks; live instead of on demand; ties each break to its cause; repairs heading edits and moves automatically; Fix all unambiguous with a preview and one Undo; adds missing notes, frontmatter and syntax |
| [`Broken Link Cleaner`](https://community.obsidian.md/plugins/broken-link-cleaner) | On-demand scan for broken wikilinks; closest-note suggestion with a confidence threshold; removes selected links in bulk | Same goal as `Broken Link Cleaner`; live instead of on demand; adds headings, blocks, Markdown and frontmatter links, causes and one-step Undo; no bulk removal |
| [`Broken Links`](https://community.obsidian.md/plugins/broken-links) | Lists links to notes that do not exist | Same goal as `Broken Links`; adds headings, blocks, embeds, frontmatter and reference links; ties each break to its cause; quick fixes |
| [`Cairn Vault Linter`](https://community.obsidian.md/plugins/cairn-vault-linter) | Offline vault health report: broken links, duplicate references, block ids, dangling stubs | Same goal as `Cairn Vault Linter`; live instead of a report; repairs unambiguous breaks; quick fixes |
| [`Consistent Attachments and Links`](https://community.obsidian.md/plugins/consistent-attachments-and-links) (maintained by me) | Moves attachments with notes; batch consistency check; broken-links view | Covers every category of its consistency report live (broken links, path compatibility, misplaced attachments), from the same shared library, including the Unicode-normalization check and name collisions; adds editor underlines, heading and block repairs, syntax checks |
| [`Dangling links`](https://community.obsidian.md/plugins/obsidian-dangling-links) | Sidebar of links that point at nothing | Same goal as `Dangling links`; adds headings, blocks and frontmatter; the cause of each break; quick fixes; automatic repairs |
| [`Dangling links with replace`](https://community.obsidian.md/plugins/dangling-links-with-replace) | Lists dangling links in the vault and replaces them | Same goal as `Dangling links with replace`; adds headings, blocks and frontmatter, the cause of each break, automatic repairs and editor underlines |
| [`Find orphaned files and broken links`](https://community.obsidian.md/plugins/find-unlinked-files) | Lists files with no backlinks and links to missing files, on demand | Same goal as `Find orphaned files and broken links` for broken links; live instead of on demand; adds headings, blocks, causes and repairs; omits orphaned files |
| [`Frontmatter Link Repair`](https://community.obsidian.md/plugins/frontmatter-link-repair) | Finds unquoted wikilinks in frontmatter and quotes them, with a preview and a restore copy | Same goal as `Frontmatter Link Repair` for bare wikilinks: reports each one live, in every key, and quotes it as a quick fix or with Fix all unambiguous, with one Undo; also reports YAML that does not parse and closes an unterminated quote |
| [`Heading Link Sync`](https://community.obsidian.md/plugins/heading-link-sync) | Updates heading wikilinks when a heading is retyped, with Undo; link counts beside headings and block ids | Same goal as `Heading Link Sync` for heading edits; adds block id edits, Markdown and reference links, heading and block moves between notes, and reports what it cannot repair; no link counts |
| [`Image Relinker`](https://community.obsidian.md/plugins/image-relinker) | Repairs broken image embeds in a note or folder by a unique file name in a chosen attachment folder, after a preview | Covers part of `Image Relinker`: offers a same-name file as a quick fix for any broken link; live; no folder-wide batch |
| [`Link Doctor`](https://community.obsidian.md/plugins/link-doctor) | Side panel and dashboard of broken links, headings, blocks and embeds; empty notes; no fixes by design | Same goal as `Link Doctor`; adds the change that caused each break, automatic repairs, quick fixes, editor underlines, syntax checks |
| [`Link Integrity`](https://community.obsidian.md/plugins/link-integrity) | Continuously finds broken internal links and isolated files; no edits | Same goal as `Link Integrity`; adds headings, blocks and frontmatter, causes, automatic repairs and quick fixes; omits isolated files |
| [`Markdownlint`](https://community.obsidian.md/plugins/markdownlint) | `markdownlint` style rules in the editor | Different rule set from `Markdownlint`: links and meaning-changing syntax rather than style |
| [`Note Schemas`](https://community.obsidian.md/plugins/note-schemas) | Frontmatter validation against typed schemas; autocomplete; autofix | Different rule set from `Note Schemas`: frontmatter that does not parse at all, rather than values against a schema |
| [`Orbital`](https://community.obsidian.md/plugins/orbital) | Sidebar of note relations; fixes dangling links in bulk; recent files | Narrower than `Orbital`: problems only; adds headings, blocks, causes, automatic repairs, syntax checks |
| [`Persistent Links`](https://community.obsidian.md/plugins/persistent-links) | Repairs heading and block links when a heading or block is moved between notes; wikilinks only | Same goal as `Persistent Links` for moves; adds Markdown, frontmatter and reference links, heading edits in place, one-step Undo, and reports what it cannot repair |
| [`rumdl`](https://community.obsidian.md/plugins/rumdl) | Markdown lint with the `rumdl` linter | Different rule set from `rumdl`: links and meaning-changing syntax rather than style |
| [`Safe Filename Linter`](https://community.obsidian.md/plugins/safe-filename-linter) | Renames files whose names hold troublesome or platform-invalid characters, on command or automatically on create | Overlaps `Safe Filename Linter` on file names: reports names a chosen platform cannot store, with a rename quick fix and Undo; never renames on its own |
| [`Structured Context`](https://community.obsidian.md/plugins/structured-context) | Validates notes against structured-context schemas, with inline editor diagnostics | Different rule set from `Structured Context`: links and syntax rather than schemas |
| [`Vault Doctor`](https://community.obsidian.md/plugins/vault-doctor) | Nine-category health scan: broken note and image links, unreferenced attachments, empty files and folders, duplicates; image compression | Narrower than `Vault Doctor`: links and syntax only; live instead of a scan; causes, automatic repairs, quick fixes; mobile too |
| [`Vault Health Report`](https://community.obsidian.md/plugins/vault-health-report) | Report of frontmatter drift: lookalike keys, near-duplicate values, mixed types and date formats, rare keys | Different rule set from `Vault Health Report`: frontmatter that does not parse, rather than drift between notes |
| [`Vault Inspector`](https://community.obsidian.md/plugins/vault-inspector) | Vault scan for broken links, orphan attachments, duplicates, frontmatter, unused tags, large files | Narrower than `Vault Inspector`: links and syntax only; live instead of a scan; causes, automatic repairs, quick fixes |
| [`Vault Link Check`](https://community.obsidian.md/plugins/vault-link-check) | Scans for broken internal links; near-miss names versus planned notes | Same goal as `Vault Link Check`; live instead of a scan; adds headings, blocks, causes and automatic repairs |
| [`Vault Plus`](https://community.obsidian.md/plugins/vault-plus) | Vault health dashboard: orphans, broken links, empty notes, duplicates, unused tags; one-click fixes | Narrower than `Vault Plus`: links and syntax only; live instead of a dashboard; ties each break to its cause; automatic repairs |
| [`VCoder IDE`](https://community.obsidian.md/plugins/vcoder-ide) | Serves a note's diagnostics (unresolved links, missing headings and blocks, frontmatter keys, unclosed fences) to the `vcoder` CLI agent | Same diagnostics goal as `VCoder IDE`, shown to the user in a view and the editor rather than to an agent; adds causes, repairs and quick fixes |

Last searched for similar plugins on 2026-11-24.

## Installation

The plugin is available in [the official Community Plugins repository](https://community.obsidian.md/plugins/vault-caretaker).

### Moving from Vault Problems

`Vault Caretaker` was listed as `Vault Problems` (id `vault-problems`) until version 1.1.0. It now has its own id, `vault-caretaker`, so it installs beside the old plugin rather than updating it. On its first start it imports the settings of `Vault Problems` from `.obsidian/plugins/vault-problems/data.json`, when it has no settings of its own yet, and says so. The old file is left as it was. Then disable and uninstall `Vault Problems`, and assign again any hotkeys you had set for its commands.

### Moving from Consistent Attachments and Links

When `Vault Caretaker` starts in a vault that holds `.obsidian/plugins/consistent-attachments-and-links/data.json`, it offers to import those settings, with **Import** and **Dismiss**. The notice names every setting that cannot carry over: **Include paths**, and the **Exclude paths** entries that are regular expressions, escapes or `[ ]` classes, since **Ignore paths in Problems** takes only paths and the `*`, `**` and `?` globs. Either answer is remembered. Closing the notice answers nothing, so the offer comes back at the next start. The **Offer to import `Consistent Attachments and Links` settings** toggle brings it back after an answer. The old file is left as it was. [The parity table](docs/consistent-attachments-and-links-parity.md) maps each setting.

### Beta versions

To install the latest beta release of this plugin (regardless if it is available in [the official Community Plugins repository](https://community.obsidian.md) or not), follow these steps:

1. Ensure you have the [BRAT plugin](https://community.obsidian.md/plugins/obsidian42-brat) installed and enabled.
2. Click [Install via BRAT](https://intradeus.github.io/http-protocol-redirector?r=obsidian://brat?plugin=https://github.com/mnaoumov/obsidian-vault-caretaker).
3. An Obsidian pop-up window should appear. In the window, click the `Add plugin` button once and wait a few seconds for the plugin to install.

## Debugging

By default, debug messages for this plugin (id: `vault-caretaker`) are hidden.

If you need to enable them, refer to the [documentation](https://mnaoumov.dev/obsidian-lib/guides/debugging/).

## Changelog

All notable changes to this project will be documented in the [CHANGELOG](./CHANGELOG.md).

## Contributing

Contributions are welcome — see [CONTRIBUTING](./CONTRIBUTING.md) to get set up.

## Support

<!-- markdownlint-disable MD033 -->

<a href="https://www.buymeacoffee.com/mnaoumov" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="60" width="217"></a>

<!-- markdownlint-enable MD033 -->

### Filing an issue (for AI agents and humans)

Open issues through the [issue forms](https://github.com/mnaoumov/obsidian-vault-caretaker/issues/new/choose), not as blank issues.

To report a bug from inside Obsidian, run the `Vault Caretaker: Report a bug` command. It opens the bug form with the plugin version, the Obsidian version and your operating system already filled in.

Filing from the CLI or the API (`gh issue create --body`, or an AI agent filing for you) skips the form, and `gh issue create --template` cannot load an issue form. In that case, open the matching form in [`.github/ISSUE_TEMPLATE/`](https://github.com/mnaoumov/obsidian-vault-caretaker/tree/HEAD/.github/ISSUE_TEMPLATE), copy every field as a `### <label>` heading in the form's order, and fill in each one. Always state the plugin version, the Obsidian version and your operating system.

## License

© [Michael Naumov](https://github.com/mnaoumov/)
