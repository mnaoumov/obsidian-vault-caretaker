# Severity and fix modes

Every check of `Vault Caretaker` has its own level in settings, under **Severity**, like an `ESLint` rule:

1. **Error**: the vault is broken here, such as a link to a missing note or frontmatter that does not parse.
2. **Warning**: likely wrong and worth fixing soon, such as a misplaced attachment or a repeated reference definition.
3. **Info**: a fact worth knowing, not a problem to fix.
4. **Suggestion**: an improvement you may take or leave. It is shown faintly, with a dotted underline, as `VS Code` shows a hint.
5. **Off**: the check reports nothing. The HTML check and the misplaced-attachment check then do not run at all, so they cost nothing.

Each check starts at the level it always had: breaks are errors; misplaced attachments, HTML problems, enabled plugins that are not installed, repeated reference definitions and property values that YAML reads other than written are warnings. A link that breaks under a check set to **Off** raises no notice. Web addresses keep one level per answer, described in [08 Web addresses](<./08 Web addresses.md>).

**Severity overrides** set a different level for some paths, like `ESLint`'s `overrides`. Write one rule per line: a path, folder, glob or `/regular expression/`, written as in **Ignore paths in Problems**, a colon, then `check=level` entries separated by commas:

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

A note can set levels for its own problems in its `vaultCaretaker` property, under `checkSeverities`, named after the setting it overrides, as an `eslint-disable` comment does for one file. It wins over the settings and the override lines:

```yaml
---
vaultCaretaker:
  checkSeverities:
    broken-link: off
    "*": info
---
```

1. Each key is a check id, `external-url` for every web address, or `*` for every check, and each value a level in any letter case. Quote `*` in YAML, where a bare `*` starts an alias. A bare `off` needs no quotes.
2. In the note, a named check wins over `*`.
3. A value that does not parse is reported in the note as **Severity property that does not parse**, at the key or level at fault, and the note then takes the levels from the settings. A name beside `checkSeverities` that is not a note setting is reported too, but it is only ignored: the levels still apply.
4. The HTML and misplaced-attachment checks do not run at all while they are **Off** in settings and no override line turns them on, so a note property cannot turn them on.
5. The Properties panel shows a nested property as read-only text, so edit it in Source mode.

## Fix modes

The checks whose problems **Fix all unambiguous** can fix also have a **Fix** setting, shown under their severity. These are links to a missing note, links to a missing heading or block, frontmatter that does not parse or that YAML reads differently from how it is written, an unclosed code fence, an unquoted link in a property, an unterminated quote, a misplaced attachment, a name not stored in Unicode NFC, a name another platform refuses, and an enabled community plugin that is not installed.

1. **Report only** (the default): the problem is listed, and you fix it yourself.
2. **Fix automatically**: in continuous mode, the one quick fix is applied as soon as the problem is found. A check command applies it at the end of the check. A notice names each change and offers **Undo**.
3. **Fix after confirming**: the same fixes, but a preview lists them first and nothing changes until you confirm.

Only a problem with exactly one fix is ever changed, and the same rules as **Fix all unambiguous** decide which problems qualify. A problem with several candidates stays listed for you to choose. A note is left alone while you type in it, and is fixed once you switch to another tab. A problem that has no single fix is tried once, not on every keystroke. The setting is disabled while its check is **Off**.
