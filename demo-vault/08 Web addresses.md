# Web addresses

`Vault Caretaker` can ask each website your notes link to whether the page still opens. It is off by default, because it sends a request to every linked site.

## Check the sample links

The [links note](<./Materials/08 Web addresses/Links.md>) holds one address of each kind. This button turns the check on and checks that folder:

```codescript-toolkit-button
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

Each kind of answer has its own level in the settings: **Error**, **Warning**, **Info**, **Suggestion** or **Off**. Only a page the site says does not exist is an error by default. A site that asks for a sign-in, or one that does not answer, may still open in your browser, so those are warnings.

## Every answer

Each address gets one of these answers:

1. **Gone**: the site says the page does not exist (HTTP 404 or 410).
2. **Moved**: the site sends it to another address for good (a permanent redirect).
3. **Needs sign-in**: the site asks for a sign-in, or refuses automated checks (HTTP 401 or 403). The page may still open in your browser.
4. **Site error**: the site answered with an error, such as HTTP 500.
5. **Unreachable**: no answer. The host name does not exist, the connection failed, or the site took too long. The page may need a VPN or a network this device is not on.
6. **Not checked**: an address on your own device or a private network (such as `localhost` or `192.168.1.1`), one on the **Web addresses to skip** list, or a site that limited the requests.

They appear in the Problems view under the **external-url** kind and as editor underlines.

## Quick fixes and the skip list

Quick fixes put the new address in place of a moved one, link the [Wayback Machine](https://web.archive.org/) copy of a gone one, or add the address or its whole host to **Web addresses to skip**. A host name there, such as `example.com`, also covers its subdomains. An address there skips exactly that page, and one ending in `*` skips every page under it.

## Timing and redirects

Answers are kept in memory for **Remember web address answers** hours (24 by default), so checking again soon sends no new requests. The **Web address timeout** (10 seconds by default) is how long a site has to answer. Requests to one site go one at a time with a short pause between them, and at most four sites are asked at once.

The check follows redirects itself, so it can tell a permanent move from a temporary one. On desktop it sends its requests with Node. On mobile they go through Obsidian's own `requestUrl`, which on Android hands back each redirect, so a move is reported there too. On iOS this has not been checked: if `requestUrl` follows a redirect by itself there, the check sees only the final page, and the move is not reported.

## Network use

With **Check web addresses** turned on, the plugin sends a `HEAD` request, and a `GET` request when `HEAD` is refused, to each website your checked notes link to. That uses data, and it tells each site which of its pages your notes link to. The body of each answer is not read and nothing is stored outside the current session. This check sends nothing over the network while the setting is off, and nothing to any other server. The one other thing the plugin downloads is a dictionary, when you turn on [spelling checks of names](<./14 Spelling in names.md>).
