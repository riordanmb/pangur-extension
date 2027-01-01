// Copyright Pangur, whose own work this file is throughout.
// SPDX-License-Identifier: AGPL-3.0-or-later
// Pangur also builds its iOS share script from it, outside the AGPL: add
// nothing here adapted from Zotero (LICENSING.md, "The iOS share script").
/**
 * The files a page links that could be a work's reading copy: a PDF, a Word
 * or OpenDocument file, an EPUB, a recording, a table. The share sheet hands
 * them to the server's grab (`file_links`), which decides with what Zotero
 * says the page is whether one of them is the copy (`imports/copyplan.py`;
 * `file_links_in` there is this file's server-side twin).
 *
 * The extensions are the reading-copy rows of `api/pangur/media/kinds.py`;
 * `tests/files.test.js` holds them to `shared/media-kinds.json`.
 */

export const FILE_EXTENSIONS = {
  ".pdf": "pdf",
  ".doc": "document", ".docx": "document", ".odt": "document", ".rtf": "document",
  ".epub": "epub",
  ".mp3": "audio", ".m4a": "audio", ".aac": "audio", ".wav": "audio", ".flac": "audio",
  ".ogg": "audio", ".oga": "audio", ".weba": "audio", ".opus": "audio", ".aif": "audio", ".aiff": "audio",
  ".mp4": "video", ".m4v": "video", ".mov": "video", ".webm": "video", ".mkv": "video",
  ".avi": "video", ".ogv": "video",
  ".csv": "table", ".tsv": "table", ".xlsx": "table", ".ods": "table",
};

const DOCUMENT_TYPES = new Set([
  "application/msword", "application/rtf", "text/rtf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text",
]);
const TABLE_TYPES = new Set([
  "text/csv", "text/tab-separated-values",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.spreadsheet",
]);

const STREAM = /\.(m3u8|mpd)(\?|#|$)/i;
const PDF_HREF = /(\.pdf(\?|$)|\/pdf\/|[?&]type=printable|\/download\/)/i;
const NOT_ARTICLE = /(figure|supp|appendix|supplement|si\d|cover|sample|licen[cs]e|reviewer)/i;
const MAX_LINKS = 40;

/** The kind a content type names, or "" when it names none a copy can be. */
export function kindOfType(type) {
  const t = String(type || "").split(";")[0].trim().toLowerCase();
  if (!t) return "";
  if (t === "application/pdf") return "pdf";
  if (t === "application/epub+zip") return "epub";
  if (DOCUMENT_TYPES.has(t)) return "document";
  if (TABLE_TYPES.has(t)) return "table";
  if (t.startsWith("audio/")) return "audio";
  if (t.startsWith("video/")) return "video";
  return "";
}

/** The kind a link is, from its declared type, its path, or the caller's
 * own word (`hint`: a `<video>` is a video). "" when it is no file. */
export function kindOf(url, type = "", hint = "") {
  if (!/^https?:\/\//i.test(url) || STREAM.test(url)) return "";
  const fromType = kindOfType(type);
  if (fromType) return fromType;
  let path = "";
  try { path = new URL(url).pathname.toLowerCase(); } catch { return ""; }
  const dot = path.lastIndexOf(".");
  const ext = dot > path.lastIndexOf("/") ? path.slice(dot) : "";
  if (ext && FILE_EXTENSIONS[ext]) return FILE_EXTENSIONS[ext];
  if (ext && ext !== ".php" && ext !== ".aspx" && ext !== ".jsp") return "";
  return hint || "";
}

function absolute(href, base) {
  try { return new URL(String(href || "").trim(), base).href; } catch { return ""; }
}

/** `[{url, kind, type, source}]`, most trusted source first, each address once. */
export function fileLinksIn(doc, base) {
  const out = [];
  const seen = new Set();
  const add = (href, { type = "", hint = "", source }) => {
    const url = absolute(href, base);
    const kind = url && kindOf(url, type, hint);
    if (!kind || seen.has(url)) return;
    seen.add(url);
    out.push({ url, kind, type: String(type || "").split(";")[0].trim(), source });
  };

  for (const el of doc.querySelectorAll('meta[name="citation_pdf_url"]')) {
    add(el.getAttribute("content"), { hint: "pdf", source: "citation" });
  }
  for (const el of doc.querySelectorAll("link[href][type]")) {
    const type = el.getAttribute("type") || "";
    if (!/html/i.test(type)) add(el.getAttribute("href"), { type, source: "alternate" });
  }
  for (const el of doc.querySelectorAll("meta[property], meta[name]")) {
    const name = (el.getAttribute("property") || el.getAttribute("name") || "").toLowerCase();
    if (/^og:(video|audio)(:url|:secure_url)?$/.test(name)) {
      add(el.getAttribute("content"), { hint: name.includes("video") ? "video" : "audio", source: "embed" });
    }
  }
  for (const el of doc.querySelectorAll("video[src], audio[src], video source[src], audio source[src]")) {
    const media = el.closest("video") ? "video" : "audio";
    add(el.getAttribute("src"), { type: el.getAttribute("type") || "", hint: media, source: "embed" });
  }
  const anchors = [...doc.querySelectorAll("a[href]")]
    .map((a) => a.getAttribute("href") || "")
    .filter((h) => !/^(#|javascript:|mailto:)/i.test(h));
  // The article beats its figure supplement, as the server ranks them.
  anchors.sort((a, b) => Number(NOT_ARTICLE.test(a)) - Number(NOT_ARTICLE.test(b)));
  for (const href of anchors) {
    if (out.length >= MAX_LINKS) break;
    add(href, { hint: PDF_HREF.test(href) ? "pdf" : "", source: "anchor" });
  }
  return out.slice(0, MAX_LINKS);
}

const EXTENSIONS = { pdf: ".pdf", document: ".docx", epub: ".epub", audio: ".mp3", video: ".mp4", table: ".csv" };

/** What the bytes say they are, for the few that announce themselves. */
export function sniff(buf) {
  const head = String.fromCharCode(...buf.subarray(0, 12));
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("ID3")) return "audio/mpeg";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WAVE") return "audio/wav";
  if (head.startsWith("fLaC")) return "audio/flac";
  if (head.startsWith("OggS")) return "audio/ogg";
  return "";
}

/** A fetched file checked as a reading copy: `{type, name}`, or null when it
 *  is not one (a web page in its place is a sign-in, never the copy). */
export function judgeFile(buf, declared, finalUrl) {
  const ctype = String(declared || "").split(";")[0].trim().toLowerCase();
  if (/html/.test(ctype) || buf.byteLength < 5) return null;
  const head = String.fromCharCode(...buf.subarray(0, 15)).toLowerCase();
  if (head.startsWith("<!doctype html") || head.startsWith("<html")) return null;
  const type = sniff(buf) || (kindOfType(ctype) ? ctype : "");
  const kind = kindOfType(type) || kindOf(finalUrl);
  if (!kind) return null;
  let name = "download";
  try { name = decodeURIComponent(new URL(finalUrl).pathname.split("/").pop() || "download"); } catch { /* keep */ }
  if (kindOf(`https://x/${name}`) !== kind) name = `${name.replace(/\.[^.]*$/, "") || "download"}${EXTENSIONS[kind]}`;
  return { type: type || "application/octet-stream", name };
}

/** The page as the reader sees it, without what is never its text (scripts,
 * styles, frames), for the server to keep as the reading copy of a page
 * that is its own work. Capped: a share extension has little memory. */
export function pageHtml(doc, max = 3 * 1024 * 1024) {
  if (!doc.documentElement) return "";
  const copy = doc.documentElement.cloneNode(true);
  for (const el of copy.querySelectorAll("script, style, noscript, template, iframe, svg, canvas, link[rel=stylesheet]")) {
    el.remove();
  }
  const html = "<!doctype html>\n" + copy.outerHTML;
  return html.length > max ? "" : html;
}
