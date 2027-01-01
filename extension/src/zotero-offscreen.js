// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later

// The background's offscreen page (background.js): Zotero's translators'
// detection on a page as it loads, for the toolbar button. The sandbox and
// everything it asks for are the popup's (lib/zotero.js); one page is
// detected at a time.
import { ext } from "./lib/config.js";
import { translateInBrowser } from "./lib/zotero.js";

let queue = Promise.resolve();

ext.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== "zoteroDetect") return false;
  queue = queue.then(async () => {
    const res = await translateInBrowser({ html: msg.html, url: msg.url, ext, op: "detect", timeoutMs: 15_000 });
    reply({ itemType: res?.translator?.itemType || "" });
  }).catch(() => reply({ itemType: "" }));
  return true;
});
