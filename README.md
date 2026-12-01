# Ponder Source Unhosted Web Apps Distro

A Nextcloud launcher that runs Ponder Source web apps in sandboxed frames and stores their data with the current Nextcloud account.

## Licensing

The [redistribution inventory](LICENSING.md) lists the terms, source revisions and outstanding permissions for all bundled apps. The archive includes the inventory and the license texts and notices.

## Prototype

The package contains eleven pinned app bundles. Litewrite, Focus, and Webmarks use their original interfaces and save to the current Nextcloud account through the launcher bridge. Focus imports tasks created with the earlier bundle. Todonna awaits confirmation of its redistribution terms. Hyperdraft remains available independently on Ponder Source and Atomic. Sharesome uses Nextcloud public file links. Inspektor navigates Nextcloud Files metadata. Inbox RS can attach files picked from Nextcloud. Data made in the Atomic catalog apps lives in Atomic and is independent of this installation.

## Webmarks storage

The launcher provides an rs.js backend through its private iframe channel. Webmarks uses the signed-in Nextcloud session and saves bookmark documents as ordinary Nextcloud files under `remoteStorage/bookmarks/archive/`. The launcher includes the backend and works with Nextcloud’s built-in file storage. The standalone Webmarks site uses the remoteStorage server selected there.

On the first launch, the launcher copies bookmarks from its earlier app-data format. When a bookmark file for the same URL already exists, that file takes precedence. The earlier records remain in app data.

## Build and install on a test instance

Run `node scripts/package.mjs` with Node.js 20 or newer. The build fetches the pinned source bundles and verifies their SHA-384 digests. Runtime does not download code from those URLs. The build writes the Nextcloud app directory and an unsigned tar archive in `dist/`. Use an empty output directory on subsequent builds.

Copy `dist/unhosted_web_apps` into your test server's custom apps directory, enable it with `occ app:enable unhosted_web_apps`, then open **Unhosted Web Apps** as a regular user.

Each sandbox has a private message channel with the launcher. The storage controller accepts requests under Nextcloud's authenticated session and CSRF validation. It keeps rows for the other bundled apps in application data by user and app. This prototype requires an HTTPS Nextcloud instance for browser integrity checks and proper session handling.

Before App Store distribution, verify the supported Nextcloud versions on real instances, complete the upstream license and attribution review, then sign the release archive with the Nextcloud App Store certificate.
