# Check modes

`Vault Caretaker` checks continuously by default: every change, as you work. The **Check mode** setting switches that to **On demand**, where nothing is checked until you ask. That suits a big vault, or a user who wants a check now and then rather than a live list.

## Check one folder

The [syntax note](<./Materials/04 Syntax checks/Note.md>) holds mistakes on purpose. Check its folder:

```codescript-toolkit-button
---
caption: Check the syntax materials folder
---
await app.plugins.getPlugin('vault-caretaker').runCheck({ kind: 'folder', path: 'Materials/04 Syntax checks' });
```

Manual equivalent: right-click `Materials/04 Syntax checks` in the file explorer and choose **Check for problems**, or run `Vault Caretaker: Check folder...` and choose it.

The Problems view opens and shows only that folder. **Show all problems** brings the rest back. The folder is checked with everything under it.

## Check one file or the entire vault

For one note, run `Vault Caretaker: Check current file`, or choose **Check for problems** in its file menu or in the editor menu. For everything:

```codescript-toolkit-button
---
caption: Check the entire vault
---
app.commands.executeCommandById('vault-caretaker:check-vault');
```

Manual equivalent: run `Vault Caretaker: Check entire vault`.

## Try the on-demand mode

Open the settings of `Vault Caretaker` and set **Check mode** to **On demand**. The list empties, and the Problems view says that no check has run yet. Run any check above: its problems appear, and the view names what was checked and when. Fix one of them and its row disappears. A new mistake elsewhere stays unlisted until the next check. Automatic repairs and break notices are off in this mode. Set it back to **Continuous** to scan the whole vault again.

## Export the problems

```codescript-toolkit-button
---
caption: Export problems to a note
---
app.commands.executeCommandById('vault-caretaker:export-problems');
```

Manual equivalent: press **Export** in the Problems view, or run `Vault Caretaker: Export problems to a note`.

The note named by the **Report note** setting opens, with one section per kind of problem. It holds what the Problems view shows, so narrow the view first to export less. The next export replaces it. A note you wrote yourself is never replaced.

## Choose the menu items

The **Commands and menus** section of the settings groups the menu commands under one submenu entry, or shows and hides each of them.

## Run some checks on demand

In continuous mode, each group of checks has its own **Run** setting, continuous or on demand: links, syntax, HTML, file and folder names, misplaced attachments, and community plugins. Set a costly group to on demand to keep the rest live. Misplaced attachments are judged from the links, so they run on demand while links do. A group whose checks are all set to **Off** cannot be changed.

## Stop at the first error

Run `Vault Caretaker: Check entire vault for errors, stopping at the first`. It checks one note at a time, stops at the first problem whose level is **Error**, and opens it. Warnings and lower levels do not stop it, and web addresses are not checked.

## Stop a check

Run `Vault Caretaker: Stop the running check` while a check runs. It stops at once and keeps the problems already listed. A note that takes longer than a minute, for example when Obsidian times out a file read, is skipped and named in a notice at the end, so a check always ends.

## Kept syntax results

`Vault Caretaker` keeps each note's syntax result between checks and restarts. A check reads again only the notes changed since their result was kept, so a second check of the entire vault takes a fraction of the first. Run `Vault Caretaker: Forget the kept syntax results` to drop them, and the next check reads every note again.
