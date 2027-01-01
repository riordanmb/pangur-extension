// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The type marks: the web app's own (frontend/src/lib/itemFields.ts maps an
 * item type to a Phosphor glyph), so a book looks the same in the toolbar,
 * the popup and the library. The build renders each one (scripts/build.mjs):
 *
 *   icons/type/<name>-16.png, -32.png  the toolbar button: the glyph with a
 *                                      small Pangur beside it;
 *   icons/glyph/<name>.svg             the glyph alone, for the popup.
 */

import { iconForItemType, KNOWN_ITEM_TYPES } from "../../../frontend/src/lib/itemFields.ts";

/** Each type in words, as the popup and the button's tooltip name it. */
export const TYPE_NAMES = {
  journalArticle: "Journal article", book: "Book", bookSection: "Book chapter",
  conferencePaper: "Conference paper", thesis: "Thesis", report: "Report",
  preprint: "Preprint", webpage: "Web page", document: "Document",
  newspaperArticle: "Newspaper article", magazineArticle: "Magazine article", blogPost: "Blog post",
  forumPost: "Forum post", encyclopediaArticle: "Encyclopaedia article", videoRecording: "Video",
  film: "Film", audioRecording: "Recording", podcast: "Podcast", tvBroadcast: "Television broadcast",
  radioBroadcast: "Radio broadcast", computerProgram: "Software", artwork: "Artwork", dataset: "Dataset",
  map: "Map", presentation: "Presentation", manuscript: "Manuscript", letter: "Letter",
  patent: "Patent", interview: "Interview", case: "Legal case", statute: "Statute",
  dictionaryEntry: "Dictionary entry", email: "Email", multiple: "Several works",
};

export const typeName = (itemType) => TYPE_NAMES[itemType] || itemType || "";

/** Zotero's word for a page that lists several works. */
export const MULTIPLE = "multiple";

/** The glyph's name for a type ("" for none: the plain toolbar button). */
export function glyphFor(itemType) {
  if (!itemType) return "";
  if (itemType === MULTIPLE) return "folder";
  return iconForItemType(itemType);
}

/** The glyphs the popup draws beside the type marks. */
export const EXTRA_GLYPHS = ["folder", "attach", "document", "search", "warning", "check", "type-video"];

/** Every glyph the build renders. */
export const ALL_GLYPHS = [...new Set([...KNOWN_ITEM_TYPES.map(iconForItemType), ...EXTRA_GLYPHS])];

/** `action.setIcon` paths for a type, or the plain button. */
export function toolbarIcon(itemType) {
  const name = glyphFor(itemType);
  if (!name) return { 16: "icons/icon-16.png", 32: "icons/icon-32.png" };
  return { 16: `icons/type/${name}-16.png`, 32: `icons/type/${name}-32.png` };
}

/** The popup's mark for a glyph, coloured by CSS (`.glyph`). */
export function glyphUrl(name) {
  return `icons/glyph/${name}.svg`;
}
