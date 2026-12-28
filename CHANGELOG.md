# CHANGELOG

## 3.5.0

This release has 1 new feature, 3 fixes and 4 documentation changes. 6 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **commands:** import settings from `Consistent Attachments and Links` with a command

### Fixed

- **notices:** let the offer to rename a random block id hide by itself
- **notices:** keep notice buttons apart and their labels whole
- **severity:** apply the levels of a note when an unknown name sits beside them

### Documentation

- **agents:** say that a CI release runs both integration suites
- add .env.example with every key of .env
- **changelog:** translate a 3.3.0 entry into English
- **readme:** link the Spelling in names guide

## 3.4.0

This release has 1 new feature and 1 improvement. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- check the spelling of file and folder names, in several languages at once

### Improved

- **startup:** leave Obsidian alone while it indexes the vault

## 3.3.1

This release has 1 improvement.

### Improved

- **problems-view:** keep Obsidian responsive while a check runs with the Problems view open

## 3.3.0

This release has 1 new feature, 2 fixes and 1 documentation change. 4 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **commands:** add `Request a feature` and `Start a discussion`

### Fixed

- Error text is white in dark mode and cannot be read ([#4](https://github.com/mnaoumov/obsidian-vault-caretaker/issues/4))
- **settings-import:** do not take a locked data.json for a missing one

### Documentation

- **agents:** say that a release is cut on CI first

## 3.2.0

This release has 1 new feature, 2 fixes, 10 improvements and 2 documentation changes. 12 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **notices:** show a notice while waiting for Obsidian indexing

### Fixed

- **checks:** finish the start-up checks in a vault that is too busy to read
- **link-engine:** keep the changed cause of one edited note compared through the deferral

### Improved

- **problems-view:** classify missing targets once the vault is quiet
- **scans:** yield startup scans and link-engine slices through messages
- **check:** resolve links from an own index and yield through messages
- **link-engine:** look a name up only for links a new file can change
- **link-engine:** judge a large settled change in time-sized slices
- **misplaced-attachments:** restart behind the link snapshot when every check restarts
- **link-engine:** leave name-matched notes alone on an edit
- **misplaced-attachments:** publish re-judged notes together
- **check:** one step watchdog per check instead of a timer per note
- **misplaced-attachments:** find an attachment's other owners without core backlinks

### Documentation

- **readme:** link the Property schemas and Readable block ids guides
- describe the release preflight's demo H1 check and the detached launch

## 3.1.0

This release has 2 new features, 2 fixes, 4 improvements and 4 documentation changes. 4 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- readable block ids, renamed with their links
- check notes' properties against JSON Schemas kept in the vault

### Fixed

- **links:** queue a repeated change of one note once while an outside batch waits
- **links:** judge outside batches once quiet and re-read a link before announcing or fixing it

### Improved

- **links:** compare the changes of one task together and find backlinks in one pass
- **benchmark:** time a plugin update, a run-mode change and one edited note
- recheck only what a plugin update, a run-mode change or a file event can change
- **scans:** keep asynchronous scan batches and the check loop within a 50 ms slice

### Documentation

- **demo:** open the readable block ids note with its H1
- **benchmark:** attribute the task renamed back to the misplaced-attachment publishes
- **benchmark:** record the drained outside batch and its 82.5 s task renamed back
- **benchmark:** time the recheck triggers on the owner vault

## 3.0.0

This release has 1 breaking change, 1 fix, 1 improvement and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- **severity:** read per-note levels from `vaultCaretaker.checkSeverities`

### Fixed

- "Misplaced Attachments" thinks attachments in subfolders are misplaced ([#2](https://github.com/mnaoumov/obsidian-vault-caretaker/issues/2))

### Improved

- **paths:** slice the path walk of the start scan and the vault check

### Documentation

- give #1 its real title in the changelog

## 2.5.0

This release has 1 new feature and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- "Fix all unambiguous" finds no misplaced-attachment errors with a single quick fix ([#1](https://github.com/mnaoumov/obsidian-vault-caretaker/issues/1))

### Documentation

- **agents:** record how to resume a release stopped by the `GitHub` rate limit

## 2.4.0

This release has 1 new feature, 2 fixes and 2 documentation changes. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- "Fix all unambiguous" finds no misplaced-attachment errors with a single quick fix ([#1](https://github.com/mnaoumov/obsidian-vault-caretaker/issues/1))

### Fixed

- **syntax:** restore full branch coverage of the link destination check
- **syntax:** ignore an unpaired backtick inside a link destination

### Documentation

- **speed-budget:** record the real-vault measurement of 2.3.0
- **agents:** record how a release is cut and attested

## 2.3.0

This release has 1 fix, 1 improvement and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **syntax:** stop reporting closed code as unclosed code spans

### Improved

- keep `Vault Caretaker` within a speed budget on an owner-sized vault

### Documentation

- **agents:** record whole-vault check timings on a fresh renderer

## 2.2.1

This release has 2 fixes and 1 improvement.

### Fixed

- **checks:** skip a note that leaves the vault during a check instead of failing it
- never report problems in the problems report note

### Improved

- **syntax:** take the kept syntax results in whole-vault checks

## 2.2.0

This release has 2 new features, 4 fixes, 1 improvement and 5 documentation changes. 9 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **settings:** link the update notice straight to the repository changelog
- **html:** report HTML images and media pointing at a missing file

### Fixed

- **checks:** end a check whose note step hangs after a file-system timeout
- **lint:** clear the `obsidian-dev-toolkit` 15 findings
- **links:** resolve a subpath into a non-note file to the file itself
- **settings:** read ignore paths and severity rule paths with PathSettings

### Improved

- **checks:** scan the vault after indexing, in batches, and keep syntax results

### Documentation

- say properties in user-facing text, frontmatter only for the raw YAML
- **readme:** list note linters and formatters in See also
- **readme:** move to the four-audience shape with the heading-repair film as hero
- **demo-vault:** hold the reference detail the README carried
- build the documentation site from the demo vault

## 2.1.0

This release has 7 new features, 1 fix and 2 documentation changes. 3 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **settings:** import `Consistent Attachments and Links` settings on first start
- **fixes:** fix each check's problems automatically or after a confirmation
- **checks:** set a run mode per check group, and check the vault for errors only
- **severity:** set levels per note through a frontmatter property
- **severity:** override a check's level per path
- **checks:** set a severity for every check, from error to off
- **checks:** report frontmatter YAML warnings and quote values YAML reads as tags

### Fixed

- **checks:** ask GET when a HEAD to a web address gets no answer

### Documentation

- say broken properties (frontmatter) in the plugin description
- **readme:** point Installation and the downloads badge at the community listing

## 2.0.0

This release has 1 breaking change, 11 new features, 2 fixes and 9 documentation changes. 5 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- rename to `Vault Caretaker`, with the new id `vault-caretaker`

### New

- reach parity with `Consistent Attachments and Links`
- **checks:** report decomposed Unicode names and name collisions
- **checks:** check on demand that web addresses in notes still open
- **checks:** check on demand by file, folder or vault, and export problems
- **auto-repair:** links follow a block id edited in place
- **syntax:** report a bare wikilink in frontmatter, with a fix that quotes it
- **syntax:** report a repeated frontmatter key and a repeated reference definition
- **syntax:** report an unclosed code fence, with a fix that closes it
- **problems:** fix all unambiguous problems at once, after a preview, with one Undo
- **problems:** label links to missing files as near misses or planned notes, with a filter to hide planned notes
- **fixes:** list the closest heading or block first for a broken fragment link

### Fixed

- **checks:** start the vault scans once the metadata cache is ready, on current dependencies
- **docs:** skip the demo's localhost link in the link check

### Documentation

- **readme:** show the download count of the releases until the new id is listed
- show the Obsidian downloads badge in the README
- sign the license as Michael Naumov
- **readme:** add the missing comma to the Debugging section
- write bare command names as code
- write command names as one code span
- say the Open demo vault command is desktop-only
- **readme:** refresh See also with eight similar plugins found on 2026-11-24
- **readme:** add the minimum Obsidian version and CI badges

## 1.1.0

This release has 2 new features, 2 fixes and 6 documentation changes. 8 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- report enabled community plugins that are not installed
- report path-compatibility and misplaced-attachment problems

### Fixed

- **auto-repair:** repair a cut pasted through an Android keyboard clipboard chip
- **repair:** keep cut and paste evidence across unrelated file renames and deletes

### Documentation

- **readme:** say the plugin is in the community directory
- **readme:** show the Buy Me a Coffee button in the Support section
- demo vault note for the path and attachment checks
- **changelog:** regroup the raw release notes for readers
- **readme:** add mobile screenshots of the Problems view and quick fixes
- **readme:** link the changelog after the first release

## 1.0.0

This release has 9 new features and 4 documentation changes. 9 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **problems:** collapsible note groups, grouping by kind and paged rendering
- report HTML that Obsidian does not know or removes when it renders a note
- hold the link snapshot across rename handler bulk operations
- report frontmatter and Markdown syntax problems
- underline editor problems and offer quick fixes
- add live problems view and guarded quick fixes
- repair heading and block links with grouped undo
- analyze vault link problems as metadata changes
- scaffold `Vault Problems`

### Documentation

- **readme:** add store screenshots and the See also comparison
- make issue attachments optional and strongly encouraged
- link to the Obsidian resources page
- record the design in AGENTS.md
