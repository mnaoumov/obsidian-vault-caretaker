# Moving from other plugins

## Moving from Vault Problems

`Vault Caretaker` was listed as `Vault Problems` (id `vault-problems`) until version 1.1.0. It now has its own id, `vault-caretaker`, so it installs beside the old plugin rather than updating it. On its first start it imports the settings of `Vault Problems` from `.obsidian/plugins/vault-problems/data.json`, when it has no settings of its own yet, and says so. The old file is left as it was. Then disable and uninstall `Vault Problems`, and assign again any hotkeys you had set for its commands.

## Moving from Consistent Attachments and Links

When `Vault Caretaker` starts in a vault that holds `.obsidian/plugins/consistent-attachments-and-links/data.json`, it offers to import those settings, with **Import** and **Dismiss**. The notice names every setting that cannot carry over: **Include paths**, and any **Exclude paths** entry that does not compile. Every other **Exclude paths** entry, regular expressions included, carries over to **Ignore paths in Problems** as written, since both plugins read the same path syntax. Either answer is remembered. Closing the notice answers nothing, so the offer comes back at the next start. The **Offer to import `Consistent Attachments and Links` settings** toggle brings it back after an answer. The old file is left as it was. [The parity table](https://github.com/mnaoumov/obsidian-vault-caretaker/blob/HEAD/docs/consistent-attachments-and-links-parity.md) maps each setting.
