// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later

// Runs on every page as it loads, as Zotero's connector does, so the toolbar
// button shows what the page is before the reader clicks: the page's own
// reading of its type (lib/metadata.js) at once, and, where one of Zotero's
// site translators claims the address, the translator's (background.js asks
// for the page for that). A page that changes its address without loading
// (a search that updates in place) is read again.
import { extractMetadata } from "./lib/metadata.js";
import * as types from "./lib/pagetype.js";
import { ext } from "./lib/config.js";

function typeHere() {
  try {
    const meta = extractMetadata(document, location.href, { contentType: document.contentType, types });
    if (meta.isPdf) return "document";
    return meta.fields?.title ? meta.itemType || "webpage" : "webpage";
  } catch {
    return "webpage";
  }
}

let seen = "";
async function tell() {
  if (location.href === seen) return;
  seen = location.href;
  const answer = await ext.runtime.sendMessage({ type: "pageSeen", url: location.href, itemType: typeHere() }).catch(() => null);
  if (answer?.ok && answer.value?.wantHtml && location.href === seen) {
    const html = document.documentElement?.outerHTML || "";
    if (html.length <= 8 * 1024 * 1024) ext.runtime.sendMessage({ type: "pageHtml", url: seen, html }).catch(() => {});
  }
}

if (window.top === window) {
  tell();
  setInterval(tell, 1500);
}
