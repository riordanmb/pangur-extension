# Pangur browser extension: source

This is the whole source of one release of Pangur's browser extension: what
the Chrome Web Store and Firefox Add-ons packages of the same version were
built from, and the code to build them again. It includes Zotero's translation
code and translators, so building needs no download from Zotero.

The extension is free software under the GNU Affero General Public License,
version 3 or any later version (`extension/LICENSE`). `extension/NOTICE`
credits the work by others in it. Pangur itself, the service at
https://pangur.io that the extension saves to, is a separate program and is
not part of this source.

## Build

You need Node 24 with npm 11, and the `zip` command. The build was last
checked on macOS 27 and on Debian 12 (arm64).

```bash
cd extension
npm ci
npm run build
```

That writes:

- `extension/dist/store/chrome/` and `extension/dist/pangur-chrome-<version>.zip`
- `extension/dist/store/firefox/` and `extension/dist/pangur-firefox-<version>.zip`

Every file in them is the same as in the published package of that version. The
code is bundled by esbuild and is not minified. To try a build, load
`dist/store/chrome` from `chrome://extensions` (Developer mode, Load
unpacked), or `dist/store/firefox/manifest.json` from `about:debugging`.

`npm test` runs the tests.

## What is here

- `extension/src/`: the extension. `src/popup.js` is the window the toolbar
  button opens, `src/detect.js` the script that reads a page's type for the
  button's icon, and `src/background.js` the worker that saves.
- `extension/src/zotero/`: what lets Zotero's translators run in Chrome's
  sandboxed page. The Firefox build has no translators.
- `extension/scripts/`: the build. `licences.mjs` leaves out any translator
  that states no licence.
- `extension/vendor/zotero/`: Zotero's `translate` and `utilities`, unaltered,
  and its translators, less those that state no licence. Each folder's `COMMIT`
  file names the commit in Zotero's own repository.
- `frontend/` and `shared/`: five files of Pangur's web app that the build and
  the tests take in (the icons, and the table of item types and file types).
  They are under the same licence here, but for the icons, which are
  Phosphor's, under the MIT licence.
