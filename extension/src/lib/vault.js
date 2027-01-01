// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Where the sign-in is kept: a database of the extension's own origin. The
 * browser's storage for extensions (`storage.local`) is open to content
 * scripts, so to whatever takes over the process of a page one runs in, and
 * Firefox has no way to close it. A content script has the page's origin,
 * and cannot open this.
 *
 * The same three calls as `storage.local`, for one key at a time. What an
 * earlier version left there (`old`) is moved across when first asked for.
 */

const STORE = "kept";

export function makeVault(old, idb = globalThis.indexedDB) {
  const run = (mode, act) => new Promise((resolve, reject) => {
    const opening = idb.open("pangur", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      const tx = db.transaction(STORE, mode);
      const asked = act(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(asked.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
  const set = async (values) => {
    for (const [key, value] of Object.entries(values)) await run("readwrite", (s) => s.put(value, key));
  };
  return {
    set,
    async get(key) {
      const kept = await run("readonly", (s) => s.get(key));
      if (kept !== undefined) return { [key]: kept };
      const left = (await old.get(key))[key];
      if (left === undefined) return {};
      await set({ [key]: left });
      await old.remove(key);
      return { [key]: left };
    },
    async remove(key) {
      await run("readwrite", (s) => s.delete(key));
      await old.remove(key);
    },
  };
}
