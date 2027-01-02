# Foyer

Foyer keeps your web messaging, mail and chat services (Slack, Microsoft Teams, Gmail, Outlook, WhatsApp, Discord and more) in one window on the Linux desktop. A sidebar groups them into sections, for example one per client, with unread counts on every service and section and in the tray.

Foyer is built on Firefox. It runs the official Firefox release on a profile of its own, with a sidebar extension and a small tray helper. Because it's a real browser, **your password manager and privacy extensions work inside every service.**

![Foyer's sidebar with services grouped into sections](packaging/screenshots/main.png)

## What it does

- **Each service in its own container.** Every service has its own cookies, storage and cache, so two Slack workspaces or three Gmail accounts stay signed in side by side.
- **Tell services apart at a glance.** Each service shows its site's own icon (taken from the page once it has loaded), or an icon you upload, with an optional mark to tell two accounts apart. Set the icon size in Settings; it applies to this computer only.
- **Light, dark or the desktop's.** Choose the colour scheme for Foyer's window and sidebar in Settings, and override it for a single service whose page should differ. Both apply to this computer only. Pages change colour only if their site supports light and dark.
- **Unread counts** on each service, section and workspace, and in the tray icon. Services that can only say "something new" show a dot.
- **Notifications** from Foyer itself, titled with the section and service ("Acme · Teams: 2 new"). Mute a service, a section, a workspace or everything, and turn notifications off at any of those levels.
- **Close to the tray.** Hiding minimises the window; the tray icon shows it again. Foyer can start at login.
- **Links open in your usual browser.** Sign-in pages stay inside the service.
- **Workspaces** appear once you add a second one.
- **Sync** your sections and services to your other computers with Firefox Sync.
- **Import** from Ferdium (an account or an export file), Zen, a bookmarks file, or a Foyer export.

## Install

Foyer is packaged as a Flatpak for x86_64. Until it's on Flathub, install it from Foyer's own signed Flatpak repository:

```sh
flatpak install --user https://richplant.github.io/foyer/foyer.flatpakref
flatpak run io.github.richplant.Foyer
```

This adds the repository as the `foyer` remote, plus Flathub for the runtime Foyer needs. Firefox itself is downloaded from Mozilla during the install. `flatpak update` brings new Foyer releases, and the Foyer extension also updates itself, like any Firefox add-on.

To build it from this repository instead:

```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak-builder --user --install --install-deps-from=flathub --force-clean build packaging/io.github.richplant.Foyer.yml
```

### Tray icon

Foyer's tray icon uses the freedesktop StatusNotifierItem standard. KDE Plasma and most other desktops show it. **GNOME needs the [AppIndicator and KStatusNotifierItem Support](https://extensions.gnome.org/extension/615/appindicator-support/) extension.** Without a tray, Foyer keeps its window open instead of hiding, and notifications still work.

### Camera and microphone

Calls use the camera portal. If you refused camera access once, allow it again in your desktop's app permissions, or with `flatpak permission-set devices camera io.github.richplant.Foyer yes`.

## Syncing between computers

Foyer's setup (workspaces, sections, services, marks, custom icons, and mute and notification settings) travels through Firefox Sync. Sign in from Firefox's menu (☰) in Foyer's window. Sign-ins to the services themselves don't sync: sign in to each service once on each computer.

**Use a separate Mozilla account for Foyer** if you also use Firefox as your everyday browser with Sync. Signing both in to the same account would mix Foyer's history, bookmarks and add-ons with your browser's.

## Privacy

- Foyer collects nothing. Firefox's telemetry and studies are turned off by policy.
- Only two things leave your computer, both because you asked: your Foyer setup, through Firefox Sync if you turn it on, and, if you import from a Ferdium account, your email and a hash of your password, sent to the Ferdium server you chose (Firefox asks first). The password isn't stored.
- Site notifications are blocked; only Foyer's own notifications reach your desktop.
- **Every extension is opt-in.** The first-run walkthrough suggests uBlock Origin, Privacy Badger and a password manager, all unticked. Nothing is installed unless you choose it.
- Containers keep the services' cookies and storage apart. Site permissions (camera, microphone) are set per site and shared between containers, so allowing the camera for one service's site allows it for every container on that site.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md): how the pieces fit, how to run the tests, and how to add unread detection for a new service.

## Licence

Foyer is licensed under the [Mozilla Public License 2.0](LICENSE). Firefox is a trademark of the Mozilla Foundation; Foyer is not made or endorsed by Mozilla. The bundled [tldts](https://github.com/remusao/tldts) library is MIT-licensed.
