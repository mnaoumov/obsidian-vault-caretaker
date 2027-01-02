# Path and attachment checks

Two kinds of problem do not break a link today, but break the vault somewhere else: a name that another device cannot store or link to, and an attachment kept outside the folder its note is set to use. `Vault Caretaker` lists them in [03 Problems](<./03 Problems.md>) under the **path** and **misplaced-attachment** kinds.

## A name a link cannot reach

Obsidian refuses a `#`, `^`, `[`, `]` or `|` in a link target, so a note named with one of them can be created, but no link can reach it. Create such a note in the [materials folder](<./Materials/06 Path and attachment checks/Note.md>):

```codescript-toolkit-button
---
caption: Create a note named Draft #1
---
await require('/demoSetup.ts').createIncompatibleName(app);
```

Manual equivalent: create a note in `Materials/06 Path and attachment checks` and name it `Draft #1`, accepting Obsidian's warning about the name.

Open the Problems view and choose **path** in **Problem kind**. The row names the character. Choose **Quick fixes**, then **Rename to Draft -1.md**: the note is renamed with the **Forbidden character replacement** in place of `#`, and the notice offers **Undo**.

The same check reports names that a platform you sync to cannot store: reserved names such as `CON`, a trailing dot or space, a forbidden character such as `:` or `?`, and names or paths that are too long. Only the platform you are running on is checked by default. Turn the others on in the plugin settings, and set **Longest vault folder path** to the longest folder this vault lives in on any device. Remove the note when you are done:

```codescript-toolkit-button
---
caption: Remove the Draft note
---
await require('/demoSetup.ts').removeIncompatibleName(app);
```

## A name stored in another Unicode form

A letter such as `é` can be stored as one character (NFC) or as `e` plus a combining accent (NFD). Obsidian shows both the same way, but sync, `git` and backup tools see two different names. Such names arrive from outside Obsidian, for example from an old macOS volume or an archive. Write one straight to disk, on desktop:

```codescript-toolkit-button
---
caption: Create a note named Café stored in NFD
---
await require('/demoSetup.ts').createDecomposedName(app);
```

Manual equivalent: copy a file whose name was saved in NFD into `Materials/06 Path and attachment checks` with your file manager.

The **path** row says the name is not stored in Unicode NFC. Choose **Quick fixes**, then **Store the name in Unicode NFC**: the name on disk changes, its vault path does not, so no link changes. Remove the note when you are done:

```codescript-toolkit-button
---
caption: Remove the Café note
---
await require('/demoSetup.ts').removeDecomposedName(app);
```

## Names that collide

On a device whose file system ignores letter case, such as Windows, macOS, Android's shared storage or iOS, `Plan.md` and `plan.md` cannot sit in one folder. A vault synced from Linux can still hold both. Turn on such a platform in the settings, and each name of the pair is reported. A collision has no quick fix, because which name to keep is your choice: rename or merge one of them. This demo cannot create a pair on a device that ignores case.

## Fix every name at once

Run `Vault Caretaker: Fix incompatible paths` to repair every incompatible name in the vault in one step. Create the `Draft #1` note above first to have something to fix. A review lists each item with its new path and the reasons. Clear an item's checkbox to leave it, or choose **Always keep** to keep its name for good, which adds it to **Keep names unchanged in these paths**. The renamed note keeps its original name in `title` and `aliases`. Turn on **Commit bulk operations** in a vault kept in `git` to record the run as its own commits, which `Vault Caretaker: Undo a bulk operation...` reverts.

## An attachment outside its folder

This vault keeps attachments in `_assets/attachments`. Put an image beside the [fixture note](<./Materials/06 Path and attachment checks/Note.md>) and embed it there instead:

```codescript-toolkit-button
---
caption: Create a misplaced attachment
---
await require('/demoSetup.ts').createMisplacedAttachment(app);
```

Manual equivalent: copy any image into `Materials/06 Path and attachment checks` with your file manager, then embed it in the fixture note with `![[...]]`.

The embed still works, so the row is a **Warning** of the **misplaced-attachment** kind. Choose **Quick fixes**, then **Move Diagram.svg to _assets/attachments**: Obsidian updates the embed, and the notice offers **Undo**, which moves it back. The **Misplaced attachments** setting reports every such link, only an attachment that no linking note holds in its own folder, or none. Remove the image and its embed when you are done:

```codescript-toolkit-button
---
caption: Remove the misplaced attachment
---
await require('/demoSetup.ts').removeMisplacedAttachment(app);
```

## What is checked

1. **Path compatibility.** Every file and folder name is checked against the naming rules of the platforms you turn on in settings: forbidden characters, reserved names, trailing dots and spaces, and name and path lengths, counted with the **Longest vault folder path** you give. Only the platform you are running on is on by default. The quick fix renames the file or folder to a name every enabled platform accepts, putting the **Forbidden character replacement** in place of each forbidden character. Obsidian updates the links to it. Names of one folder that differ only in letter case are reported for each case-insensitive platform you turn on, and left for you to resolve. With **Unicode name form** on (the default), a name stored on disk in a Unicode form other than NFC is reported too; its quick fix stores the name in NFC on disk without renaming it in the vault, so no link changes.
2. **Misplaced attachments.** A link or embed to an attachment that sits outside the attachment folder the linking note is configured to use, including folders that `Custom Attachment Location` sets. The **Misplaced attachments** setting reports every such link, only links to an attachment that no linking note holds in its own folder, or none. These rows are **Warning** rows, because the link still works. The quick fix moves the attachment into the right folder.

Both quick fixes offer **Undo**, which moves the file back. The buttons above create one case of each to try them on.

## More path and attachment settings

**Path compatibility: every platform** holds every name to all platforms' rules at once. While Windows is checked and **Longest vault folder path** is `0`, the length of the longest Windows vault folder any device has opened the vault from counts too. Each Windows device records it in **Remembered Windows vault folder path**, which syncs with the settings, so a phone judges a path against the Windows folder it must fit under.

**Shared attachment paths** lists folders, globs or `/regular expressions/` where any note may keep attachments, so a link into one is never misplaced. **Accept subfolders of the attachment folder** (on by default) counts an attachment in a subfolder of the attachment folder as in place, such as `Attachments/Diagrams/a.png` when the folder is `Attachments`; it never applies when that folder is the vault root or the note's own folder, whose subfolders hold other notes' files. **Treat as attachments** lists the endings of notes that are judged as attachments, `.excalidraw.md` by default.

A broken link's quick fixes match a moved folder note by its folder's name when its file name is listed in **Folder note file names** (`!.md` and `index.md` by default). On desktop, they also read the renames in the vault's `git` history, unless **Use `git` history for broken links** is off.

**Per-character replacements** in **Forbidden character replacements** win over the single **Forbidden character replacement**, one `<character>=<replacement>` line each, such as `:= -` or `?=`, which deletes `?`. **Keep names unchanged in these paths** takes folders, globs or `/regular expressions/` whose names the path checks leave alone, such as a Calibre library whose database stores each path; their links are still checked.

With **Commit bulk operations** on, on desktop, in a vault inside a `git` repository, each run of `Fix incompatible paths` and of **Fix all unambiguous** is committed on its own: `chore: before OP<n>` with whatever was pending, then `OP<n>: <summary>` with what the run changed. One `git revert`, or `Vault Caretaker: Undo a bulk operation...`, undoes the run.

`Vault Caretaker: Import settings from Consistent Attachments and Links` reads that plugin's settings file in this vault and writes each setting both plugins have over its value here. A notice says how many were imported and names each one that cannot carry over.
