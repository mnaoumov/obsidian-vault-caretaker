# Automatic repairs

## What is repaired and what is only reported

The plugin never re-does what the rename and delete handlers already do. A note or attachment rename, move or delete is handled by `Advanced Rename and Delete Handler` or by the core "Automatically update internal links" setting. When one of them is on and does its job, nothing breaks, and this plugin sees nothing to fix. When neither is on, the break is reported with the one-click fix "Update the N links to the new path".

Auto-repaired at once, because there is exactly one candidate:

1. A heading edited in place: one heading disappears and one appears at the same position in the same note. Links to `Note#Old` become `Note#New`.
2. A block id edited in place, at the end of a block or on its own line under one. Links to `Note#^old` become `Note#^new`. The idea comes from `Heading Link Sync` (MIT), and no code was copied.
3. A heading or block cut from one note and pasted into another in the same editor transaction. Links follow it to the new note.

Reported only, each with the quick fixes that apply:

1. A link to a note, heading, block or attachment that does not exist: pick a candidate (`git` rename, alias, title, near-miss name), create the target, or remove the link and keep its text.
2. A block id removed from a note while links still point at it: restore the id, or remove the links.
3. A frontmatter link that resolves to nothing.

Every auto-repair shows a notice naming what it changed, with an **Undo** button that restores every file it touched, as one step. A setting turns auto-repair off, leaving every case reported only.

## How a repair is recognized and applied

Automatic repairs are implemented in `src/auto-repair-component.ts`, with transaction evidence in `src/auto-repair.ts`. A CodeMirror update listener recognizes isolated ATX or setext heading edits and block id edits (`detectBlockIdEdit`: one changed line, the text before the `^id` unchanged; the old id must occur once, ids compare case-insensitively, and links are captured by id rather than by cached offset, since a block starts before the line of its id) and correlates one cut with an identical paste into another note, retaining that evidence while the destination editor loads. A paste is either the WebView's Paste command (`input.paste`) or an input method committing the same text (`input.type`, not a composition, at least two characters): Gboard's clipboard chip on Android commits that way, and when the cut ends in a line break it sends the text without it and then the line break as a separate Enter (`input`), which `matchSplitImePaste` joins back. Verified on the Android emulator with a real chip tap; the chip cannot be driven from a test, so unit tests cover it. Metadata must confirm that the original endpoint disappeared and exactly one replacement exists at the expected position. Backlinks come from the link engine's retained reverse index; the shared library edits wikilinks, Markdown links, embeds and frontmatter. Reference-style definitions are rewritten in the same pass through the shared library's `referenceDefinitionConverter`, which validates each definition against its metadata range and changes only the destination, preserving labels, titles, angle brackets and use sites. References already updated by another handler are left alone. A file rename or delete invalidates the pending editor evidence it touches (the cut or edited note, the paste destination, a backlink source, or a folder holding one of them), and leaves evidence for other notes alone; programmatic and external edits remain reported by the engine.

Each repair has one plugin-owned notice naming the endpoint changes and an Undo button. Endpoints from one operation share a metadata snapshot, including different fragment spellings for the same heading. A journal groups all rewritten notes; shared editor locks, dirty-buffer saves, compare-and-swap writes and rollback protect concurrent edits. Undo refuses to overwrite a note edited after the repair. The searchable **Automatically repair links** setting is enabled by default and persisted in plugin data.
