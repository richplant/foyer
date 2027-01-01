# Foyer native messaging protocol

The extension (`foyer@richplant.github.io`) talks to the host (`foyer-host`, native messaging name `io.github.richplant.foyer`) over Firefox native messaging.

Each message is a 32-bit native-endian length, followed by that many bytes of UTF-8 JSON. Either side drops any message larger than 1 MiB. Every message is an object with a `type`, and unknown types are logged and ignored.

Protocol version: **1**.

## Extension → host

| type | fields | meaning |
|---|---|---|
| `hello` | `version: 1` | First message on every connection. |
| `state` | `tray: {count, dot, muted, stale}`, `workspaceCount`, `notificationsEnabled` | Totals for the tray icon. Sent on every change and again after a reconnect. `count` already leaves out muted services. `muted` means everything is muted. `stale` means some service hasn't reported for 10 minutes while loaded. `notificationsEnabled` is the app-wide setting, shown as a tick in the tray menu. |
| `notify` | `items: [{serviceId, title, body}]` | Raise one desktop notification per item. `title` is already formatted, for example `Acme · Teams: 2 new`, or with a workspace prefix when there's more than one workspace. Clicking a notification should send `show` with its `serviceId`. |
| `openExternal` | `url` | Open in the system's default browser (OpenURI portal, `xdg-open` outside Flatpak). Only `http:`, `https:`, `mailto:` and `tel:` URLs are sent. The host must refuse anything else. |
| `window` | `visible` | The window was hidden (minimised) or shown. |
| `autostart` | `enabled` | Start at login on or off, from settings or the first run. The host asks the Background portal (outside Flatpak it writes an XDG autostart entry). |

## Host → extension

| type | fields | meaning |
|---|---|---|
| `trayAvailable` | `available` | Whether a StatusNotifierItem host took the icon. While `false`, the extension refuses to hide the window. When the port drops, the extension treats the tray as unavailable. |
| `show` | `serviceId` or `null` | Bring the window back, switching to the service if one is given. The host raises the window first with an XDG activation token. |
| `toggle` | | Show if hidden or unfocused, otherwise hide. |
| `setGlobal` | `muted?`, `notificationsEnabled?` | Changes from the tray menu. Saved to the synced config. |
| `quit` | | Close every Foyer window, which ends Firefox. |

## Connection

The extension connects at start-up and reconnects after a disconnect, waiting 1, 2, 4, 8, 16 and then 30 seconds between tries. The wait resets once a message arrives. While disconnected:
- `state` is kept and re-sent on reconnect
- `notify` is dropped
- `openExternal` falls back to a Foyer pop-up window in the default container, so the link isn't lost
