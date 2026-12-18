# Parity with Consistent Attachments and Links

`Vault Caretaker` is meant to take over the checks of `Consistent Attachments and Links`. This table maps each `Consistent Attachments and Links` command and setting to what `Vault Caretaker` offers in its place. It was checked against its `src/` on 2026-12-05.

## Commands

| `Consistent Attachments and Links` | `Vault Caretaker` | Notes |
| --- | --- | --- |
| `Check vault consistency` | `Check entire vault`, then `Export problems to a note` | The check opens the Problems view. In continuous mode the view is always current, so the check only forces a re-check. The export writes the report note. |
| `Fix broken links` | **Quick fixes** on a broken link, and **Fix all unambiguous** in the Problems view | Both read the same candidate finder from `obsidian-lib`: `git` renames, aliases, titles, case changes, renamed folders, the same name elsewhere and near-miss names. **Folder note file names** and **Use `git` history for broken links** feed it in both plugins. `Consistent Attachments and Links` lists every broken link with its candidates in one view, and you pick one. `Vault Caretaker` offers each link's candidates in its quick fixes, and applies the single strong candidate of every link at once. |
| `Fix incompatible paths` | `Fix incompatible paths` | Same review: old path, new path, reasons, a checkbox per item, **Always keep**. Folders go first, each item is checked again before its rename, NFD-only names are stored in NFC on disk, and a name pushed over a limit by a collision suffix is shortened and retried. The sidecar note and the original name in `title` and `aliases` work the same way. |
| `Undo a bulk operation...` | `Undo a bulk operation...` | The same `obsidian-lib` command, under **Commit bulk operations**. |

## Settings

| `Consistent Attachments and Links` | `Vault Caretaker` | Notes |
| --- | --- | --- |
| Consistency report filename | Report note | |
| Include paths | (none) | `Vault Caretaker` checks every path. The import names the old value in its notice, so the rest can be listed in **Ignore paths in Problems** by hand. |
| Exclude paths | Ignore paths in Problems | `Consistent Attachments and Links` skips these paths in every check. `Vault Caretaker` checks them and hides their rows, so the editor still underlines their problems. Both take the same entries (plain paths, globs and `/regular expressions/`), so the import carries every entry over as written; the older `ignoreFiles` and `ignoreFolders` keys arrive as `/<pattern>$/` and escaped plain paths. Only an entry that does not compile is left out and named in the notice. |
| Treat as attachment extensions | Treat as attachments | Default `.excalidraw.md` in both. |
| Links to attachments outside the note's folder | Misplaced attachments, Accept subfolders of the attachment folder | Same three modes. `Consistent Attachments and Links` reports an attachment in a subfolder of the attachment folder (`Attachments/Diagrams` for `Attachments`). `Vault Caretaker` accepts it by default, except under the vault root or the note's own folder; turn **Accept subfolders of the attachment folder** off for the old behavior. |
| Shared attachment locations | Shared attachment paths | |
| Folder note file names | Folder note file names | `Vault Caretaker` starts with `!.md` and `index.md`, `Consistent Attachments and Links` with none. An empty list is not imported, so `Vault Caretaker` keeps its own default. |
| Use `git` history to find renamed targets | Use `git` history for broken links | |
| Commit bulk operations to `git` | Commit bulk operations | Covers `Fix incompatible paths` and **Fix all unambiguous**. |
| Ensure path compatibility on every platform | Path compatibility: every platform | |
| One toggle per platform | Path compatibility: Windows, macOS, Linux, Android, iOS | Only the running platform is on by default in both. |
| Normalize Unicode names to NFC | Unicode name form | |
| Keep names unchanged in these paths | Keep names unchanged in these paths | Also written by **Always keep**. |
| Maximum vault root path length | Longest vault folder path | `0` means the running vault's root in both. |
| Remembered Windows vault root (not shown in `Consistent Attachments and Links`) | Remembered Windows vault folder path | Recorded on each Windows device. `Vault Caretaker` shows it, so it can be reset. |
| Forbidden character replacement | Forbidden character replacement | |
| Forbidden character replacements | Forbidden character replacements | |
| Add the original name as an alias | Add the original name as an alias | |
| Sidecar note name | Sidecar note name | |
| Create a note to preserve the original name | Create a note to preserve the original name | |

## Importing the settings

On its start, when `<configDir>/plugins/consistent-attachments-and-links/data.json` exists and the offer has not been answered, `Vault Caretaker` shows a notice with **Import** and **Dismiss**. **Import** writes every setting of the table above that the old file holds with a value of the right type, under its `Vault Caretaker` name. The five platform toggles become the platform list. The keys the old plugin replaced are read too: `ignoreFolders` as literal paths (unless they hold a wildcard) and `ignoreFiles` (regular expressions) named as not imported. Either answer is saved in `data.json`; closing the notice with its X answers nothing. The settings tab's **Offer to import `Consistent Attachments and Links` settings** toggle offers it again.

Not imported: **Include paths**, and **Exclude paths** entries that do not compile, each named in the notice. The settings the old plugin offers to hand over to `Advanced Rename and Delete Handler` and `Custom Attachment Location`, its backup warning and its suggestion flags stay with it. The old file is only read.

## Checks only `Vault Caretaker` has

1. Links that break as you work, tied to the change that broke them, with automatic repair of heading and block id edits and of a cut and paste.
2. Syntax checks: frontmatter that does not parse or parses with a warning, an open quote, a duplicate key, a bare wikilink in a property, an unclosed fence, link destination, code span or `%%` comment, and a duplicate reference definition.
3. Enabled community plugins that are not installed.
4. Web addresses that no longer open, on request.
5. Editor underlines with the same quick fixes.

## Performance

Both plugins install `obsidian-lib`'s case-insensitive file index around the misplaced-attachment pass, unless another plugin already did. `Vault Caretaker` installs it for a check command and for the startup scan.
