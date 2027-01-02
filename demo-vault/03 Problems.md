# Problems

`Vault Caretaker` keeps a live list of unresolved links. First press **Change the linked heading** in [01 Live links](<./01 Live links.md>), then open the panel:

```codescript-toolkit-button
---
caption: Open problems
---
app.commands.executeCommandById('vault-caretaker:open-problems');
```

Manual equivalent: run `Vault Caretaker: Open problems` from the command palette, or select its checklist ribbon icon.

The panel groups problems by note and shows their location, severity and cause. Click the broken heading link to select its source. Choose **Quick fixes** and select the replacement heading. The notice offers **Undo** for that repair. You can also create the missing heading, or remove the link while keeping its caption.

In the editor, the same broken link has a wavy underline. Hover over it and press **Quick fixes**, or place the cursor inside it and run `Vault Caretaker: Quick fixes at cursor`. Both offer the panel's repairs and Undo. Underlines clear while your edits await fresh metadata. Links in properties (the YAML frontmatter at the top of the note) appear in the panel because their metadata has no exact text range.

For a missing block id, quick fixes list paragraphs on which to restore it. Choose the paragraph you meant. For a missing note, candidates explain their evidence; the plugin never silently selects among them. When several links share a renamed endpoint, a grouped action updates them together.

Use **Problem kind** and **Folder** to narrow the list. In settings, **Ignore paths in Problems** accepts one path, folder, glob or `/regular expression/` per line, such as `Archive`, `**/Drafts/**`, `*.tldraw.md` or `/consistency-report\.md$/`. A glob with no `/` matches a name in any folder, and letter case is ignored. Ignoring hides panel rows; it does not change notes or disable automatic repairs.

Reference-style unlinking keeps the captions at use sites and removes their definition. In notes containing `%%` comments it is conservatively refused; choose a replacement target instead. Undo refuses to replace a note edited after a fix.

## Groups and pages

Each note is one collapsible group headed by its problem count. A note with more than 10 problems starts collapsed, so one noisy note does not push the rest off screen. **Expand all** and **Collapse all** act on every group. Switch **Group by file** to **Group by kind** to see all broken links, embeds, syntax problems and so on together, each row naming its note. Large results are shown 100 groups, and 100 rows per group, at a time, with a **Show more** button, so the panel stays responsive on a vault with tens of thousands of problems.

## Fix all unambiguous

**Fix all unambiguous** applies, in one step, the one quick fix of every problem the filters show that has exactly one: a link to a missing note with a single candidate stronger than a similar name (a rename, an alias, a title, a case change, a renamed folder, the same name elsewhere), a link to a missing heading or block whose note has exactly one close match, a quote left open in a property value, an attachment outside its note's attachment folder that has exactly one folder to go to and nothing in its way there, a name stored on disk in another Unicode form, a file or folder name another platform refuses (renamed to the name every checked platform accepts, when nothing else has that name), and an enabled community plugin that is not installed (removed from the list). It acts on every shown problem, including collapsed groups and pages not yet shown. A preview lists each fix first, and one **Undo** reverts every note it changed, every attachment it moved, every item it renamed and every plugin it removed from the list. A name stored again in Unicode NFC keeps its vault path and is not reverted. Problems with several candidates, an attachment that two notes want in different folders, two names that would be repaired to the same name, a name collision and a web address are left for you to choose.

The checks whose problems it can fix also have a **Fix** setting, described in [09 Severity and fix modes](<./09 Severity and fix modes.md>).

## Near misses and planned notes

A link to a note or file that does not exist is labelled one of two ways:

1. **Near miss**: a file the link probably meant exists. Its name may be a typo away (`Meeting nots` for `Meeting notes`), differ only in letter case, or match an alias, a title, or the same name in another folder. **Quick fixes** lists those files.
2. **Planned note**: nothing in the vault is close, so it is most likely a note you have not written yet.

Turn on **Hide planned notes** to keep only the links that are probably broken. This is useful in a vault that holds many intentional links to notes still to be written.

Use the kind, severity and folder filters to narrow the list.
