// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later

// Injected into the tab the user clicked on. Bundled as a script whose last
// value is what the popup reads, which is what scripting.executeScript
// returns: the page's record, and beside it the files the page links and the
// page as the reader sees it (kept as the reading copy of a page that is its
// own work: a news article, a blog post).
import { fileLinksIn, pageHtml } from "./lib/files.js";
import { extractMetadata } from "./lib/metadata.js";
import * as types from "./lib/pagetype.js";

globalThis.__pangurExtract = () => {
  const meta = extractMetadata(document, location.href, { contentType: document.contentType, types });
  const own = meta.isPdf || meta.isFile;
  return {
    meta,
    fileLinks: own ? [] : fileLinksIn(document, location.href),
    pageHtml: own ? "" : pageHtml(document),
    // The page whole, scripts and all, for Zotero's translators to read as
    // they read it in Zotero (src/lib/zotero.js). A huge page goes without.
    fullHtml: own ? "" : fullHtml(),
  };
};

function fullHtml(max = 8 * 1024 * 1024) {
  const html = document.documentElement ? document.documentElement.outerHTML : "";
  return html.length > max ? "" : html;
}
