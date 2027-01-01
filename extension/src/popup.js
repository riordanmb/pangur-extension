// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The popup: what is on this page, where it should go, and the button that
 * saves it. Reading the page and fetching its PDF happen here, because they
 * need the click that opened the popup (activeTab); the save itself is handed
 * to the background, which outlives the popup.
 */

import { ext } from "./lib/config.js";
import { makeAuth } from "./lib/auth.js";
import { makeVault } from "./lib/vault.js";
import { itemUrl, makeApi } from "./lib/api.js";
import { openInPangur } from "./lib/open.js";
import { judgeFile } from "./lib/files.js";
import { copyNote, copyOf, grabBody } from "./lib/save.js";
import { iaFetchable, iaFromPage } from "./lib/ia-page.js";
import { metaFromItem, translateInBrowser } from "./lib/zotero.js";
import { glyphFor, glyphUrl, MULTIPLE, typeName } from "./lib/typeicon.js";

// Set by the build: Chrome runs Zotero's translators in the browser, Firefox
// cannot (src/lib/zotero.js).
const ZOTERO_HERE = typeof __PANGUR_ZOTERO__ !== "undefined" && __PANGUR_ZOTERO__;

const auth = makeAuth(makeVault(ext.storage.local));
const api = makeApi(auth);
const session = ext.storage.session || ext.storage.local;
const main = document.getElementById("main");
document.getElementById("source").href = __PANGUR_SOURCE__; // set by the build
const FILE_MAX_BYTES = 40 * 1024 * 1024;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}

function show(...nodes) {
  main.replaceChildren(...nodes.flat().filter(Boolean));
}

/** A glyph (lib/typeicon.js), drawn in the text's colour. */
const glyph = (name) => name && h("span", { class: "glyph", "aria-hidden": "true", style: `--glyph: url(${glyphUrl(name)})` });

/** A glyph and a word or two: `{glyph, text}`, warn for what went wrong. */
const chip = (c, warn = false) => c && h("span", { class: warn || c.glyph === "warning" ? "chip warn" : "chip", title: c.title || undefined },
  glyph(c.glyph), c.text);

const pending = (label) => h("p", {}, h("span", { class: "spin", "aria-hidden": "true" }), label);
const say = (msg) => ext.runtime.sendMessage(msg).then((r) => {
  if (!r?.ok) throw new Error(r?.error || "Something went wrong.");
  return r.value;
});

// ------------------------------------------------------------------ sign-in

async function signedOutView(note = "") {
  document.getElementById("foot").hidden = true;
  show(
    h("h1", { text: "Save what you are reading" }),
    note && h("p", { class: "error", text: note }),
    h("p", { class: "muted", text: "Once you sign in, opening this window sends the page's address and details to Pangur. Pages you only visit are never sent." }),
    h("button", { class: "primary", type: "button", onclick: startSignIn }, "Sign in to Pangur"),
  );
}

async function startSignIn() {
  show(pending("Opening Pangur's sign-in…"));
  try {
    const { user_code } = await say({ type: "signIn" });
    waitingView(user_code);
  } catch (e) {
    signedOutView(e.message);
  }
}

function waitingView(code) {
  show(
    h("h1", { text: "Approve this code" }),
    h("p", { class: "muted", text: "Check the new tab shows this code." }),
    h("div", { class: "code", text: code }),
    pending("Waiting…"),
    h("button", { type: "button", class: "link", onclick: () => { clearInterval(waitTimer); startSignIn(); } }, "Start again"),
  );
  clearInterval(waitTimer);
  waitTimer = setInterval(async () => {
    const { "pangur.login": login } = await session.get("pangur.login");
    if (login?.state === "done") { clearInterval(waitTimer); start(); }
    if (login?.state === "failed") {
      clearInterval(waitTimer);
      await session.remove("pangur.login");
      signedOutView(login.error);
    }
  }, 1000);
}
let waitTimer = 0;

// ------------------------------------------------------------ the page

async function readPage(tab) {
  const [{ result } = {}] = await ext.scripting.executeScript({
    target: { tabId: tab.id }, files: ["extract.js"],
  });
  return result || null;
}

/** The page's file (a PDF, a Word file, a recording…), fetched by the page
 *  itself so the reader's own access counts. Returns base64 (results must be
 *  serialisable) with its type and name, or null when it is no reading copy. */
async function fileFromPage(tabId, url) {
  const [{ result } = {}] = await ext.scripting.executeScript({
    target: { tabId },
    args: [url, FILE_MAX_BYTES],
    func: async (fileUrl, maxBytes) => {
      try {
        const r = await fetch(fileUrl, { credentials: "include" });
        if (!r.ok) return null;
        if (/html/i.test(r.headers.get("content-type") || "")) return null; // a sign-in, not the file
        const buf = new Uint8Array(await r.arrayBuffer());
        if (buf.byteLength > maxBytes) return { tooLarge: true };
        let s = "";
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
        return { base64: btoa(s), declared: r.headers.get("content-type") || "", finalUrl: r.url || fileUrl };
      } catch {
        return null;
      }
    },
  }).catch(() => [{}]);
  if (!result?.base64) return result || null;
  const head = Uint8Array.from(atob(result.base64.slice(0, 88)), (c) => c.charCodeAt(0));
  const judged = judgeFile(head, result.declared, result.finalUrl);
  return judged ? { base64: result.base64, type: judged.type, filename: judged.name, url } : null;
}

/** The captions the video in the tab publishes (lib/captions.js), read with
 *  the reader's own session, or null. */
async function captionsFromPage(tabId) {
  const [{ result } = {}] = await ext.scripting.executeScript({
    target: { tabId }, files: ["captions.js"],
  }).catch(() => [{}]);
  return result?.segments?.length ? result : null;
}

function creatorsLine(creators) {
  const authors = creators.filter((c) => c.creatorType === "author");
  const names = (authors.length ? authors : creators).map((c) => c.lastName || c.name).filter(Boolean);
  if (names.length > 3) return `${names.slice(0, 3).join(", ")} and others`;
  return names.join(", ");
}

/** The record as the popup shows it, read-only: the page's reading at first,
 *  then the record Pangur's grab settled on (a DOI or ISBN's own record
 *  where the page has one: imports/grab.py). */
function recordCard(rec) {
  const f = rec.fields || {};
  const ids = rec.identifiers || {};
  const by = creatorsLine(rec.creators || []);
  const facts = [by, f.publicationTitle || f.bookTitle || f.websiteTitle || f.publisher, (f.date || "").match(/\d{4}/)?.[0]]
    .filter(Boolean).join(" · ");
  return h("section", { class: "record" },
    h("p", { class: "kind", "data-by": rec.typedBy || "" }, glyph(glyphFor(rec.itemType)), typeName(rec.itemType)),
    h("h1", { class: "title", text: f.title || "Untitled" }),
    facts && h("p", { class: "muted", text: facts }),
    h("div", { class: "pills" },
      rec.copy,
      ids.doi && h("span", { class: "pill", title: `DOI ${ids.doi}`, text: "DOI" }),
      ids.isbn && h("span", { class: "pill", title: `ISBN ${ids.isbn}`, text: "ISBN" })));
}

/** One menu for where a save goes: each project, its collections beneath
 *  it. With one project, only its collections. Remembers the last choice. */
async function destinationPicker(projects) {
  const { "pangur.last": last = {} } = await ext.storage.local.get("pangur.last");
  const select = h("select", { "aria-label": "Save to", class: "dest" });
  const one = projects.length === 1;
  const lists = await Promise.all(projects.map((p) => api.collections(p.id).then((r) => r.collections || [], () => [])));
  projects.forEach((p, i) => {
    const byKey = Object.fromEntries(lists[i].map((c) => [c.key, c]));
    const path = (c) => (byKey[c.parentCollection] ? `${path(byKey[c.parentCollection])} › ` : "") + c.name;
    const opts = [h("option", { value: `${p.id}|`, text: p.name,
      selected: p.id === last.projectId && !last.collectionKey })];
    lists[i].map((c) => [c.key, path(c)]).sort((a, b) => a[1].localeCompare(b[1])).forEach(([key, name]) =>
      opts.push(h("option", { value: `${p.id}|${key}`, text: name, selected: p.id === last.projectId && key === last.collectionKey })));
    if (one) select.append(...opts);
    else select.append(h("optgroup", { label: p.name }, opts));
  });
  const value = () => {
    const [projectId, collectionKey = ""] = (select.value || `${projects[0].id}|`).split("|");
    return { projectId, collectionKey };
  };
  const remember = () => ext.storage.local.set({ "pangur.last": value() });
  return { select, value, remember };
}

async function ready(tab, meta, projects, note = "", page = { fileLinks: [], pageHtml: "" }, ia = null, isAdmin = false, translated = null) {
  const saved = (await session.get(`pangur.save.${tab.id}`))[`pangur.save.${tab.id}`];
  if (saved && saved.state !== "failed") return resultView(tab, saved, projects);

  // An Archive book the reader is showing. Only an administrator's save
  // fetches it; everyone else's keeps the record and reads it on the
  // Archive while the loan lasts.
  const iaBook = ia && iaFetchable(ia) ? ia : null;
  const fetchBook = !!(iaBook && isAdmin);

  const dest = await destinationPicker(projects);
  const dupe = h("div");
  // What the reading copy will be, as Pangur's grab decides it: asked now,
  // so the chip is there before Save and the save need not ask again.
  const copyLine = h("span", { class: "copy" });
  // An Archive book's PDF is made differently, but it is a PDF all the same.
  if (fetchBook) copyLine.replaceChildren(chip({ glyph: "attach", text: "PDF" }));
  let shown = { ...meta, copy: copyLine };
  const card = h("div", {}, recordCard(shown));
  const grabbing = api.grab(grabBody(meta, dest.value().projectId, page.fileLinks, translated)).catch(() => null);
  grabbing.then((g) => {
    if (!iaBook) copyLine.replaceChildren(chip(copyNote(copyOf(g, meta))) || "");
    // The record grab settled on replaces the page's reading.
    const d = g?.status === "found" && g.draft?.fields?.title ? g.draft : null;
    if (d) {
      shown = { ...shown, itemType: d.itemType || shown.itemType, fields: d.fields, creators: d.creators || [],
        identifiers: { doi: d.fields.DOI || meta.identifiers.doi, isbn: (d.fields.ISBN || "").split(/\s+/)[0] || meta.identifiers.isbn } };
    }
    card.replaceChildren(recordCard(shown));
  });
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const saveBtn = h("button", { class: "primary", type: "button" }, "Save");

  async function checkDuplicate() {
    dupe.replaceChildren();
    const { doi, isbn } = meta.identifiers;
    if (!doi && !isbn && (meta.fields.title || "").length < 12) return;
    const { projectId } = dest.value();
    try {
      const res = await api.exists({ doi, isbn, title: doi || isbn ? undefined : meta.fields.title }, projectId);
      if (res.exists) {
        const project = projects.find((p) => p.id === projectId);
        dupe.replaceChildren(h("p", { class: "note warn" }, "Already saved. ",
          openLink(itemUrl(project, res.match.key, "", account), "Open it")));
      }
    } catch { /* the save checks again */ }
  }

  dest.select.addEventListener("change", checkDuplicate);
  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    dest.select.disabled = true;
    error.hidden = true;
    const { projectId, collectionKey } = dest.value();
    await dest.remember();
    const grabbed = await grabbing;
    const copy = copyOf(grabbed, meta);
    // An Archive book is fetched whole only when the page offers no file of
    // its own: a public scan's PDF, when the page links one, is the better
    // copy, and the ordinary flow takes it.
    const useIa = !!(fetchBook && copy.use !== "file");
    if (useIa) {
      // The pages are fetched in the tab itself, with the reader's session,
      // so the Archive's own access to the tab is asked for once, here.
      await ext.permissions.request({ origins: ["https://archive.org/*"] }).catch(() => false);
    }
    let file = null;
    if (copy.use === "file" && copy.url && !useIa) {
      saveBtn.replaceChildren(h("span", { class: "spin", "aria-hidden": "true" }), "Fetching…");
      file = await fileFromPage(tab.id, copy.url);
      if (!file || file.tooLarge) {
        // The page could not fetch it; ask once for this site, and the
        // extension fetches it with the browser's cookies instead. Refused,
        // the server fetches it without them.
        const origin = new URL(copy.url).origin;
        await ext.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
        file = null;
      }
    }
    let captions = null;
    if (copy.use === "stream") {
      saveBtn.replaceChildren(h("span", { class: "spin", "aria-hidden": "true" }), "Reading captions…");
      captions = await captionsFromPage(tab.id);
    }
    try {
      await say({
        type: "save", tabId: tab.id, meta, connectionId: projectId, collectionKey, file, grabbed, translated,
        fileLinks: page.fileLinks, pageHtml: !useIa && copy.use === "page" ? page.pageHtml : "", captions,
        ia: useIa ? iaBook : undefined,
      });
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
      saveBtn.disabled = false;
      dest.select.disabled = false;
      saveBtn.textContent = "Save";
      return;
    }
    watchSave(tab, projects);
  });

  show(
    note && h("p", { class: "error", role: "alert", text: note }),
    card,
    dupe,
    error,
    h("div", { class: "save" }, dest.select, saveBtn),
  );
  checkDuplicate();
}

function watchSave(tab, projects) {
  show(pending("Saving…"));
  const key = `pangur.save.${tab.id}`;
  const timer = setInterval(async () => {
    const saved = (await session.get(key))[key];
    if (!saved) return;
    if (saved.state === "saving") {
      if (saved.many) show(pending(`Saving… ${saved.many.done} of ${saved.many.total}`));
      else if (saved.ia || saved.shrinking) {
        show(pending(
          saved.shrinking ? "Making a smaller copy…" :
          saved.ia.phase === "building"
            ? `Making the PDF… ${saved.ia.done} of ${saved.ia.total}`
            : saved.ia.phase === "sending"
              ? `Sending…${saved.ia.pct != null ? ` ${saved.ia.pct}%` : ""}`
              : `Fetching pages… ${saved.ia.done} of ${saved.ia.total}`));
      }
      return;
    }
    clearInterval(timer);
    if (saved.state === "failed") {
      await session.remove(key);
      if (saved.signedOut) return signedOutView(saved.error);
      return start(saved.error);
    }
    resultView(tab, saved, projects);
  }, 700);
}

// How the copy ended, as a glyph and a word or two.
const PDF_RESULT = {
  ia_kept: { glyph: "attach", text: "PDF attached" },
  ia_failed: { glyph: "warning", text: "Book not fetched" },
  attached_from_page: { glyph: "attach", text: "Attached" },
  fetched_by_server: { glyph: "attach", text: "Attached" },
  fetch_failed: { glyph: "warning", text: "File not fetched", title: "Add it in Pangur." },
  page_kept: { glyph: "document", text: "Page text kept" },
  stream: { glyph: "type-video", text: "No captions" },
  captions_kept: { glyph: "type-video", text: "Captions kept" },
  captions_failed: { glyph: "warning", text: "Captions not kept" },
  attached: { glyph: "attach", text: "Open-access PDF attached" },
  resolving: { glyph: "search", text: "Looking for a copy" },
  awaiting_upload: { glyph: "warning", text: "Needs your access", title: "Add the PDF in Pangur." },
  no_pdf: { glyph: "search", text: "No PDF found" },
  upload_failed: { glyph: "warning", text: "Not attached", title: "Add it in Pangur." },
};

// How the smaller copy the server made of a book ended.
const SHRINK_RESULT = {
  done: () => ({ glyph: "attach", text: "Book attached" }),
  failed: (s) => ({ glyph: "warning", text: "Book not kept", title: s.shrinkSummary || undefined }),
  pending: () => ({ glyph: "search", text: "Still making the copy" }),
};

// The signed-in account's id, for links (set by `start`).
let account = "";

/** A link that opens in the Mac app when it is installed, else a tab. */
function openLink(url, text) {
  return h("a", { href: url, target: "_blank", text, onclick: async (e) => {
    e.preventDefault();
    await openInPangur(ext, url);
    window.close();
  } });
}

function resultView(tab, saved, projects) {
  if (saved.state === "saving") return watchSave(tab, projects);
  if (saved.many) return resultManyView(tab, saved, projects);
  const project = projects.find((p) => p.id === saved.connectionId) || projects[0];
  // Opens on the file the save ended with: the smaller copy, once it is in.
  const url = itemUrl(project, saved.itemKey, saved.shrink === "done" ? saved.attachmentKey : "", account);
  show(
    h("h1", { text: saved.duplicate ? "Already saved" : project ? `Saved to ${project.name}` : "Saved" }),
    h("p", { text: saved.title || "" }),
    h("div", { class: "pills" },
      saved.iaError && chip({ glyph: "warning", text: "Book not fetched", title: saved.iaError }),
      saved.shrink ? chip(SHRINK_RESULT[saved.shrink](saved)) : chip(PDF_RESULT[saved.pdf])),
    h("div", { class: "row" },
      openLink(url, "Open in Pangur"),
      h("button", { type: "button", class: "link", onclick: async () => {
        await session.remove(`pangur.save.${tab.id}`);
        start();
      } }, "Save elsewhere")),
  );
}

function resultManyView(tab, saved, projects) {
  const project = projects.find((p) => p.id === saved.connectionId) || projects[0];
  const made = saved.many.results.filter((r) => r.itemKey && !r.duplicate).length;
  show(
    h("h1", { text: `Saved ${made === 1 ? "1 work" : `${made} works`}${project ? ` to ${project.name}` : ""}` }),
    h("ul", { class: "pick" }, saved.many.results.map((r) => h("li", {},
      r.itemKey ? openLink(itemUrl(project, r.itemKey, "", account), r.title || "Untitled") : h("span", { text: r.title || "Untitled" }),
      r.duplicate ? h("span", { class: "muted", text: " · already saved" })
        : r.error ? h("span", { class: "error", text: ` · ${r.error}` }) : null))),
    h("button", { type: "button", class: "link", onclick: async () => {
      await session.remove(`pangur.save.${tab.id}`);
      start();
    } }, "Save elsewhere"),
  );
}

// ------------------------------------------------------------------ start

async function start(note = "") {
  if (!(await auth.signedIn())) {
    // A sign-in may be under way: the popup closed when its tab opened.
    const resumed = await say({ type: "resumeSignIn" }).catch(() => null);
    if (resumed?.waiting) return waitingView(resumed.user_code);
    if (await auth.signedIn()) return start(note);
    const { "pangur.login": login } = await session.get("pangur.login");
    if (login?.state === "failed") {
      await session.remove("pangur.login");
      return signedOutView(login.error);
    }
    return signedOutView(note);
  }
  show(pending("Reading…"));
  account = await auth.accountId();
  // `?tab=` names the tab outright: the end-to-end check opens the popup as a
  // page, where the active tab would be the popup itself.
  const forced = Number(new URLSearchParams(location.search).get("tab"));
  const [tab] = forced ? [await ext.tabs.get(forced)] : await ext.tabs.query({ active: true, currentWindow: true });
  if (!tab || !/^https?:/.test(tab.url || "")) {
    return show(h("p", { class: "muted", text: "Nothing to save on this page." }));
  }
  let projects;
  let me = null;
  try {
    projects = await api.projects();
    me = await api.me().catch(() => null);
    const foot = document.getElementById("foot");
    foot.hidden = false;
    document.getElementById("who").textContent = me?.email || "";
  } catch (e) {
    if (e.name === "SignedOut") return signedOutView(e.message);
    return show(h("p", { class: "error", text: e.message }));
  }
  if (!projects.length) {
    return show(h("p", { text: "Make a project at pangur.io first." }));
  }
  let read;
  let ia = null;
  try {
    // The page's record and, on an Archive book's page, the reader itself
    // are read together: both are injections into the same tab.
    [read, ia] = await Promise.all([readPage(tab).catch(() => null), iaFromPage(ext, tab)]);
  } catch {
    read = null;
  }
  const meta = read?.meta;
  if (!meta || !meta.fields?.title) {
    return show(h("p", { class: "muted", text: "Pangur cannot read this page." }));
  }
  const page = { fileLinks: read.fileLinks || [], pageHtml: read.pageHtml || "" };
  const isAdmin = !!(me && me.is_admin);
  // Zotero's translators, on the page as the reader has it. On an Archive
  // book they make the record; fetching the book itself stays the
  // extension's own (lib/ia.js).
  const translated = ZOTERO_HERE && read.fullHtml
    ? await translateInBrowser({ html: read.fullHtml, url: read.meta.pageUrl || tab.url, tabId: tab.id, ext, pick: pickView })
    : null;
  const items = (translated?.items || []).filter((i) => i && i.itemType && !["note", "attachment"].includes(i.itemType));
  // The toolbar button shows what the popup settled on.
  const settled = items.length > 1 ? MULTIPLE : items[0]?.itemType || meta.itemType;
  ext.runtime.sendMessage({ type: "pageType", tabId: tab.id, url: tab.url, itemType: settled }).catch(() => {});
  if (items.length > 1 && !ia) return readyMany(tab, items, meta, projects, note);
  if (items.length === 1 && items[0].itemType !== "webpage") {
    return ready(tab, metaFromItem(items[0], meta), projects, note, page, ia, isAdmin, items);
  }
  ready(tab, meta, projects, note, page, ia, isAdmin);
}

// ------------------------------------------------------------ a list page

/** The works a list page offers (`{key: title}`), as a checklist; resolves
 *  with the chosen ones, as Zotero's item selector does. */
function pickView(offered) {
  return new Promise((resolve) => {
    const boxes = Object.entries(offered || {}).map(([key, value]) => {
      const title = typeof value === "string" ? value : value?.title || key;
      const box = h("input", { type: "checkbox", value: key, "aria-label": title });
      return { key, title, box };
    });
    const choose = h("button", { class: "primary", type: "button", disabled: true }, "Choose");
    const update = () => {
      const n = boxes.filter((b) => b.box.checked).length;
      choose.disabled = !n;
      choose.textContent = n > 1 ? `Choose ${n} works` : n ? "Choose 1 work" : "Choose";
    };
    boxes.forEach((b) => b.box.addEventListener("change", update));
    choose.addEventListener("click", () => {
      const picked = Object.fromEntries(boxes.filter((b) => b.box.checked).map((b) => [b.key, offered[b.key]]));
      show(pending("Reading…"));
      resolve(picked);
    });
    show(
      h("p", { class: "kind" }, glyph("folder"), "Several works"),
      h("ul", { class: "pick" }, boxes.map((b) => h("li", {}, h("label", { class: "check" }, b.box, h("span", { text: b.title }))))),
      choose,
    );
  });
}

/** Several works from a list page, saved together. */
async function readyMany(tab, items, pageMeta, projects, note = "") {
  const saved = (await session.get(`pangur.save.${tab.id}`))[`pangur.save.${tab.id}`];
  if (saved && saved.state !== "failed") return resultView(tab, saved, projects);
  const dest = await destinationPicker(projects);
  const error = h("p", { class: "error", role: "alert", hidden: true });
  const saveBtn = h("button", { class: "primary", type: "button" }, `Save ${items.length}`);
  saveBtn.addEventListener("click", async () => {
    saveBtn.disabled = true;
    dest.select.disabled = true;
    const { projectId, collectionKey } = dest.value();
    await dest.remember();
    try {
      await say({ type: "saveMany", tabId: tab.id, items, pageMeta, connectionId: projectId, collectionKey });
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
      saveBtn.disabled = false;
      dest.select.disabled = false;
      return;
    }
    watchSave(tab, projects);
  });
  show(
    note && h("p", { class: "error", role: "alert", text: note }),
    h("p", { class: "kind" }, glyph("folder"), `${items.length} works`),
    h("ul", { class: "pick" }, items.map((i) => h("li", { title: typeName(i.itemType) }, glyph(glyphFor(i.itemType)), h("span", { text: i.title || "Untitled" })))),
    error,
    h("div", { class: "save" }, dest.select, saveBtn),
  );
}

document.getElementById("signout").addEventListener("click", async () => {
  await say({ type: "signOut" });
  signedOutView();
});

start();
