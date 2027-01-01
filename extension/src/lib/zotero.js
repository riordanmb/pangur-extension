// Copyright Pangur. Part of Pangur's browser extension.
// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Zotero's site translators, run in the reader's browser on the page the
 * reader has open, as Zotero's connector runs them: past the page's sign-in,
 * its bot check and whatever its scripts built, which Pangur's server,
 * fetching the address afresh, never sees.
 *
 * The translators and Zotero's translation runtime (zotero.lock.json) run in
 * a sandboxed page of the extension (zotero/sandbox.html, zotero/host.js),
 * the one place an extension may evaluate code. This side embeds it in the
 * popup and answers what it asks: the bundled translators, the requests a
 * translator makes (sent from here with the reader's cookies, or from the
 * tab itself where only the tab can reach), and the reader's choice on a
 * page that lists several works.
 *
 * Chrome only: Firefox has no sandboxed extension pages, so there the
 * server's translators, by address, are all there is.
 */

const RUN_MS = 45_000;

/**
 * `{translator, items, failure}` for the page, or null when the translators
 * could not run (no sandbox, a timeout). With `op: "detect"` the
 * translators only say what the page is (`translator.itemType`). `pick(items)` is asked on a page
 * that lists works: `{key: title}` in, the chosen subset out.
 */
export async function translateInBrowser({ html, url, tabId, ext, pick, frameHost = document.body, timeoutMs = RUN_MS, onError = null, op = "run" }) {
  if (!html || !ext?.runtime?.getURL || !/^https?:/.test(url)) return null;
  const frame = document.createElement("iframe");
  frame.src = ext.runtime.getURL("zotero/sandbox.html");
  frame.hidden = true;
  frame.setAttribute("aria-hidden", "true");
  let metadata = null;
  let onMessage = null;
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The translators took too long.")), timeoutMs);
      const reply = (id, payload) => frame.contentWindow.postMessage({ pangurZotero: true, reply: id, ...payload }, "*");
      onMessage = async (event) => {
        if (event.source !== frame.contentWindow) return;
        const msg = event.data || {};
        if (!msg.pangurZotero) return;
        if (msg.ready) {
          frame.contentWindow.postMessage({ pangurZotero: true, id: 0, op, args: { html, url } }, "*");
          return;
        }
        if (msg.done !== undefined) {
          clearTimeout(timer);
          if (msg.error) reject(new Error(msg.error.message + (msg.error.stack ? ` @ ${msg.error.stack}` : "")));
          else resolve(msg.result);
          return;
        }
        try {
          let result;
          if (msg.op === "metadata") {
            metadata ??= await (await fetch(ext.runtime.getURL("zotero/translators/index.json"))).json();
            result = metadata.map((m) => m.metadata);
          } else if (msg.op === "code") {
            metadata ??= await (await fetch(ext.runtime.getURL("zotero/translators/index.json"))).json();
            const entry = metadata.find((m) => m.metadata.translatorID === msg.args.id);
            if (!entry) throw new Error(`No translator ${msg.args.id}`);
            result = await (await fetch(ext.runtime.getURL(`zotero/translators/${entry.file}`))).text();
          } else if (msg.op === "http") {
            result = await request(msg.args, { ext, tabId, pageUrl: url });
          } else if (msg.op === "select") {
            result = pick ? await pick(msg.args.items) : {};
          } else {
            throw new Error(`Unknown request ${msg.op}`);
          }
          reply(msg.id, { result });
        } catch (e) {
          reply(msg.id, { error: { message: String(e?.message || e), status: e?.status } });
        }
      };
      window.addEventListener("message", onMessage);
      frameHost.append(frame);
    });
  } catch (e) {
    onError?.(e);
    return null;
  } finally {
    if (onMessage) window.removeEventListener("message", onMessage);
    frame.remove();
  }
}

/**
 * A translator's request, with the reader's cookies, as Zotero's connector
 * sends it. A request to the page's own site goes from inside the tab, as
 * the page itself would make it (its cookies, its address as the referrer,
 * which some sites insist on). Any other goes from here, where the popup may
 * reach any site that allows it, and failing that from the tab.
 */
export async function request(asked, context) {
  if (!allowed(asked.url)) throw new Error("A translator may not ask there.");
  const got = await send(asked, context);
  if (got.url && !allowed(got.url)) throw new Error("A translator may not ask there.");
  return got;
}

/** What a page's content may steer a translator to ask for: any web address
 *  but Pangur's own, which the extension can reach whatever the page is. */
function allowed(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) && !/(^|\.)pangur\.io\.?$/i.test(hostname);
  } catch {
    return false;
  }
}

async function send({ method, url, headers = {}, body = null, timeout = 15000, charset = "" }, { ext, tabId, pageUrl = "", fetchImpl = fetch } = {}) {
  const inTab = async () => {
    const [{ result } = {}] = await ext.scripting.executeScript({
      target: { tabId },
      args: [{ method, url, headers: safeHeaders(headers), body, charset, timeout }],
      func: async (r) => {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), r.timeout || 15000);
        try {
          const resp = await fetch(r.url, { method: r.method, headers: r.headers, body: r.body ?? undefined, credentials: "include", signal: ctl.signal });
          const buf = await resp.arrayBuffer();
          const type = resp.headers.get("content-type") || "";
          let text;
          try { text = new TextDecoder(r.charset || (type.match(/charset=([^;]+)/i) || [])[1] || "utf-8").decode(buf); } catch { text = new TextDecoder().decode(buf); }
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          return { status: resp.status, statusText: resp.statusText, url: resp.url || r.url, headers, text };
        } catch (err) {
          return { failed: String(err?.message || err) };
        } finally {
          clearTimeout(t);
        }
      },
    });
    if (!result || result.failed) throw new Error(result?.failed || "The page could not make the request.");
    return result;
  };
  const sameSite = (() => { try { return new URL(url).origin === new URL(pageUrl).origin; } catch { return false; } })();
  if (tabId && ext?.scripting && sameSite) {
    try { return await inTab(); } catch { /* from here, then */ }
  }
  const fromHere = async () => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout || 15000);
    try {
      const resp = await fetchImpl(url, { method, headers: safeHeaders(headers), body: body ?? undefined, credentials: "include", redirect: "follow", signal: ctl.signal });
      return await answer(resp, charset);
    } finally {
      clearTimeout(t);
    }
  };
  try {
    return await fromHere();
  } catch (e) {
    if (!tabId || !ext?.scripting || sameSite) throw e;
    return inTab().catch(() => { throw e; });
  }
}

async function answer(resp, charset) {
  const buf = await resp.arrayBuffer();
  let enc = charset;
  if (!enc) enc = (resp.headers.get("content-type") || "").match(/charset=([^;]+)/i)?.[1] || "utf-8";
  let text;
  try { text = new TextDecoder(enc.trim()).decode(buf); } catch { text = new TextDecoder().decode(buf); }
  const headers = {};
  resp.headers.forEach((v, k) => { headers[k] = v; });
  return { status: resp.status, statusText: resp.statusText, url: resp.url, headers, text };
}

// Headers a browser will not let a script set; a translator may still name them.
const FORBIDDEN = /^(referer|cookie|host|origin|user-agent|content-length|connection|accept-encoding)$/i;
const safeHeaders = (h) => Object.fromEntries(Object.entries(h || {}).filter(([k]) => !FORBIDDEN.test(k)));

/** The work a translator made, as the item the popup shows. */
export function itemTypeOf(result) {
  return result?.items?.[0]?.itemType || result?.translator?.itemType || "";
}

const NOT_FIELDS = new Set(["itemType", "creators", "tags", "notes", "attachments", "seeAlso", "complete",
  "itemID", "id", "key", "version", "libraryID", "collections", "relations"]);

/**
 * A translator's item in the shape the extension's own reading has
 * (`extractMetadata`), so the popup shows it and a save that cannot reach
 * grab still makes it. The page's reading fills what the item leaves out.
 */
export function metaFromItem(item, page) {
  const fields = {};
  for (const [k, v] of Object.entries(item || {})) {
    if (NOT_FIELDS.has(k) || v == null || typeof v === "object") continue;
    const s = String(v).trim();
    if (s) fields[k] = s;
  }
  if (!fields.url && page?.url) fields.url = page.url;
  const pdf = (item.attachments || []).find((a) => /pdf/i.test(a.mimeType || "") && a.url);
  const isbn = String(fields.ISBN || "").split(/\s+/)[0].replace(/[^\dXx]/g, "");
  return {
    itemType: item.itemType,
    source: "zotero",
    typedBy: "translator",
    creators: (item.creators || []).map(({ creatorType, firstName, lastName, name }) =>
      (name ? { creatorType, name } : { creatorType, firstName: firstName || "", lastName: lastName || "" })),
    fields,
    identifiers: { doi: fields.DOI || "", isbn, pageIsbn: page?.identifiers?.pageIsbn || "" },
    pdfUrl: pdf?.url || page?.pdfUrl || "",
    isPdf: false,
    isArticle: page?.isArticle || false,
    isVideo: page?.isVideo || false,
    listed: [],
    url: fields.url,
    ...(page?.pageUrl ? { pageUrl: page.pageUrl } : {}),
  };
}
