# Moving from Vault Problems

`Vault Caretaker` was listed as `Vault Problems` (id `vault-problems`) until version 1.1.0. It now has its own id, `vault-caretaker`, so it installs beside the old plugin rather than updating it. On its first start it imports the settings of `Vault Problems` from `.obsidian/plugins/vault-problems/data.json`, when it has no settings of its own yet, and says so. The old file is left as it was. Then disable and uninstall `Vault Problems`, and assign again any hotkeys you had set for its commands.
