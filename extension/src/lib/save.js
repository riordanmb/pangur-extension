// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Save the work on the page. Pangur's grab goes first: Zotero's site
 * translators and the page's identifiers, given what the extension read in
 * the browser, make the reference (the same clean record a search would).
 * When grab is unreachable, a DOI or ISBN goes through the plain lookup.
 * Without either, the page's own details make it.
 *
 * The grab also says what the reading copy is (`copy`, imports/copyplan.py):
 *
 * - file: the file the page links (a PDF, a Word file, a recording), fetched
 *   by the browser with the reader's own access and attached; when the
 *   browser cannot fetch it, the server fetches it by address;
 * - resolve: a record with no file on it; Pangur looks for a copy itself;
 * - page: a page that is its own work (a web page, a news article, a blog
 *   post): the page as the reader sees it is attached as its reading copy,
 *   and nothing is looked for;
 * - stream: a video the page plays but Pangur cannot hold (YouTube, Vimeo):
 *   the reference, with the captions the page publishes (read in the tab,
 *   lib/captions.js) as its timed transcript; no captions, the reference
 *   alone.
 */

import { judgeFile } from "./files.js";

/** The grab request for a page the extension read. `fileLinks` and
 *  `pageHtml` travel beside the record, never inside it. */
export function grabBody(meta, connectionId, fileLinks = [], translated = null) {
  return {
    url: meta.url, page_meta: meta, pdf_url: meta.pdfUrl || undefined,
    file_links: fileLinks.length ? fileLinks : undefined, connection_id: connectionId,
    // What Zotero's translators made of the page in this browser, which
    // the server's, reading only the address, would stand in for.
    translated: translated?.length ? translated : undefined,
  };
}

/** The copy when the server gave none (grab unreachable, or older than the
 *  copy plan): the page's PDF if it names one, else Pangur looks. */
export function copyOf(grabbed, meta) {
  if (grabbed?.copy?.use) return grabbed.copy;
  if (grabbed?.pdf?.url) return { use: "file", url: grabbed.pdf.url, kind: "pdf" };
  if (meta.pdfUrl) return { use: "file", url: meta.pdfUrl, kind: "pdf" };
  return { use: "resolve" };
}

const KIND_NAMES = { pdf: "PDF", document: "File", epub: "EPUB", audio: "Recording", video: "Video", table: "Table" };

/** What the copy will be, before Save, as the popup shows it: a glyph
 *  (lib/typeicon.js) and a word or two. */
export function copyNote(copy) {
  switch (copy?.use) {
    case "file": return { glyph: "attach", text: KIND_NAMES[copy.kind] || "File" };
    case "page": return { glyph: "document", text: "Page text" };
    case "stream": return { glyph: "type-video", text: "Captions" };
    case "resolve": return { glyph: "search", text: "Finds a copy" };
    default: return null;
  }
}

function fileName(title, url, ext = "") {
  const stem = (title || "Download").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "Download";
  let fromUrl = "";
  try { fromUrl = (new URL(url).pathname.match(/\.[a-z0-9]{2,5}$/i) || [""])[0]; } catch { /* none */ }
  return stem + (ext || fromUrl);
}

export async function saveWork(api, meta, { connectionId, collectionKey, grabbed, fileLinks = [], translated = null, fetchFile, pageHtml = "", captions = null, copy: copyOverride = null, onUploadProgress = null, onShrinking = null, wait = sleep, pollMs = 4000, maxWaitMs = 90 * 60 * 1000 }) {
  const title = meta.fields.title || "";
  const identifier = meta.identifiers.doi || meta.identifiers.isbn;
  let itemKey = "";
  let pdfStatus = "";
  let via = "page";
  let savedTitle = title;
  let smaller = false; // a smaller copy was asked for
  // How the server's smaller copy ended, when the save waited for it:
  // "done" (the item's file is in), "failed", or "pending" (still going
  // when the wait gave up). The file it made is `attachmentKey`.
  let shrink = "";
  let attachmentKey = "";
  let shrinkSummary = "";

  if (grabbed === undefined && api.grab && meta.url) {
    try {
      grabbed = await api.grab(grabBody(meta, connectionId, fileLinks, translated));
    } catch {
      grabbed = null; // the lookup and the page's own details still stand
    }
  }
  if (grabbed?.duplicate) {
    return { duplicate: true, itemKey: grabbed.duplicate.item_key, title: grabbed.duplicate.title || title };
  }
  // A copy the caller brings itself — an Archive book, whose PDF the
  // extension assembles — stands in for whatever the page would give.
  const copy = copyOverride || copyOf(grabbed, meta);
  let file = null;

  let candidate = grabbed?.candidates?.[0] || null;
  if (candidate) via = "grab";
  if (!candidate && identifier && !grabbed) {
    try {
      candidate = (await api.lookup(identifier)).candidates?.[0] || null;
      if (candidate) via = "lookup";
    } catch {
      candidate = null; // the page's own details are the fallback
    }
  }
  if (candidate) {
    const res = await api.importSave({
      candidate_token: candidate.candidate_token,
      identifier: identifier || candidate.identifiers?.doi || candidate.identifiers?.isbn || undefined,
      connection_id: connectionId,
      collection_key: collectionKey || undefined,
      // Only a record with no file on it has a copy to look for.
      resolve_pdf: copy.use === "resolve",
      allow_duplicate: false,
    });
    if (res.duplicate) {
      return { duplicate: true, itemKey: res.item_key, title: res.title || title };
    }
    itemKey = res.created;
    pdfStatus = res.pdf?.status || "";
    // What was saved is what the lookup found: show its title, not the page's.
    savedTitle = res.title || title;
  }

  if (!itemKey) {
    // The page's own details. The server's draft already holds what the
    // browser read (and what it made of it: an ISBN on a catalogue record
    // makes a book), so it leads.
    const draft = grabbed?.draft && grabbed.draft.fields?.title ? grabbed.draft : null;
    const fields = draft ? draft.fields : meta.fields;
    const creators = draft?.creators?.length ? draft.creators : meta.creators;
    const res = await api.createItem({
      item_type: draft?.itemType || meta.itemType || "webpage",
      fields,
      creators,
      collection_keys: collectionKey ? [collectionKey] : undefined,
      connection_id: connectionId,
    });
    itemKey = res.created;
    via = "page";
  }

  if (copy.use === "file" && fetchFile && (copy.url || copy.fetch)) {
    // The copy is fetched after the reference exists: an Archive book takes
    // minutes to fetch, and the book's record should not wait on it.
    file = await fetchFile(copy.url).catch(() => null);
  }

  if (copy.use === "file" && file) {
    try {
      if (api.mintUpload && api.putToTicket) {
        // Sent the way the app sends its own files: a ticketed upload, in
        // parts when the file is big, so no single request has to carry it
        // all. A book the extension assembled asks for its smaller copy at
        // the mint (index/shrink.py); a page's own file does not, as the
        // app's does not.
        const digest = await crypto.subtle.digest("SHA-256", await file.blob.arrayBuffer());
        const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
        const mint = await api.mintUpload({
          item_key: itemKey, filename: file.filename,
          content_type: file.blob.type || "application/pdf",
          connection_id: connectionId, sha256, size_bytes: file.blob.size,
          ...(copy.fetch ? { shrink: true } : {}),
        });
        if (mint.duplicate) {
          // The library already has these bytes on this item.
          pdfStatus = "attached_from_page";
        } else {
          const up = await api.putToTicket(mint.upload_url, file.blob,
            file.blob.type || "application/pdf", onUploadProgress, mint.part_mb);
          pdfStatus = "attached_from_page";
          smaller = !!(up.shrink || up.staged);
          attachmentKey = up.created || "";
          if (up.task_id && api.task) {
            // The server keeps only the smaller copy: the save is not done,
            // and nothing is worth opening, until that copy is in.
            await onShrinking?.();
            const ended = await followTask(api, up.task_id, { wait, pollMs, maxWaitMs, onBeat: onShrinking });
            shrinkSummary = ended.summary;
            shrink = ended.state;
            if (ended.created) attachmentKey = ended.created;
          }
        }
      } else {
        const up = await api.uploadFile(itemKey, file.blob, file.filename, connectionId);
        pdfStatus = "attached_from_page";
        // The book the extension assembled is asked to shrink as the app's own
        // big PDFs are (index/shrink.py): a smaller copy beside the original,
        // best-effort. The attachment stands on its own either way.
        if (copy.fetch && api.shrink && up?.created) {
          try {
            await api.shrink(up.created, connectionId);
            smaller = true;
          } catch { /* the smaller copy is an extra, not the save */ }
        }
      }
    } catch {
      pdfStatus = "upload_failed";
    }
  } else if (copy.use === "file" && copy.url && api.ingest) {
    // The browser could not fetch it: the server fetches it by address and
    // files it under the reference just made.
    try {
      const res = await api.ingest({
        files: [{ filename: fileName(savedTitle, copy.url), content_type: copy.content_type || "",
                  chosen: { item_key: itemKey }, source_url: copy.url }],
        connection_id: connectionId,
      });
      const row = res.files?.[0] || {};
      pdfStatus = row.status === "matched" || row.status === "duplicate" ? "fetched_by_server" : "fetch_failed";
    } catch {
      pdfStatus = "fetch_failed";
    }
  } else if (copy.use === "file" && !file) {
    pdfStatus = "upload_failed"; // the copy could not be had at all
  } else if (copy.use === "page" && pageHtml) {
    try {
      const blob = new Blob([pageHtml], { type: "text/html" });
      await api.uploadFile(itemKey, blob, fileName(savedTitle, "", ".html"), connectionId);
      pdfStatus = "page_kept";
    } catch {
      pdfStatus = "upload_failed";
    }
  } else if (copy.use === "stream") {
    pdfStatus = "stream";
    // The captions the page publishes become its timed transcript.
    if (captions?.segments?.length && api.captions) {
      try {
        await api.captions(itemKey, {
          url: meta.url, segments: captions.segments, language: captions.language || "",
          automatic: !!captions.automatic, connection_id: connectionId,
        });
        pdfStatus = "captions_kept";
      } catch {
        pdfStatus = "captions_failed";
      }
    }
  }
  return { duplicate: false, itemKey, title: savedTitle, pdf: pdfStatus, via, smaller,
           shrink, attachmentKey, shrinkSummary };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ENDED = ["done", "failed", "needs_you"];

/** Wait for a server task (GET /api/tasks/{id}) to end. Its link names the
 *  file a smaller copy made (`&a=KEY`). A failed poll is asked again: the
 *  connection may drop for a moment. Gives up as "pending" after
 *  `maxWaitMs`; the task goes on, and Pangur says when it ends. */
export async function followTask(api, taskId, { wait = sleep, pollMs = 4000, maxWaitMs, onBeat = null } = {}) {
  const until = Date.now() + (maxWaitMs ?? 90 * 60 * 1000);
  for (;;) {
    let task = null;
    try { task = await api.task(taskId); } catch { /* ask again */ }
    if (task && ENDED.includes(task.state)) {
      const created = task.state === "done" ? attachmentInLink(task.link?.web || "") : "";
      return { state: created ? "done" : "failed", created, summary: task.summary || "" };
    }
    if (Date.now() >= until) return { state: "pending", created: "", summary: "" };
    await onBeat?.();
    await wait(pollMs);
  }
}

export function attachmentInLink(web) {
  const query = web.includes("?") ? web.slice(web.indexOf("?") + 1) : "";
  return new URLSearchParams(query).get("a") || "";
}

/** A file from the page, fetched with the browser's own cookies, so access
 *  through a library proxy or a subscription counts. Null unless it really
 *  is a reading copy (a PDF, a document, a recording…). */
export async function fetchFileWith(fetchImpl, url, { maxBytes = 100 * 1024 * 1024 } = {}) {
  const resp = await fetchImpl(url, { credentials: "include", redirect: "follow" });
  if (!resp.ok) return null;
  const blob = await resp.blob();
  if (blob.size > maxBytes || blob.size < 5) return null;
  const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const judged = judgeFile(head, resp.headers?.get?.("content-type") || blob.type, resp.url || url);
  if (!judged) return null;
  return { blob: new Blob([blob], { type: judged.type }), filename: judged.name };
}

/** The older name: a PDF fetch is a file fetch. */
export const fetchPdfWith = fetchFileWith;
