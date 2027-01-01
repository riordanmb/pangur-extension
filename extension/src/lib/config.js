// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/** Where Pangur and its sign-in live. One build serves everyone. */
export const API_BASE = "https://pangur.io";
export const ISSUER = "https://auth.pangur.io/realms/zcp";
/** The public client with the OAuth device grant — the one `zcp login` uses. */
export const CLIENT_ID = "zcp-cli";
export const SCOPES = "openid profile email offline_access";

/** chrome.* in Chrome (promise-returning in MV3), browser.* in Firefox. */
export const ext = globalThis.browser ?? globalThis.chrome;
