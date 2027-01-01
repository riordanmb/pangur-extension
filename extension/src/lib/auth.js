// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Signing in, with the OAuth device grant — the same flow and client as
 * `zcp login`. The extension asks Keycloak for a code, opens the page where
 * the user approves it (already signed in to Pangur in this browser, that is
 * one click), and waits. It never sees a password. Tokens stay in the
 * extension's own database (vault.js); the refresh token is offline, so it survives a
 * browser restart.
 */

import { CLIENT_ID, ISSUER, SCOPES } from "./config.js";

const KEY = "pangur.tokens";

export class SignedOut extends Error {
  constructor(message) {
    super(message);
    this.name = "SignedOut";
  }
}

/** Bytes as unpadded URL-safe base64, the form PKCE uses. */
function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function makeAuth(storage, fetchImpl = fetch) {
  const endpoint = (p) => `${ISSUER}/protocol/openid-connect/${p}`;
  const form = (data) => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(data).toString(),
  });

  async function save(tokens) {
    const value = {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || "",
      expires_at: Date.now() + ((tokens.expires_in || 60) - 30) * 1000,
    };
    await storage.set({ [KEY]: value });
    return value;
  }

  async function load() {
    return (await storage.get(KEY))[KEY] || null;
  }

  /** The signed-in account's id (`sub`, as in its tokens), which a link
   *  carries so Pangur opens it as this account (`?as=`). "" when unknown. */
  async function accountId() {
    const tokens = await load();
    try {
      const part = (tokens?.access_token || "").split(".")[1] || "";
      const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
      return String(JSON.parse(json).sub || "");
    } catch {
      return "";
    }
  }

  /** Ask for a code: `{user_code, verification_uri_complete, device_code, interval, expires_in, code_verifier}`. */
  async function startDeviceLogin() {
    // The client requires PKCE: the challenge goes with the request for a
    // code, and the verifier it was made from goes with each request for tokens.
    const code_verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code_verifier));
    const resp = await fetchImpl(endpoint("auth/device"), form({
      client_id: CLIENT_ID, scope: SCOPES,
      code_challenge: base64url(new Uint8Array(digest)), code_challenge_method: "S256",
    }));
    if (!resp.ok) throw new Error(`Pangur's sign-in did not answer (${resp.status}). Try again in a minute.`);
    return { ...(await resp.json()), code_verifier };
  }

  /** Wait for the user to approve the code. Resolves once tokens are saved. */
  async function finishDeviceLogin(started, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now } = {}) {
    let interval = (started.interval || 5) * 1000;
    const deadline = now() + (started.expires_in || 600) * 1000;
    while (now() < deadline) {
      await sleep(interval);
      const resp = await fetchImpl(endpoint("token"), form({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: started.device_code, client_id: CLIENT_ID,
        ...(started.code_verifier ? { code_verifier: started.code_verifier } : {}),
      }));
      const body = await resp.json().catch(() => ({}));
      if (resp.ok) return save(body);
      if (body.error === "authorization_pending") continue;
      if (body.error === "slow_down") { interval += 5000; continue; }
      if (body.error === "access_denied") throw new Error("Sign-in was declined.");
      if (body.error === "expired_token") break;
      throw new Error(body.error_description || "Sign-in failed. Try again.");
    }
    throw new Error("The sign-in code expired. Try again.");
  }

  /** A current access token, refreshed when it is near its end. */
  async function accessToken({ force = false } = {}) {
    const tokens = await load();
    if (!tokens) throw new SignedOut("Not signed in.");
    if (!force && tokens.expires_at > Date.now()) return tokens.access_token;
    if (!tokens.refresh_token) throw new SignedOut("Not signed in.");
    const resp = await fetchImpl(endpoint("token"), form({
      grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: CLIENT_ID,
    }));
    if (!resp.ok) {
      await storage.remove(KEY);
      throw new SignedOut("Your sign-in has ended. Sign in again.");
    }
    return (await save(await resp.json())).access_token;
  }

  async function signedIn() {
    return !!(await load());
  }

  async function signOut() {
    const tokens = await load();
    await storage.remove(KEY);
    if (tokens?.refresh_token) {
      // Ends the session at Keycloak too; best-effort.
      await fetchImpl(endpoint("logout"), form({ client_id: CLIENT_ID, refresh_token: tokens.refresh_token }))
        .catch(() => {});
    }
  }

  return { startDeviceLogin, finishDeviceLogin, accessToken, signedIn, signOut, accountId };
}
