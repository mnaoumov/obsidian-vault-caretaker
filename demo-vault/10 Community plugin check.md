# Community plugin check

Obsidian loads the community plugins listed in `community-plugins.json` in the vault's config folder (`.obsidian` by default). An id listed there with no installed plugin is skipped at startup with no notice, so the plugin never loads and nothing says why. Such an id is often left over after a plugin changed its id, or after its folder was deleted by hand.

Each such id is a **Warning** row under the **community-plugin** kind, grouped under that file, because it can also be a plugin that has not finished syncing to this device yet. The check runs when the layout is ready and again whenever a plugin is installed, enabled, disabled or uninstalled. The quick fix removes the id from the enabled list through Obsidian's own plugin manager, which rewrites the file; **Undo** puts it back.

Manual check: in the vault's config folder, add an id that is not installed, such as `"no-such-plugin"`, to `community-plugins.json`, then restart Obsidian. The Problems view lists it under `community-plugins.json`.
