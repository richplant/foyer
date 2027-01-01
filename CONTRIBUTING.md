# Contributing to Foyer

## How the pieces fit

| Part | Where | What it does |
|---|---|---|
| Extension | `extension/` | The sidebar, settings, first run, imports, containers and tabs, unread detection, link handling. Manifest V3, no build step. |
| Host | `host/foyer_host/` | `foyer-host`: the tray icon (StatusNotifierItem), its menu, notifications, raising the window, start at login. Firefox starts it through native messaging. `foyer`: the launcher that prepares the profile and starts Firefox. |
| Profile | `host/foyer_host/profile/` | `policies.json` (installed into Firefox's `distribution/` folder) and `userChrome.css`. |
| Packaging | `packaging/` | The Flatpak manifest, desktop entry, AppStream metainfo and icons. |

The extension and the host talk over native messaging; the messages are in [host/PROTOCOL.md](host/PROTOCOL.md).

## Running the tests

```sh
npm ci
npm test          # extension unit tests (node:test + jsdom)
npm run lint      # web-ext lint

cd host
python -m venv .venv && .venv/bin/pip install -e '.[test]'
.venv/bin/pytest -q   # needs dbus-daemon; the tests start a private bus
```

To try the extension by hand, load `extension/manifest.json` as a temporary add-on from `about:debugging` in a Firefox profile you don't mind filling with test services.

Fixtures and examples use made-up names only (Acme, Globex, `example.com`). Never commit real exports, addresses or account names.

## Adding unread detection for a service

Unread rules are data, in `extension/lib/rules.json`. Each rule has:

- `type`: a short id (`slack`), also used by the catalogue and importers
- `name` and `defaultUrl`
- `mode`: `count` (a number), `dot` (something new, no number) or `none`
- `title.count` / `title.dot`: a regular expression run on the page title. For `count`, the first group is the number.
- `dom`: `{ "selector": "...", "sum": true|false }`, read by the content script when the title doesn't carry the count. With `sum`, the count is the number of matching elements; otherwise it's the number in the first match's text. In `dot` mode, any match means "something new".
- `idps`: domains of the service's sign-in pages, which stay inside the service instead of opening in the browser
- `verified`: the date you checked the rule against the live service, or `null`

Steps:

1. Sign in to the service in a test profile and find where it shows unread messages: the title is best, then the page.
2. Add the rule to `rules.json`, and an entry to `extension/lib/catalogue.json` so people can pick it (`needs`: `none`, `team`, `host` or `url`).
3. Add cases to `extension/test/unread.test.js` with sample titles or a small HTML fixture, including "nothing unread".
4. If an importer should recognise it, add its Ferdium recipe id to the `RECIPES` map in `extension/lib/imports/ferdium.js`, or its host to `extension/lib/imports/guess.js`.
5. Run `npm test` and `npm run lint`, and set `verified` to today's date once it works against the real service.

## Keeping Firefox up to date

The Flatpak downloads Firefox from Mozilla when it is installed, at the version pinned in
`packaging/io.github.richplant.Foyer.yml`. Every Monday the *Flatpak updates* workflow checks
for a newer Firefox, and for newer versions of the pinned Python modules, and opens a pull
request for each, then starts CI on those pull requests (a pull request the workflow opens
doesn't start it by itself). Merging it and cutting a release ships the new Firefox; the
extension hasn't changed, so the release needs no signing.

The workflow needs the repository setting *Allow GitHub Actions to create and approve pull
requests* (Settings → Actions → General).

## Commits and pull requests

- Conventional Commits (`feat(extension): …`, `fix(host): …`), UK English.
- One concern per commit; tests with the change.
- Versions: the app version (the newest `<release>` in `packaging/io.github.richplant.Foyer.metainfo.xml`, also in `package.json` and `host/pyproject.toml`) names the release. The extension has its own version in `extension/manifest.json`: bump it only when something under `extension/` changes, because Mozilla signs each extension version once.
- Releases: add a `<release>` to the metainfo and bump the app version, bump the extension version if the extension changed, merge to `main`, and push a tag `vX.Y.Z` (the app version) on that commit. `release.yml` checks the tag is on `main` and matches the app version. If an earlier release holds a signed `foyer.xpi` of the current extension version with exactly the current files, it attaches that file again with no signing and no approval; if that version was signed but the files have changed, it fails and asks for a version bump; otherwise it signs the extension with Mozilla (unlisted). When it finishes, `pages.yml` publishes `updates.json`, the signed Flatpak repository built from the tag (`repo/`) and its install files (`foyer.flatpakref`, `foyer.flatpakrepo`) to GitHub Pages.
- If a release fails part-way, re-run its failed jobs: the signed `foyer.xpi` is kept as a workflow artifact right after signing, so a re-run attaches it instead of signing again. `pages.yml` can also be run by hand.
- If signing itself timed out while Mozilla was still reviewing, download the signed file from the Add-on Developer Hub once it's ready and attach it: `gh release create vX.Y.Z foyer.xpi` (or `gh release upload vX.Y.Z foyer.xpi`), then run `pages.yml`.
- The Flatpak repository is signed with a GPG key whose public half is `packaging/foyer-repo.asc` (embedded in the install files) and whose private half is the `FLATPAK_GPG_PRIVATE_KEY` secret of the `flatpak-repo` environment, which only `main` may use. `pages.yml` refuses to sign with a key that doesn't match the public key. Replacing the key means everyone who installed Foyer has to re-add the remote, so keep a backup of the private key.
- Repository settings: the "Release tags" ruleset lets only admins create, move or delete `v*` tags. The Mozilla keys (`AMO_JWT_ISSUER`, `AMO_JWT_SECRET`) are secrets of the `release` environment, which only `v*` tags may use and which needs the owner's approval: after pushing a tag, approve the waiting deployment on the run's page under Actions.
