// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/** The few Pangur endpoints the extension needs, with its sign-in attached. */

import { API_BASE, ext } from "./config.js";
import { SignedOut } from "./auth.js";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function makeApi(auth, fetchImpl = fetch) {
  async function send(path, init = {}, retry = true) {
    const token = await auth.accessToken();
    const headers = { Authorization: `Bearer ${token}`, "X-Pangur-Client": "clipper", ...(init.headers || {}) };
    const resp = await fetchImpl(`${API_BASE}${path}`, { ...init, headers });
    if (resp.status === 401 && retry) {
      await auth.accessToken({ force: true });
      return send(path, init, false);
    }
    if (resp.status === 401) throw new SignedOut("Your sign-in has ended. Sign in again.");
    if (!resp.ok) {
      let detail = "";
      try { detail = (await resp.json()).detail; } catch { /* not JSON */ }
      throw new ApiError(resp.status, typeof detail === "string" && detail
        ? detail : `Pangur answered ${resp.status}.`);
    }
    return resp.json();
  }
  const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const qs = (params) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
    return q.toString() ? `?${q}` : "";
  };

  /** A ticketed upload, as the app itself sends its files: one PUT when the
   *  file fits in a request body, `PUT {url}/parts/{n}` for each slice and
   *  then `POST {url}/complete` when it does not (a part that drops is sent
   *  again), so no single request has to carry more than the internet
   *  between the reader and Pangur will take in one go. A service worker
   *  has no XMLHttpRequest, so progress is by part, kept fine by sending
   *  parts of at most 8 MB. The quiet call every 20s keeps the worker
   *  alive through a slow part, as a storage write alone is not work the
   *  browser counts. */
  async function putToTicket(uploadUrl, blob, contentType, onProgress, partMb) {
    const partBytes = Math.min(partMb || 50, 8) * 1024 * 1024;
    const beat = ext?.runtime ? setInterval(() => { ext.runtime.getPlatformInfo(); }, 20000) : 0;
    const put = async (url, body) => {
      const resp = await fetchImpl(url, {
        method: "PUT", ...(contentType ? { headers: { "Content-Type": contentType } } : {}), body,
      });
      if (!resp.ok) {
        let detail = "";
        try { detail = (await resp.json()).detail; } catch { /* plain */ }
        throw new ApiError(resp.status, detail || `Pangur answered ${resp.status}.`);
      }
      const text = await resp.text();
      return text ? JSON.parse(text) : {};
    };
    try {
      if (blob.size <= partBytes) {
        const out = await put(uploadUrl, blob);
        onProgress?.(100);
        return out;
      }
      const total = Math.max(1, blob.size);
      let done = 0;
      let n = 0;
      for (let start = 0; start < blob.size; start += partBytes) {
        n += 1;
        const end = Math.min(blob.size, start + partBytes);
        const slice = blob.slice(start, end, contentType);
        for (let attempt = 0; ; attempt++) {
          try {
            await put(`${uploadUrl}/parts/${n}`, slice);
            break;
          } catch (e) {
            // A 4xx is the server's verdict on the part; a dropped connection is not.
            if ((e instanceof ApiError && e.status >= 400 && e.status < 500) || attempt >= 2) throw e;
            await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
          }
        }
        done += end - start;
        onProgress?.(Math.min(99, Math.round((100 * done) / total)));
      }
      const resp = await fetchImpl(`${uploadUrl}/complete`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ parts: n }),
      });
      if (!resp.ok) {
        let detail = "";
        try { detail = (await resp.json()).detail; } catch { /* plain */ }
        throw new ApiError(resp.status, detail || `Pangur answered ${resp.status}.`);
      }
      onProgress?.(100);
      const text = await resp.text();
      return text ? JSON.parse(text) : {};
    } finally {
      if (beat) clearInterval(beat);
    }
  }

  return {
    me: () => send("/api/me"),
    /** The account's projects, the default first. */
    projects: async () => {
      const all = await send("/api/connections");
      return all.filter((c) => c.hosted).sort((a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0));
    },
    collections: (connectionId) => send(`/api/library/collections${qs({ connection_id: connectionId })}`),
    exists: ({ doi, isbn, title }, connectionId) =>
      send(`/api/library/exists${qs({ doi, isbn, title, connection_id: connectionId })}`),
    lookup: (identifier) => send(`/api/import/lookup${qs({ identifier })}`),
    task: (taskId) => send(`/api/tasks/${encodeURIComponent(taskId)}`),
    /** What work is at the page: Zotero's site translators and Pangur's own
     *  reading of the page, given what the extension read in the browser. */
    grab: (body) => send("/api/import/grab", json("POST", body)),
    importSave: (body) => send("/api/import/save", json("POST", body)),
    createItem: (body) => send("/api/library/items", json("POST", body)),
    /** Files the server fetches by address (`source_url`) and files under
     *  the reference `chosen` names: a copy the browser could not fetch. */
    ingest: (body) => send("/api/import/ingest", json("POST", body)),
    /** A video's published captions, kept as the reference's timed transcript. */
    captions: (itemKey, body) => send(`/api/library/items/${encodeURIComponent(itemKey)}/captions`, json("POST", body)),
    /** A smaller copy of a stored PDF, asked for as the app asks for its
     *  own big uploads (index/shrink.py): attached beside the original. */
    shrink: (attachmentKey, connectionId) =>
      send(`/api/library/attachments/${encodeURIComponent(attachmentKey)}/shrink`,
        json("POST", { connection_id: connectionId })),
    /** A ticket for a file upload, answered with `upload_url` and `part_mb`:
     *  the way the app itself sends files. */
    mintUpload: (body) => send("/api/import/upload-url", json("POST", body)),
    /** The bytes to a ticket from `mintUpload`, in parts when they are big. */
    putToTicket: (uploadUrl, blob, contentType, onProgress, partMb) =>
      putToTicket(uploadUrl, blob, contentType, onProgress, partMb),
    uploadFile: async (itemKey, blob, filename, connectionId) => {
      const form = new FormData();
      form.append("file", blob, filename);
      if (connectionId) form.append("connection_id", connectionId);
      // A book's PDF takes minutes to send, and the service worker is
      // stopped after half a minute of silence — a quiet extension call every
      // 20s keeps it alive until the answer arrives. (Absent in tests,
      // where no browser is there to call.)
      const beat = ext?.runtime
        ? setInterval(() => { ext.runtime.getPlatformInfo(); }, 20000) : 0;
      try {
        return await send(`/api/import/items/${encodeURIComponent(itemKey)}/file`, { method: "POST", body: form });
      } finally {
        if (beat) clearInterval(beat);
      }
    },
  };
}

/** Where a saved item opens in Pangur: on `attachmentKey`, when named, and
 *  as `account` (the signed-in `sub`), so a browser signed in to several
 *  accounts switches to the one the item belongs to. */
export function itemUrl(project, itemKey, attachmentKey = "", account = "") {
  const slug = project?.slug ? `/p/${project.slug}` : "";
  const file = attachmentKey ? `&a=${encodeURIComponent(attachmentKey)}` : "";
  const as = account ? `&as=${encodeURIComponent(account)}` : "";
  return `${API_BASE}${slug}/library?c=all&i=${encodeURIComponent(itemKey)}${file}${as}`;
}
