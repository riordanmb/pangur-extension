// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { makeVault } from "../src/lib/vault.js";

/** As much of IndexedDB as the vault asks for; store-check.mjs uses the browsers' own. */
function fakeIdb() {
  const kept = new Map();
  let made = false;
  const later = (o, name) => queueMicrotask(() => o[name]?.());
  const store = {
    get: (k) => ({ result: kept.get(k) }),
    put: (v, k) => { kept.set(k, v); return { result: k }; },
    delete: (k) => { kept.delete(k); return {}; },
  };
  const db = {
    createObjectStore() { made = true; }, close() {},
    transaction() { const tx = { objectStore: () => store }; later(tx, "oncomplete"); return tx; },
  };
  return { kept, open() {
    const o = { result: db };
    queueMicrotask(() => { if (!made) o.onupgradeneeded(); o.onsuccess(); });
    return o;
  } };
}

function oldStorage(held = {}) {
  return { held, get: async (k) => (k in held ? { [k]: held[k] } : {}), remove: async (k) => { delete held[k]; } };
}

describe("where the sign-in is kept", () => {
  it("keeps, gives back and forgets, and puts nothing in the browser's storage", async () => {
    const old = oldStorage(), vault = makeVault(old, fakeIdb());
    expect(await vault.get("t")).toEqual({});
    await vault.set({ t: { refresh_token: "r" } });
    expect(await vault.get("t")).toEqual({ t: { refresh_token: "r" } });
    expect(old.held).toEqual({});
    await vault.remove("t");
    expect(await vault.get("t")).toEqual({});
  });

  it("moves across what an earlier version left, and takes it away from there", async () => {
    const old = oldStorage({ t: { refresh_token: "r" } }), idb = fakeIdb(), vault = makeVault(old, idb);
    expect(await vault.get("t")).toEqual({ t: { refresh_token: "r" } });
    expect(old.held).toEqual({});
    expect(idb.kept.get("t")).toEqual({ refresh_token: "r" });
  });

  it("forgets an earlier version's too", async () => {
    const old = oldStorage({ t: 1 });
    await makeVault(old, fakeIdb()).remove("t");
    expect(old.held).toEqual({});
  });
});
