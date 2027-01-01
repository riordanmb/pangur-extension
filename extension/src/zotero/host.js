/*
 * Pangur's host for Zotero's translation runtime (zotero/translate), loaded
 * after it in the extension's sandboxed page (zotero/sandbox.html). A
 * sandboxed page may evaluate a translator's code but has no extension API
 * and no origin of its own, so everything it needs from outside comes from
 * the popup that embeds it, by message:
 *
 *   - the translators' metadata and code (bundled with the extension, never
 *     fetched from a server, as zotero/translate asks);
 *   - every request a translator makes, which the popup sends with the
 *     reader's own cookies, as Zotero's connector does;
 *   - the reader's choice on a page that lists several works.
 *
 * The page itself arrives as its HTML and address, parsed here, as Zotero's
 * MV3 connector hands a page to its own sandbox.
 *
 * Copyright Pangur. Licensed under the GNU Affero General Public License,
 * version 3 or later, as the Zotero code it runs with is.
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

(function () {
  "use strict";

  // ------------------------------------------------------------- messaging

  let nextId = 1;
  const waiting = new Map();

  /** Ask the popup for something; resolves with its answer. */
  function ask(op, args) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      window.parent.postMessage({ pangurZotero: true, id, op, args }, "*");
    });
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window.parent) return;
    const msg = event.data || {};
    if (!msg.pangurZotero) return;
    if (msg.reply) {
      const w = waiting.get(msg.reply);
      if (!w) return;
      waiting.delete(msg.reply);
      if (msg.error) w.reject(Object.assign(new Error(msg.error.message), msg.error));
      else w.resolve(msg.result);
      return;
    }
    if (msg.op === "run" || msg.op === "detect") {
      let result;
      try {
        result = { result: await (msg.op === "detect" ? detect : run)(msg.args) };
      } catch (e) {
        result = { error: { message: String((e && e.message) || e), stack: String((e && e.stack) || "").split("\n").slice(0, 4).join(" | ") } };
      }
      window.parent.postMessage({ pangurZotero: true, done: msg.id, ...result }, "*");
    }
  });

  // ------------------------------------------------------------ the runtime

  Zotero.Debug.init(0);
  Zotero.Schema.init(globalThis.PANGUR_ZOTERO_CSL);
  Zotero.Date.init(globalThis.PANGUR_ZOTERO_DATE_FORMATS);

  // Translators come from the popup, which reads the copies bundled with
  // the extension.
  Zotero.Repo.getAllTranslatorMetadata = () => ask("metadata");
  Zotero.Repo.getTranslatorCode = (id) => ask("code", { id });

  const DOM_TYPES = new Set(["text/html", "text/xml", "application/xml", "application/xhtml+xml", "image/svg+xml"]);

  /** A response that looks enough like an XMLHttpRequest for translate. */
  function asXhr(res, responseType) {
    const headerText = Object.entries(res.headers || {}).map(([k, v]) => `${k}: ${v}`).join("\r\n");
    let response = res.text;
    if (responseType === "json") {
      try { response = JSON.parse(res.text); } catch { response = null; }
    } else if (responseType === "document") {
      let type = String((res.headers || {})["content-type"] || "text/html").split(";")[0].trim();
      if (!DOM_TYPES.has(type)) type = "text/html";
      response = Zotero.HTTP.wrapDocument(new DOMParser().parseFromString(res.text, type), res.url);
    }
    return {
      status: res.status, statusText: res.statusText || "", responseURL: res.url,
      responseType: responseType || "", response, responseText: res.text,
      getAllResponseHeaders: () => headerText,
      getResponseHeader: (name) => (res.headers || {})[String(name).toLowerCase()] ?? null,
    };
  }

  /** A document as translators expect one: its `location` the page's. */
  Zotero.HTTP.wrapDocument = function (doc, docURL) {
    const location = new URL(docURL);
    location.toString = () => location.href;
    const wrapped = new Proxy(doc, {
      get(target, prop) {
        if (prop === "location") return location;
        if (prop === "evaluate") {
          // XPath on the document itself must be given the real document.
          return function (...args) {
            if (args[1] === wrapped) args[1] = target;
            return target.evaluate(...args);
          };
        }
        const value = target[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return wrapped;
  };

  Zotero.HTTP.request = async function (method, url, options = {}) {
    options = Object.assign({ body: null, headers: {}, timeout: 15000, responseType: "", successCodes: null }, options);
    let body = options.body;
    if (body != null && typeof body !== "string") body = JSON.stringify(body);
    const headers = { ...(options.headers || {}) };
    if (body != null && !headers["Content-Type"]) headers["Content-Type"] = "application/x-www-form-urlencoded";
    const res = await ask("http", { method, url, headers, body, timeout: options.timeout, charset: options.responseCharset || "" });
    const xhr = asXhr(res, options.responseType);
    const bad = options.successCodes === null ? xhr.status < 200 || xhr.status >= 300
      : Array.isArray(options.successCodes) && !options.successCodes.includes(xhr.status);
    if (bad) {
      const err = new Zotero.HTTP.StatusError(xhr, url);
      err.xmlhttp = xhr;
      throw err;
    }
    return xhr;
  };
  Zotero.HTTP.UnexpectedStatusException = Zotero.HTTP.StatusError;

  Zotero.HTTP.doGet = function (url, onDone, responseCharset, cookieSandbox, headers) {
    Zotero.HTTP.request("GET", url, { responseCharset, headers })
      .then(onDone, (e) => onDone({ status: e.status, responseText: e.responseText }));
    return true;
  };
  Zotero.HTTP.doPost = function (url, body, onDone, headers, responseCharset) {
    Zotero.HTTP.request("POST", url, { body, responseCharset, headers })
      .then(onDone, (e) => onDone({ status: e.status, responseText: e.responseText }));
    return true;
  };
  Zotero.HTTP.processDocuments = async function (urls, processor) {
    if (typeof urls === "string") urls = [urls];
    const out = [];
    for (const url of urls) {
      const xhr = await Zotero.HTTP.request("GET", url, { responseType: "document" });
      out.push(await processor(xhr.response, url));
    }
    return out;
  };

  // ------------------------------------------------------------------ a run

  /**
   * Run Zotero's translators on a page: `{html, url}` →
   * `{translator: {label, id, itemType}, items}`, or no translator and no
   * items when none knows the page. A page that lists several works asks
   * the popup which to keep (`select`); the reader's choice is what
   * translates.
   */
  async function run({ html, url }) {
    const doc = Zotero.HTTP.wrapDocument(new DOMParser().parseFromString(html, "text/html"), url);
    const translate = new Zotero.Translate.Web();
    translate.setDocument(doc);
    const translators = await translate.getTranslators();
    if (!translators.length) return { translator: null, items: [] };
    const chosen = translators[0];
    translate.setTranslator(chosen);
    translate.setHandler("select", (_t, items, callback) => {
      ask("select", { items }).then((picked) => callback(picked || {}), () => callback({}));
    });
    let failure = "";
    translate.setHandler("error", (_t, err) => {
      failure = String((err && err.message) || err);
      if (err && err.stack) failure += ` @ ${String(err.stack).split("\n").slice(0, 3).join(" | ")}`;
    });
    const items = await translate.translate({ libraryID: false });
    return {
      translator: { label: chosen.label, id: chosen.translatorID, itemType: chosen.itemType || "" },
      items: (items || []).map(plain),
      failure,
    };
  }

  /**
   * What the translators say the page is, without translating it:
   * `{translator: {label, id, itemType}}`, `itemType` being what the first
   * translator's detectWeb answered ("multiple" for a list), as Zotero's
   * connector reads it for its toolbar button.
   */
  async function detect({ html, url }) {
    const doc = Zotero.HTTP.wrapDocument(new DOMParser().parseFromString(html, "text/html"), url);
    const translate = new Zotero.Translate.Web();
    translate.setDocument(doc);
    const translators = await translate.getTranslators();
    const first = translators[0];
    return { translator: first ? { label: first.label, id: first.translatorID, itemType: first.itemType || "" } : null, items: [] };
  }

  /** An item as plain data, to cross back to the popup. */
  function plain(item) {
    return JSON.parse(JSON.stringify(item, (k, v) => (typeof v === "function" ? undefined : v)));
  }

  window.parent.postMessage({ pangurZotero: true, ready: true }, "*");
})();
