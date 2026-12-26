# Start here

%% docs-site: vault-only %%

This vault demonstrates [Vault Caretaker](https://github.com/mnaoumov/obsidian-vault-caretaker/), live link analysis for [Obsidian](https://obsidian.md/).

%% docs-site: end %%

%% docs-site: site-only

[Vault Caretaker](https://community.obsidian.md/plugins/vault-caretaker) is an [Obsidian](https://obsidian.md/) plugin that catches a broken link or broken properties (frontmatter) the moment they break, fixes what is unambiguous, and lists every vault problem in one view with quick fixes.

%%

The engine records every note's links, embeds, links in properties (the YAML frontmatter at the top of the note) and reference-style links. When a note, heading, block or attachment stops resolving after an edit, it reports the new break immediately.

## Your first minute

Open [01 Live links](<./01 Live links.md>) and press **Change the linked heading**. A notice names the link that just broke. Press **Restore the linked heading** to repair it.

The `</>` toggle beside a code button reveals its code. Every button also states its manual equivalent, so you can reproduce the edit yourself.

Then open [02 Automatic repairs](<./02 Automatic repairs.md>) to edit a heading or a block id, move a heading and block between notes, and undo the rewritten links. That walkthrough also demonstrates the **Automatically repair links** setting.

Open [03 Problems](<./03 Problems.md>) for the live list, source navigation, quick fixes, filters and ignored paths.

Open [04 Syntax checks](<./04 Syntax checks.md>) for YAML and Markdown mistakes that silently change a note's meaning.

Open [05 HTML problems](<./05 HTML problems.md>) for HTML tags that Obsidian does not know or removes when it renders a note.

Open [06 Path and attachment checks](<./06 Path and attachment checks.md>) for names a platform cannot store or a link cannot reach, and attachments kept outside their folder.

Open [07 Check modes](<./07 Check modes.md>) to check one file, one folder or the entire vault when you ask, and to export the problems to a note.

Open [08 Web addresses](<./08 Web addresses.md>) to check whether the websites your notes link to still open.

Open [09 Severity and fix modes](<./09 Severity and fix modes.md>) to set each check's level, per path or per note, and to let a check fix its problems by itself.

Open [10 Community plugin check](<./10 Community plugin check.md>) for enabled community plugins that are not installed.

Open [12 Property schemas](<./12 Property schemas.md>) to hold notes' properties to JSON Schema files kept in the vault.

Open [13 Readable block ids](<./13 Readable block ids.md>) to give blocks ids made of their own words, and rename an id with every link to it.

Open [14 Spelling in names](<./14 Spelling in names.md>) to check the spelling of file and folder names, in several languages at once.

Open [11 Moving from other plugins](<./11 Moving from other plugins.md>) if you used `Vault Problems` or `Consistent Attachments and Links`.

## Materials

The [source note](<./Materials/01 Live links/Source.md>) and [target note](<./Materials/01 Live links/Target.md>) supply the walkthrough's linked material.
