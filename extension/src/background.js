// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The extension's long-lived half. The popup closes the moment the reader
 * looks elsewhere, so the things that outlast it run here: waiting for a
 * sign-in to be approved, saving (a PDF upload can take a while), and
 * fetching an Archive book, whose pages are gathered one by one over
 * minutes. The outcome of a save is kept per tab in session storage, so
 * reopening the popup shows how it went.
 */

import { ext } from "./lib/config.js";
import { makeAuth } from "./lib/auth.js";
import { makeVault } from "./lib/vault.js";
import { makeApi } from "./lib/api.js";
import { iaBookPdf, iaFetchBatch } from "./lib/ia-page.js";
import { fetchFileWith, saveWork } from "./lib/save.js";
import { metaFromItem } from "./lib/zotero.js";
import { toolbarIcon, typeName } from "./lib/typeicon.js";

const auth = makeAuth(makeVault(ext.storage.local));
const api = makeApi(auth);
const session = ext.storage.session || ext.storage.local;

function fromBase64(b64, type) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || "application/octet-stream" });
}

const LOGIN = "pangur.login";
let waitingFor = ""; // the device code this worker is polling for, if any

/** Poll until the code is approved. The browser stops an idle worker after
 *  thirty seconds, and a timer alone does not count as work, so each wait
 *  ends with a call to the extension's own API, which does. Should the
 *  worker be stopped all the same, the sign-in is kept in session storage
 *  and `resumeSignIn` picks it up. */
function awaitApproval(login) {
  if (waitingFor === login.started.device_code) return;
  waitingFor = login.started.device_code;
  const sleep = async (ms) => {
    await new Promise((r) => setTimeout(r, ms));
    await ext.runtime.getPlatformInfo();
  };
  const left = Math.max(1, Math.round((login.deadline - Date.now()) / 1000));
  auth.finishDeviceLogin({ ...login.started, expires_in: left }, { sleep })
    .then(() => session.set({ [LOGIN]: { state: "done" } }))
    .catch((e) => session.set({ [LOGIN]: { state: "failed", error: String(e.message || e) } }))
    .finally(() => { waitingFor = ""; });
}

async function signIn() {
  const started = await auth.startDeviceLogin();
  const login = {
    user_code: started.user_code, state: "waiting",
    started: { device_code: started.device_code, code_verifier: started.code_verifier, interval: started.interval },
    deadline: Date.now() + (started.expires_in || 600) * 1000,
  };
  await session.set({ [LOGIN]: login });
  await ext.tabs.create({ url: started.verification_uri_complete || started.verification_uri });
  awaitApproval(login);
  return { user_code: started.user_code };
}

/** Carry on waiting for a sign-in begun before this worker was stopped. */
async function resumeSignIn() {
  const { [LOGIN]: login } = await session.get(LOGIN);
  if (login?.state !== "waiting" || !login.started) return { waiting: false };
  if (login.deadline <= Date.now()) {
    await session.set({ [LOGIN]: { state: "failed", error: "The sign-in code expired. Try again." } });
    return { waiting: false };
  }
  awaitApproval(login);
  return { waiting: true, user_code: login.user_code };
}
resumeSignIn();

/** Several works a list page offered, as Zotero's translators made them,
 *  each saved as one work is, one after another. */
async function saveMany({ tabId, items, pageMeta, connectionId, collectionKey }) {
  const key = `pangur.save.${tabId}`;
  const results = [];
  const progress = () => session.set({ [key]: { state: "saving", many: { done: results.length, total: items.length } } });
  await progress();
  for (const item of items) {
    const meta = metaFromItem(item, { ...pageMeta, url: item.url || pageMeta.url, pageUrl: undefined });
    try {
      // A quiet call keeps the worker alive between saves (see awaitApproval).
      await ext.runtime.getPlatformInfo().catch(() => {});
      const r = await saveWork(api, meta, {
        connectionId, collectionKey, translated: [item],
        fetchFile: (url) => fetchFileWith(fetch, url),
      });
      results.push({ title: r.title || meta.fields.title, itemKey: r.itemKey, duplicate: !!r.duplicate });
    } catch (e) {
      if (e.name === "SignedOut") {
        await session.set({ [key]: { state: "failed", error: String(e.message || e), signedOut: true } });
        return;
      }
      results.push({ title: meta.fields.title, error: String(e.message || e) });
    }
    await progress();
  }
  await session.set({ [key]: { state: "done", connectionId, many: { results, total: items.length } } });
}

async function save({ tabId, meta, connectionId, collectionKey, file, grabbed, translated, fileLinks, pageHtml, captions, ia }) {
  const key = `pangur.save.${tabId}`;
  const title = meta.fields.title || "";
  await session.set({ [key]: { state: "saving", title } });
  try {
    let fetchFile = async (url) => {
      if (file?.base64 && file.url === url) return { blob: fromBase64(file.base64, file.type), filename: file.filename };
      // The page could not fetch it; with the site's permission, the extension can.
      return fetchFileWith(fetch, url);
    };
    let copy = null;
    let iaError = "";
    if (ia) {
      // An Archive book: the extension assembles the PDF from the reader's own
      // pages, fetched leaf by leaf while the reference stands ready.
      copy = { use: "file", kind: "pdf", fetch: true };
      fetchFile = async () => {
        try {
          const built = await iaBookPdf(ia, {
            fetchBatch: (items) => iaFetchBatch(ext, tabId, items),
            progress: async (done, total, phase) => {
              // A storage write alone is not work the browser counts: only a
              // call like this keeps an idle worker running, as the sign-in
              // wait already relies on (awaitApproval).
              await ext.runtime.getPlatformInfo().catch(() => {});
              await session.set({ [key]: { state: "saving", title, ia: { done, total, phase } } });
            },
          });
          // The PDF is made; sending it takes a while too, so say so.
          await session.set({ [key]: { state: "saving", title,
            ia: { done: ia.leaves.length, total: ia.leaves.length, phase: "sending" } } });
          return { blob: built.blob, filename: built.filename };
        } catch (e) {
          iaError = String(e.message || e);
          return null;
        }
      };
    }
    const result = await saveWork(api, meta, {
      connectionId, collectionKey, fetchFile, fileLinks: fileLinks || [], pageHtml: pageHtml || "",
      translated: translated || null,
      captions: captions || null,
      // The popup's grab, when it had one; otherwise the save asks again.
      grabbed: grabbed || undefined,
      copy,
      // The server is making the smaller copy that becomes the book's file.
      // The quiet call keeps the worker alive through the wait.
      onShrinking: async () => {
        await ext.runtime.getPlatformInfo().catch(() => {});
        await session.set({ [key]: { state: "saving", title, shrinking: true } });
      },
      onUploadProgress: ia ? async (pct) => {
        await session.set({ [key]: { state: "saving", title,
          ia: { done: ia.leaves.length, total: ia.leaves.length, phase: "sending", pct } } });
      } : null,
    });
    if (ia) result.pdf = iaError ? "ia_failed" : result.pdf === "attached_from_page" ? "ia_kept" : result.pdf;
    await session.set({ [key]: { state: "done", connectionId, ...result, iaError } });
  } catch (e) {
    await session.set({ [key]: { state: "failed", error: String(e.message || e), signedOut: e.name === "SignedOut" } });
  }
}

// ------------------------------------------------------- the toolbar button
//
// As in Zotero, the button shows what the page is as soon as it loads: the
// content script (detect.js) gives the page's own reading of its type, and
// where one of Zotero's site translators claims the address, the
// translator's detection, run in an offscreen copy of the sandbox
// (zotero-offscreen.js), decides it. The popup, once it has translated the
// page, has the last word.

const action = ext.action || ext.browserAction;
const byTranslator = new Map(); // tabId → the address a translator typed

function showType(tabId, itemType) {
  if (!action || tabId == null || tabId < 0) return;
  action.setIcon({ tabId, path: toolbarIcon(itemType) }).catch(() => {});
  action.setTitle({ tabId, title: itemType ? `Save to Pangur: ${typeName(itemType)}` : "Save to Pangur" }).catch(() => {});
}

let siteTargets = null;
/** Whether a site translator (not a generic one) claims the address. */
async function siteTranslatorFor(url) {
  if (!ext.offscreen) return false; // Firefox: no sandbox to run it in
  siteTargets ??= fetch(ext.runtime.getURL("zotero/translators/index.json")).then((r) => r.json())
    .then((list) => list.filter((e) => e.metadata.target && (e.metadata.translatorType & 4))
      .map((e) => { try { return new RegExp(e.metadata.target); } catch { return null; } }).filter(Boolean))
    .catch(() => []);
  return (await siteTargets).some((re) => re.test(url));
}

let offscreenReady = null;
function ensureOffscreen() {
  offscreenReady ??= (async () => {
    const open = await ext.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }).catch(() => []);
    if (open?.length) return;
    await ext.offscreen.createDocument({
      url: "zotero-offscreen.html", reasons: ["IFRAME_SCRIPTING"],
      justification: "Run Zotero's translators' detection on the page, to show its type on the toolbar button.",
    });
  })().catch((e) => { offscreenReady = null; throw e; });
  return offscreenReady;
}

async function detectWithTranslators(tabId, url, html) {
  try {
    await ensureOffscreen();
    const res = await ext.runtime.sendMessage({ type: "zoteroDetect", url, html });
    if (res?.itemType) {
      byTranslator.set(tabId, url);
      showType(tabId, res.itemType);
    }
  } catch { /* the page's own reading stands */ }
}

ext.tabs?.onUpdated?.addListener((tabId, info) => {
  if (info.status === "loading") {
    byTranslator.delete(tabId);
    showType(tabId, "");
  }
});
ext.tabs?.onRemoved?.addListener((tabId) => byTranslator.delete(tabId));

ext.runtime.onMessage.addListener((msg, sender, reply) => {
  const tabId = sender.tab?.id ?? msg.tabId;
  if (msg?.type === "pageSeen") {
    // A translator's answer for this address is not overwritten by the
    // page's own, less certain one.
    if (byTranslator.get(tabId) !== msg.url) showType(tabId, msg.itemType);
    siteTranslatorFor(msg.url).then((wantHtml) => reply({ ok: true, value: { wantHtml } }), () => reply({ ok: true, value: {} }));
    return true;
  }
  if (msg?.type === "pageHtml") {
    detectWithTranslators(tabId, msg.url, msg.html);
    return false;
  }
  if (msg?.type === "pageType") {
    byTranslator.set(tabId, msg.url || "");
    showType(tabId, msg.itemType);
    return false;
  }
  const run = {
    signIn: () => signIn(),
    resumeSignIn: () => resumeSignIn(),
    signOut: () => auth.signOut(),
    save: () => { save(msg); return Promise.resolve({ started: true }); },
    saveMany: () => { saveMany(msg); return Promise.resolve({ started: true }); },
  }[msg?.type];
  if (!run) return false;
  run().then((value) => reply({ ok: true, value }), (e) => reply({ ok: false, error: String(e.message || e) }));
  return true; // reply comes later
});
