# Spelling in names

Obsidian checks the spelling of what you write in a note, but not of the names of your notes and folders. `Vault Caretaker` can check those, in several languages at once. It is off by default.

## Check the sample names

The [plan](<./Materials/14 Spelling in names/Plan.md>) links to a note whose name is misspelled. This button turns the check on with the English dictionary, which it downloads (about 0.5 MB), and checks that folder:

```codescript-toolkit-button
---
caption: Turn on the spelling check and check the sample folder
---
const plugin = app.plugins.getPlugin('vault-caretaker');
await plugin.settingsComponent.editAndSave((settings) => {
  settings.checkSeverities = { ...settings.checkSeverities, 'misspelled-name': 'Suggestion', 'mixed-script-name': 'Warning' };
  settings.spellingIncludePaths = ['Materials/14 Spelling in names'];
  settings.spellingLanguages = ['en'];
});
await plugin.runCheck({ kind: 'folder', path: 'Materials/14 Spelling in names' });
```

Manual equivalent: in the settings of `Vault Caretaker`, set **Severity: Misspelled word in a name** to **Suggestion**, choose **English (US)** in **Spelling: languages**, put `Materials/14 Spelling in names` in **Spelling: include paths**, then right-click that folder in the file explorer and choose **Check for problems**.

The Problems view lists `Meating notes.md` under the **spelling** kind. Choose **Quick fixes** on its row:

1. **Rename to Meeting notes.md** renames the note, and Obsidian updates the link in the plan. The notice offers **Undo**. There is one such fix for each of the closest words the dictionaries know.
2. **Add Meating to accepted words** keeps the name, and no name with that word is reported again.

Which word was meant is your choice, so no spelling is ever corrected by itself or by **Fix all unambiguous**.

## Letters that only look right

A Latin `C` and a Cyrillic `С` look the same, but a search for one never finds the other. Such a mix comes from typing with the wrong keyboard layout. This check needs no dictionary:

```codescript-toolkit-button
---
caption: Create a note whose first letter is Latin and the rest Cyrillic
---
await app.vault.create('Materials/14 Spelling in names/C\u0442\u0430\u0442\u0442\u044F.md', '');
```

Manual equivalent: create a note in `Materials/14 Spelling in names`, type a Latin `C`, then `таття` in a Ukrainian or Russian layout.

Its quick fix renames the note to the word written in one alphabet. Remove the note when you are done:

```codescript-toolkit-button
---
caption: Remove the notes with that name
---
for (const file of app.vault.getMarkdownFiles().filter((note) => note.path.startsWith('Materials/14 Spelling in names/') && note.basename.endsWith('\u0442\u0430\u0442\u0442\u044F'))) {
  await app.fileManager.trashFile(file);
}
```

## The three checks

Each has its own level in the settings, and each is **Off** until you set one:

1. **Misspelled word in a name**: no dictionary of the languages you chose knows the word.
2. **Word in a name written without its accents**: such as `reunion` for `reunión`. Many people leave accents out of names on purpose, so this one is apart.
3. **Name mixing Latin and Cyrillic look-alike letters**.

## What counts as a word

A name is split at spaces, hyphens, underscores and capitals, so `ProjectPlan` and `project_plan` are two words each. Numbers, dates, words with a digit in them, single letters and short words in capitals such as `PDF` are skipped. A word is right when the dictionary of any chosen language knows it, so a vault can mix languages. A word written in letters none of the chosen languages uses is not checked.

## Which names are checked

The names of notes and folders are checked. Turn on **Spelling: check attachment names** to add attachments.

1. **Spelling: include paths** limits the check to the paths, folders, globs or `/regular expressions/` you list. Leave it empty to check every name.
2. **Spelling: exclude paths** leaves names out, and wins over the included ones. An excluded folder is skipped with everything in it.

A plain folder path such as `Archive` means the one at the top of the vault. To skip every folder of one name, however deep, write `**/` before it: `**/Archive` skips `Archive`, `Projects/Archive` and all they hold, but not `Old Archive`.

## Dictionaries and network use

Choosing a language downloads its dictionary, 0.5 to 10 MB, the first time a spelling check that is on needs it. The files come from `cdn.jsdelivr.net`, which serves the published [Hunspell dictionaries](https://github.com/wooorm/dictionaries), at a fixed version. They are kept on this device, so they are downloaded once, and a language you remove from the settings is deleted. The names in your vault never leave the device: the check runs on it, offline.

While one of the chosen dictionaries cannot be downloaded, no name is checked against any of them, since every word of the missing language would be reported.
