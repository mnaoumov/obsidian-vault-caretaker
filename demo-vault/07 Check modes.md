# Check modes

`Vault Caretaker` checks continuously by default: every change, as you work. The **Check mode** setting switches that to **On demand**, where nothing is checked until you ask. That suits a big vault, or a user who wants a check now and then rather than a live list.

## Check one folder

The [syntax note](<./Materials/04 Syntax checks/Note.md>) holds mistakes on purpose. Check its folder:

```code-button
---
caption: Check the syntax materials folder
---
await app.plugins.getPlugin('vault-caretaker').runCheck({ kind: 'folder', path: 'Materials/04 Syntax checks' });
```

Manual equivalent: right-click `Materials/04 Syntax checks` in the file explorer and choose **Check for problems**, or run `Vault Caretaker: Check folder...` and choose it.

The Problems view opens and shows only that folder. **Show all problems** brings the rest back. The folder is checked with everything under it.

## Check one file or the entire vault

For one note, run `Vault Caretaker: Check current file`, or choose **Check for problems** in its file menu or in the editor menu. For everything:

```code-button
---
caption: Check the entire vault
---
app.commands.executeCommandById('vault-caretaker:check-vault');
```

Manual equivalent: run `Vault Caretaker: Check entire vault`.

## Try the on-demand mode

Open the settings of `Vault Caretaker` and set **Check mode** to **On demand**. The list empties, and the Problems view says that no check has run yet. Run any check above: its problems appear, and the view names what was checked and when. Fix one of them and its row disappears. A new mistake elsewhere stays unlisted until the next check. Automatic repairs and break notices are off in this mode. Set it back to **Continuous** to scan the whole vault again.

## Export the problems

```code-button
---
caption: Export problems to a note
---
app.commands.executeCommandById('vault-caretaker:export-problems');
```

Manual equivalent: press **Export** in the Problems view, or run `Vault Caretaker: Export problems to a note`.

The note named by the **Report note** setting opens, with one section per kind of problem. It holds what the Problems view shows, so narrow the view first to export less. The next export replaces it. A note you wrote yourself is never replaced.

## Choose the menu items

The **Commands and menus** section of the settings groups the menu commands under one submenu entry, or shows and hides each of them.
