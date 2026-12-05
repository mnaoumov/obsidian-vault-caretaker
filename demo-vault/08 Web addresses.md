# Web addresses

`Vault Caretaker` can ask each website your notes link to whether the page still opens. It is off by default, because it sends a request to every linked site.

## Check the sample links

The [links note](<./Materials/08 Web addresses/Links.md>) holds one address of each kind. This button turns the check on and checks that folder:

```code-button
---
caption: Turn on web address checks and check the links note
---
const plugin = app.plugins.getPlugin('vault-caretaker');
await plugin.settingsComponent.editAndSave((settings) => {
  settings.isExternalUrlCheckEnabled = true;
});
await plugin.runCheck({ kind: 'folder', path: 'Materials/08 Web addresses' });
```

Manual equivalent: in the settings of `Vault Caretaker`, turn on **Check web addresses**, then right-click `Materials/08 Web addresses` in the file explorer and choose **Check for problems**.

The Problems view lists:

1. The page that does not exist, as an **Error**.
2. The repository linked over `http`, as **Moved**, because `GitHub` sends it to `https` for good.
3. The `.invalid` address, as **Unreachable**. Such a name never exists, but the same row appears for a site that needs a VPN.

The `obsidian.md` link opens, so it is not listed. The `localhost` link is skipped, because only this device can open it.

## Try the quick fixes

Choose **Quick fixes** on a row:

1. On the moved link, **Use** with the new `https` address puts the new address in the note.
2. On the gone link, **Use the Wayback Machine copy** links the archived copy instead.
3. On any row, **Ignore this address** or **Ignore every address on ...** adds it to **Web addresses to skip** in the settings, and its row goes away.

Each edit of a note offers **Undo**.

## Choose what is reported

Each kind of answer has its own setting: **Error**, **Warning** or **Do not report**. Only a page the site says does not exist is an error by default. A site that asks for a sign-in, or one that does not answer, may still open in your browser, so those are warnings.
