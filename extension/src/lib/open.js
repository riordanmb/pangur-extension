// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/** "Open in Pangur": in the Mac app when it is installed, else on the web.
 *
 *  The app registers itself as this extension's native-messaging host
 *  (macos/Sources/ShellCore/NativeHost.swift) when it starts. A browser can
 *  only ask a host, never check for an app, so the open is the question: the
 *  host opens the page and answers ok, and with no host (no Mac app, another
 *  system, a browser without native messaging) the page opens in a tab. */

import { API_BASE } from "./config.js";

export const NATIVE_HOST = "io.pangur.mac";

/** The page's path on Pangur's origin ("/p/x/library?…"), or "" for any
 *  other address, which only the browser may open. */
export function sitePath(url) {
  return url.startsWith(`${API_BASE}/`) ? url.slice(API_BASE.length) : "";
}

export async function openInPangur(ext, url) {
  const path = sitePath(url);
  if (path && ext?.runtime?.sendNativeMessage) {
    try {
      const reply = await ext.runtime.sendNativeMessage(NATIVE_HOST, { type: "open", path });
      if (reply?.ok) return "app";
    } catch { /* no host here: the web, below */ }
  }
  await ext.tabs.create({ url });
  return "web";
}
