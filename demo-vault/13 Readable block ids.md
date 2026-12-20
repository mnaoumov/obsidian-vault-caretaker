<!-- cspell:words Лист lyst -->

# Readable block ids

Obsidian's **Copy link to block** gives a block a random id, such as `^3f9a1c`, and a link to it then says nothing about what it points to. `Vault Caretaker` writes block ids from the block's own words instead: lowercase Latin letters, digits and dashes, with Cyrillic transliterated, so `Лист від 2026-10-02` becomes `^lyst-vid-2026-10-02`. When the words fit several blocks of the note, the ids are numbered from 1: the second block named `photo` gets `^photo-2`, and the first one is renamed `^photo-1` with its links, in the same step.

## Copy link to block with a readable id

Put the cursor on a block and run **Copy link to block with a readable id**, from the command palette or the editor menu. The words of the block are proposed (the text of the first link on its line, or the line itself), you can edit them, and the id is written at the end of a paragraph or list item, or on a line of its own after any other block. Leave the words empty for a random id. A block that already has an id is linked as it is.

Manual check: in [Notes](<./Materials/13 Readable block ids/Notes.md>), put the cursor on the line `Call the bank about the loan` and run the command. The proposed id is `call-the-bank-about-the-loan`, and the link is on the clipboard.

## Rename block id

Run **Rename block id** on a block that has an id. The new id is proposed from the block's words, and every link to the block, in any note, is rewritten in the same step, with one Undo.

Manual check: in [Notes](<./Materials/13 Readable block ids/Notes.md>), put the cursor on the line `House photo ^3f9a1c` and run the command. Save the proposed `house-photo`, and the link in [Links](<./Materials/13 Readable block ids/Links.md>) follows it.

## After Obsidian writes a random id

When Obsidian's own **Copy link to block** writes a random id, a notice offers to rename it to readable words. The **Offer readable block ids** setting turns the notice off.

## Rename a reviewed list

**Rename block ids from a JSON list** reads a JSON file of the vault holding an array of `{ "note": "<vault path>", "oldId": "<id>", "newId": "<id>" }` entries, previews the count and renames every id with every link to it, as one step with one Undo. The whole list is refused when any entry is at fault: a note that is not in the vault, an id with other characters, an old id the note does not define exactly once, or a new id another block of the note already has. Scripts can call `renameBlockIds` on the plugin with the same entries.

Manual check: run the command and choose `Materials/13 Readable block ids/renames.json`. It renames `^3f9a1c` to `^house-photo` in [Notes](<./Materials/13 Readable block ids/Notes.md>), and the link in [Links](<./Materials/13 Readable block ids/Links.md>) follows it.
