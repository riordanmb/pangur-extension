// What the iOS share script may be built from. These files are Pangur's own
// work throughout, so Pangur may use them in its iOS app under its own terms
// as well as here under the AGPL. Nothing adapted from Zotero may join them,
// and nobody else's change to them may be taken without the right to do the
// same (LICENSING.md, "The iOS share script").
//
// SPDX-License-Identifier: AGPL-3.0-or-later
export const IOS_SOURCES = ["src/share-ios.js", "src/lib/captions.js", "src/lib/files.js", "src/lib/metadata.js"];

/** The files an esbuild metafile took in beyond those. */
export const iosStrays = (metafile) => Object.keys(metafile.inputs).filter((f) => !IOS_SOURCES.includes(f));
