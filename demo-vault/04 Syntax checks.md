# Syntax checks

Some typing mistakes change what a note means without any visible error. `Vault Caretaker` reports them in the Problems view and underlines them in the editor.

## A quote that swallows properties

The [fixture note](<./Materials/04 Syntax checks/Note.md>) has a quoted `title` and a `tags` list. Drop the closing quote of its title:

```codescript-toolkit-button
---
caption: Drop the closing quote
---
await require('/demoSetup.ts').setTitleQuote(app, false);
```

Manual equivalent: open the fixture note in Source mode and delete the `"` at the end of its `title` line.

The quoted value now runs into the next lines, so Obsidian no longer reads the note's properties, and its `tags` silently disappear. Open [03 Problems](<./03 Problems.md>): the problem names the line and how many property lines it swallowed. Choose **Quick fixes**, then **Close the quote at the end of line 2**. The notice offers **Undo**. Or restore the note with this button:

```codescript-toolkit-button
---
caption: Restore the closing quote
---
await require('/demoSetup.ts').setTitleQuote(app, true);
```

## Other checks

1. Frontmatter that does not parse as YAML is reported at the line of the error, because Obsidian then ignores every property in it.
2. A link destination with no closing `)`, such as `[text](Note.md`, shows as plain text.
3. A code span with no closing backticks in its paragraph shows its backticks literally.
4. A `%%` comment opener with no closer hides the rest of the note.
5. A code block fence with no closing fence turns the rest of the note into code, so its links and headings stop working. Its quick fix adds the matching closing fence at the end of the note, with **Undo**.
6. A property key that appears twice is reported at its second occurrence, because Obsidian then rejects every property of the note and shows **Invalid properties**.
7. A reference definition such as `[label]: Note.md` whose label an earlier definition already uses, compared without case, is a warning: Obsidian keeps the first one and ignores the later one.
8. A property value written as a bare wikilink, such as `related: [[Note]]`, is read by YAML as a list inside a list, so the property links to nothing. Its quick fix wraps the link in double quotes, `related: "[[Note]]"`, with **Undo**.

The checks skip fenced code blocks (inside a quote or a list item too), indented code blocks, HTML comments and code spans, and choose **syntax** in **Problem kind** to list only these problems. They read the note's text, so they work in Reading view, Live Preview and Source mode alike.

## Every syntax check

Some mistakes change what a note means without any visible error, so they are reported as problems too:

1. A quoted property value whose closing quote is missing, so it swallows the property lines after it and Obsidian drops the note's properties. Its quick fix closes the quote at the end of the line.
2. Frontmatter that does not parse as YAML, reported at the line of the error. When the value opens with a character YAML reserves (`@`, `%` or a backtick), its quick fix wraps the value in double quotes.
3. A link destination with no closing `)`, which shows as plain text.
4. A code span with no closing backticks in its paragraph.
5. A `%%` comment opener with no closer, which hides the rest of the note.
6. A code block fence (```` ``` ```` or `~~~`) with no closing fence, which turns the rest of the note into code and hides its links and headings. Its quick fix adds the matching closing fence at the end of the note.
7. A property key that appears twice, reported at its second occurrence. Obsidian then rejects the whole YAML block, so none of the note's properties apply.
8. A reference definition (`[label]: destination`) whose label an earlier definition already uses, compared without case. Obsidian uses the first one and ignores this one, so it is reported as a warning.
9. A property value or list item written as a bare wikilink, such as `related: [[Note]]`. YAML reads it as a list inside a list, so Obsidian does not take it as a link. Its quick fix wraps the link in double quotes.
10. A YAML warning in a note's properties, which Obsidian only prints to its developer console. The common one is an unquoted value that opens with `!`, such as `title: !2021-02-05 Note`: YAML reads `!2021-02-05` as a tag and drops it, so the title becomes `Note`. It is reported as a warning, and its quick fix wraps the tag and the value in double quotes.

They appear in the Problems view under the **syntax** kind and as editor underlines. Code blocks, HTML comments and code spans are skipped.
