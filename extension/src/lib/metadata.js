// Copyright Pangur, whose own work this file is throughout.
// SPDX-License-Identifier: AGPL-3.0-or-later
// Pangur also builds its iOS share script from it, outside the AGPL: add
// nothing here adapted from Zotero (LICENSING.md, "The iOS share script").
/**
 * What work is this page? Read from the page itself, in the order publishers
 * and catalogues are most reliable about it:
 *
 *   1. Highwire `citation_*` meta tags (journals, repositories, Google Scholar's
 *      own requirement, so nearly every scholarly publisher has them);
 *   2. schema.org JSON-LD (books, catalogues, newer publishers);
 *   3. Dublin Core `DC.*` / `dc.*` meta tags;
 *   4. COinS spans (library catalogues, older sites);
 *   5. a DOI or ISBN in the address or the text near the top;
 *   6. Open Graph and the page's own title, for an ordinary web page.
 *
 * Those give the fields, and a plain reading of the type. The browser
 * extension passes in `pagetype.js` (`types`), which decides the type the way
 * Zotero's connector does for a page no site translator knows: a news site's
 * article is a newspaper article, a blog's post a blog post, a video page a
 * video. That file is adapted from Zotero's code; this one is not, and never
 * imports it, because the iOS share sheet is built from this one.
 *
 * Runs in the page (injected) and in tests (jsdom): it touches nothing but the
 * `document` and the address it is given. The result uses Pangur's (Zotero's)
 * item types and field names, so it can become a reference as it stands.
 */

const DOI_RE = /\b(10\.\d{4,9}\/[^\s"'<>&]+[^\s"'<>&.,;:)\]])/;
const ISBN_RE = /\bISBN(?:[-\s]?1[03])?\s*:?\s*((?:97[89][-\s]?)?\d{1,5}[-\s]?\d{1,7}[-\s]?\d{1,7}[-\s]?[\dXx])\b/;
// What says a page is an article (its text is the work), whatever it links.
const ARTICLE_LD = new Set(["Article", "NewsArticle", "BlogPosting", "OpinionNewsArticle",
  "ReportageNewsArticle", "AnalysisNewsArticle", "LiveBlogPosting", "SocialMediaPosting"]);

/** Fields each item type may carry when saved without a lookup. */
const FIELDS = {
  journalArticle: ["title", "publicationTitle", "volume", "issue", "pages", "date", "DOI", "ISSN",
    "url", "abstractNote", "language", "accessDate"],
  book: ["title", "publisher", "place", "date", "ISBN", "edition", "numPages", "series",
    "url", "abstractNote", "language", "accessDate"],
  bookSection: ["title", "bookTitle", "publisher", "place", "date", "ISBN", "pages",
    "url", "abstractNote", "language", "accessDate"],
  conferencePaper: ["title", "proceedingsTitle", "conferenceName", "publisher", "place", "date",
    "pages", "DOI", "url", "abstractNote", "language", "accessDate"],
  thesis: ["title", "university", "thesisType", "place", "date", "url", "abstractNote",
    "language", "accessDate"],
  report: ["title", "institution", "reportNumber", "place", "date", "url", "abstractNote",
    "language", "accessDate"],
  preprint: ["title", "repository", "archiveID", "date", "DOI", "url", "abstractNote",
    "language", "accessDate"],
  webpage: ["title", "websiteTitle", "date", "url", "abstractNote", "language", "accessDate"],
  // Types Zotero gives pages its generic reading recognises; each list is
  // within that type's fields in Zotero's schema.
  newspaperArticle: ["title", "publicationTitle", "place", "date", "section", "pages", "ISSN",
    "url", "abstractNote", "language", "accessDate"],
  magazineArticle: ["title", "publicationTitle", "volume", "issue", "date", "pages", "ISSN",
    "url", "abstractNote", "language", "accessDate"],
  blogPost: ["title", "blogTitle", "date", "url", "abstractNote", "language", "accessDate"],
  forumPost: ["title", "forumTitle", "date", "url", "abstractNote", "language", "accessDate"],
  encyclopediaArticle: ["title", "encyclopediaTitle", "publisher", "date", "url", "abstractNote",
    "language", "accessDate"],
  videoRecording: ["title", "studio", "date", "runningTime", "url", "abstractNote", "language", "accessDate"],
  film: ["title", "distributor", "date", "runningTime", "url", "abstractNote", "language", "accessDate"],
  audioRecording: ["title", "label", "date", "runningTime", "url", "abstractNote", "language", "accessDate"],
  podcast: ["title", "seriesTitle", "date", "runningTime", "url", "abstractNote", "language", "accessDate"],
  tvBroadcast: ["title", "programTitle", "network", "date", "runningTime", "url", "abstractNote",
    "language", "accessDate"],
  radioBroadcast: ["title", "programTitle", "network", "date", "runningTime", "url", "abstractNote",
    "language", "accessDate"],
  computerProgram: ["title", "company", "versionNumber", "date", "url", "abstractNote", "accessDate"],
  artwork: ["title", "date", "url", "abstractNote", "language", "accessDate"],
  dataset: ["title", "repository", "versionNumber", "date", "DOI", "url", "abstractNote", "language",
    "accessDate"],
  map: ["title", "publisher", "place", "date", "url", "abstractNote", "language", "accessDate"],
  presentation: ["title", "meetingName", "place", "date", "url", "abstractNote", "language", "accessDate"],
  document: ["title", "publisher", "place", "date", "DOI", "url", "abstractNote", "language", "accessDate"],
};

// Where each type keeps the name of what it appeared in (a site, a paper, a
// blog), filled from the site's name when the page's record gave none.
const CONTAINER = {
  webpage: "websiteTitle", newspaperArticle: "publicationTitle", magazineArticle: "publicationTitle",
  blogPost: "blogTitle", forumPost: "forumTitle", encyclopediaArticle: "encyclopediaTitle",
};

// What a file shown in the tab itself is, by its kind.
const FILE_TYPES = { pdf: "document", epub: "book", image: "artwork", audio: "audioRecording",
  video: "videoRecording", document: "document" };

function metas(doc, ...names) {
  const want = names.map((n) => n.toLowerCase());
  const out = [];
  for (const el of doc.querySelectorAll("meta[name], meta[property]")) {
    const key = (el.getAttribute("name") || el.getAttribute("property") || "").toLowerCase();
    if (want.includes(key)) {
      const v = (el.getAttribute("content") || "").trim();
      if (v) out.push(v);
    }
  }
  return out;
}

const first = (doc, ...names) => metas(doc, ...names)[0] || "";

export function cleanDoi(value) {
  if (!value) return "";
  const m = decodeURIComponent(String(value)).match(DOI_RE);
  return m ? m[1].replace(/\/(full|abstract|pdf|epdf)$/i, "").replace(/\.pdf$/i, "") : "";
}

export function cleanIsbn(value) {
  const digits = String(value || "").replace(/[^\dXx]/g, "").toUpperCase();
  return digits.length === 10 || digits.length === 13 ? digits : "";
}

/** "Doe, Jane", "Jane Doe" or "Doe J" → a Zotero creator. */
export function creator(name, creatorType = "author") {
  const n = String(name || "").replace(/\s+/g, " ").trim().replace(/[.,;]+$/, "");
  if (!n) return null;
  if (n.includes(",")) {
    const [last, ...rest] = n.split(",");
    return { creatorType, lastName: last.trim(), firstName: rest.join(",").trim() };
  }
  const parts = n.split(" ");
  if (parts.length === 1) return { creatorType, name: n };
  return { creatorType, firstName: parts.slice(0, -1).join(" "), lastName: parts[parts.length - 1] };
}

function isoDate(value) {
  const v = String(value || "").trim();
  if (!v) return "";
  const m = v.match(/^(\d{4})(?:[/-](\d{1,2})(?:[/-](\d{1,2}))?)?/);
  if (m) return [m[1], m[2] && m[2].padStart(2, "0"), m[3] && m[3].padStart(2, "0")].filter(Boolean).join("-");
  return v;
}

function absolute(href, base) {
  try { return new URL(href, base).href; } catch { return ""; }
}

// ------------------------------------------------------------------ Highwire

function fromHighwire(doc, url, base = url) {
  const title = first(doc, "citation_title");
  if (!title) return null;
  const journal = first(doc, "citation_journal_title");
  const conference = first(doc, "citation_conference_title");
  const inbook = first(doc, "citation_inbook_title", "citation_book_title");
  const thesis = first(doc, "citation_dissertation_institution");
  const report = first(doc, "citation_technical_report_institution");
  const isbn = cleanIsbn(first(doc, "citation_isbn"));
  const archive = first(doc, "citation_preprint_server") || (/arxiv\.org|biorxiv|medrxiv|ssrn/.test(url) ? new URL(url).hostname : "");
  let itemType = "journalArticle";
  if (conference) itemType = "conferencePaper";
  else if (inbook) itemType = "bookSection";
  else if (thesis) itemType = "thesis";
  else if (report) itemType = "report";
  else if (!journal && archive) itemType = "preprint";
  else if (!journal && isbn) itemType = "book";

  const authors = metas(doc, "citation_author").map((a) => creator(a)).filter(Boolean);
  const editors = metas(doc, "citation_editor").map((a) => creator(a, "editor")).filter(Boolean);
  const firstPage = first(doc, "citation_firstpage");
  const lastPage = first(doc, "citation_lastpage");
  return {
    itemType,
    source: "citation",
    creators: [...authors, ...editors],
    fields: {
      title,
      publicationTitle: journal,
      proceedingsTitle: conference,
      conferenceName: conference,
      bookTitle: inbook,
      university: thesis,
      institution: report,
      repository: archive,
      volume: first(doc, "citation_volume"),
      issue: first(doc, "citation_issue"),
      pages: firstPage && lastPage && firstPage !== lastPage ? `${firstPage}-${lastPage}` : firstPage,
      date: isoDate(first(doc, "citation_publication_date", "citation_date", "citation_online_date", "citation_year")),
      publisher: first(doc, "citation_publisher", "dc.publisher"),
      DOI: cleanDoi(first(doc, "citation_doi", "dc.identifier", "prism.doi")),
      ISBN: isbn,
      ISSN: first(doc, "citation_issn"),
      language: first(doc, "citation_language", "dc.language"),
      abstractNote: first(doc, "citation_abstract", "dc.description", "description"),
      reportNumber: first(doc, "citation_technical_report_number"),
      archiveID: first(doc, "citation_arxiv_id"),
    },
    // Resolved against the tab's own address: through a proxy, the PDF is
    // the proxy's, which the reader's access reaches.
    pdfUrl: absolute(first(doc, "citation_pdf_url"), base),
  };
}

// ------------------------------------------------------------------- JSON-LD

/** The schema.org nodes a page describes itself with in JSON-LD. */
export function schemaNodes(doc) {
  const out = [];
  for (const el of doc.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try { data = JSON.parse(el.textContent || ""); } catch { continue; }
    const stack = Array.isArray(data) ? [...data] : [data];
    while (stack.length) {
      const node = stack.shift();
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) { stack.push(...node); continue; }
      if (Array.isArray(node["@graph"])) stack.push(...node["@graph"]);
      out.push(node);
    }
  }
  return out;
}

/** The schema.org types a node names, as bare lower-case words. */
export const schemaTypesOf = (node) => (Array.isArray(node?.["@type"]) ? node["@type"] : [node?.["@type"]])
  .filter((t) => typeof t === "string").map((t) => t.replace(/^.*[/#:]/, "").trim().toLowerCase());

const LD_TYPES = {
  Book: "book", Chapter: "bookSection", ScholarlyArticle: "journalArticle",
  // schema.org's plain Article is any article (Wikipedia, a newspaper); only
  // ScholarlyArticle means a journal's.
  Article: "webpage", NewsArticle: "webpage", BlogPosting: "webpage",
  Thesis: "thesis", Report: "report",
};

const ldNodes = schemaNodes;

const ldText = (v) => (typeof v === "string" ? v : v && typeof v === "object" ? (v.name || v["@value"] || "") : "");
const ldList = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** The node that describes the work: a named one of a type we know; with the
 *  extension's fuller table (`schemaTypes`, its guesses marked `~`), a sure
 *  type (a NewsArticle, a Book) before a guess (an Article). */
function workNode(doc, schemaTypes) {
  const named = ldNodes(doc).filter((n) => n.name || n.headline);
  if (!schemaTypes) return named.find((n) => ldList(n["@type"]).some((t) => t in LD_TYPES)) || null;
  const sure = (n) => schemaTypesOf(n).some((t) => schemaTypes[t] && !schemaTypes[t].startsWith("~"));
  return named.find(sure) || named.find((n) => schemaTypesOf(n).some((t) => t in schemaTypes)) || null;
}

function fromJsonLd(doc, url, schemaTypes) {
  const node = workNode(doc, schemaTypes);
  if (!node) return null;
  const type = ldList(node["@type"]).find((t) => t in LD_TYPES);
  const itemType = LD_TYPES[type] || "webpage";
  const isPart = node.isPartOf && typeof node.isPartOf === "object" ? node.isPartOf : null;
  return {
    itemType,
    source: "json-ld",
    creators: [
      ...ldList(node.author).map((a) => creator(ldText(a))),
      ...ldList(node.editor).map((a) => creator(ldText(a), "editor")),
    ].filter(Boolean),
    fields: {
      title: ldText(node.name) || ldText(node.headline),
      bookTitle: itemType === "bookSection" ? ldText(isPart) : "",
      websiteTitle: itemType === "webpage" ? ldText(node.publisher) : "",
      publicationTitle: itemType === "journalArticle" ? ldText(isPart && (isPart.isPartOf || isPart))
        : ldText(isPart) || ldText(node.publisher),
      publisher: itemType !== "webpage" ? ldText(node.publisher) : "",
      date: isoDate(ldText(node.datePublished) || ldText(node.dateCreated)),
      ISBN: cleanIsbn(ldText(node.isbn)),
      DOI: cleanDoi(ldText(node.doi) || ldList(node.sameAs).map(ldText).find((s) => /doi\.org/.test(s)) || ""),
      numPages: ldText(node.numberOfPages),
      edition: ldText(node.bookEdition),
      language: ldText(node.inLanguage),
      abstractNote: ldText(node.description),
    },
    pdfUrl: "",
  };
}

// --------------------------------------------------------------- Dublin Core

function fromDublinCore(doc) {
  const title = first(doc, "dc.title", "dcterms.title");
  if (!title) return null;
  const ident = metas(doc, "dc.identifier", "dcterms.identifier");
  const doi = ident.map(cleanDoi).find(Boolean) || "";
  const isbn = ident.map((i) => (/isbn/i.test(i) || /^[\d-]{10,17}X?$/i.test(i) ? cleanIsbn(i) : "")).find(Boolean) || "";
  const type = first(doc, "dc.type", "dcterms.type").toLowerCase();
  const itemType = /thesis|dissertation/.test(type) ? "thesis" : /book/.test(type) || isbn ? "book"
    : /article|text/.test(type) || doi ? "journalArticle" : "webpage";
  return {
    itemType,
    source: "dublin-core",
    creators: metas(doc, "dc.creator", "dcterms.creator").map((a) => creator(a)).filter(Boolean),
    fields: {
      title,
      publisher: first(doc, "dc.publisher", "dcterms.publisher"),
      date: isoDate(first(doc, "dc.date", "dcterms.issued", "dcterms.date")),
      DOI: doi,
      ISBN: isbn,
      language: first(doc, "dc.language", "dcterms.language"),
      abstractNote: first(doc, "dc.description", "dcterms.abstract"),
    },
    pdfUrl: "",
  };
}

// --------------------------------------------------------------------- COinS

const COINS_GENRES = { article: "journalArticle", book: "book", bookitem: "bookSection",
  proceeding: "conferencePaper", conference: "conferencePaper", report: "report" };

function fromCoins(doc) {
  const span = doc.querySelector("span.Z3988[title]");
  return span ? coinsRecord(span) : null;
}

/** Every work a page's COinS spans describe (a catalogue's results list). */
function allCoins(doc) {
  return [...doc.querySelectorAll("span.Z3988[title]")].map(coinsRecord).filter(Boolean);
}

function coinsRecord(span) {
  const q = new URLSearchParams(span.getAttribute("title") || "");
  const g = (k) => q.get(`rft.${k}`) || "";
  const title = g("atitle") || g("btitle") || g("title");
  if (!title) return null;
  const isBook = /book/.test(q.get("rft_val_fmt") || "") && !g("atitle");
  const itemType = COINS_GENRES[g("genre")] || (isBook ? "book" : "journalArticle");
  const authors = q.getAll("rft.au").map((a) => creator(a));
  if (!authors.length && (g("aulast") || g("aufirst"))) {
    authors.push({ creatorType: "author", lastName: g("aulast"), firstName: g("aufirst") });
  }
  const ids = q.getAll("rft_id");
  return {
    itemType,
    source: "coins",
    creators: authors.filter(Boolean),
    fields: {
      title,
      publicationTitle: g("jtitle"),
      bookTitle: itemType === "bookSection" ? g("btitle") : "",
      volume: g("volume"), issue: g("issue"),
      pages: g("pages") || [g("spage"), g("epage")].filter(Boolean).join("-"),
      date: isoDate(g("date")),
      publisher: g("pub"), place: g("place"),
      ISBN: cleanIsbn(g("isbn")), ISSN: g("issn"),
      DOI: ids.map(cleanDoi).find(Boolean) || "",
    },
    pdfUrl: "",
  };
}

// ---------------------------------------------------------- the plain page

function fromPage(doc, url) {
  const title = first(doc, "og:title", "twitter:title") || (doc.title || "").trim();
  return {
    itemType: "webpage",
    source: "page",
    creators: metas(doc, "author", "article:author").filter((a) => !/^https?:/.test(a))
      .map((a) => creator(a)).filter(Boolean),
    fields: {
      title,
      websiteTitle: first(doc, "og:site_name") || (url ? new URL(url).hostname.replace(/^www\./, "") : ""),
      date: isoDate(first(doc, "article:published_time", "date", "pubdate")),
      abstractNote: first(doc, "og:description", "description"),
      language: (doc.documentElement && doc.documentElement.lang) || "",
    },
    pdfUrl: "",
  };
}

/** A DOI or ISBN the page shows without saying so in its metadata.
 *  `ownDoi` is one the page claims for itself (its address, its meta tags);
 *  `linkedDoi` is the single DOI its links point to, and only when there is
 *  exactly one: a page with a reference list links to the works it cites,
 *  and none of them is the page. */
/** The page's text, its runs joined with a space: "Fantastic Mr Fox" then
 *  "ISBN 13" in the next element must not read as one word. */
function pageText(doc, max = 20000) {
  if (!doc.body) return "";
  const out = [];
  let length = 0;
  const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
  while (length < max && walker.nextNode()) {
    const node = walker.currentNode;
    if (/^(SCRIPT|STYLE|NOSCRIPT)$/.test(node.parentNode?.nodeName || "")) continue;
    const t = node.nodeValue || "";
    if (!t.trim()) continue;
    out.push(t);
    length += t.length + 1;
  }
  return out.join(" ").slice(0, max);
}

function identifiersInPage(doc, url) {
  const ownDoi = cleanDoi(url) || cleanDoi(first(doc, "dc.identifier", "prism.doi"));
  const linked = new Set([...doc.querySelectorAll('a[href*="doi.org/10."]')]
    .map((a) => cleanDoi(a.href)).filter(Boolean));
  const text = pageText(doc);
  // Every DOI the page shows or links, in order, with the words of a link
  // that names it (a contents page's titles), for a page that lists works.
  const dois = [];
  const doiTitles = {};
  for (const a of doc.querySelectorAll('a[href*="10."]')) {
    const d = /doi/i.test(a.href) ? cleanDoi(a.href) : "";
    if (!d) continue;
    if (!dois.includes(d)) dois.push(d);
    const words = (a.textContent || "").replace(/\s+/g, " ").trim();
    if (!doiTitles[d] && words.length > 15 && !cleanDoi(words)) doiTitles[d] = words.slice(0, 300);
  }
  for (const m of text.matchAll(new RegExp(DOI_RE.source, "g"))) {
    const d = cleanDoi(m[1]);
    if (d && !dois.includes(d)) dois.push(d);
  }
  const isbnMatch = text.match(ISBN_RE);
  const marked = [...doc.querySelectorAll('[itemprop="isbn"]')]
    .map((el) => cleanIsbn(el.getAttribute("content") || el.textContent)).find(Boolean) || "";
  return {
    ownDoi,
    linkedDoi: linked.size === 1 ? [...linked][0] : "",
    isbn: marked || (isbnMatch ? cleanIsbn(isbnMatch[1]) : ""),
    dois, doiTitles,
  };
}

/** The page says it is an article (JSON-LD, og:type): its text is the work. */
function isArticlePage(doc) {
  if (/^article/i.test(first(doc, "og:type"))) return true;
  return ldNodes(doc).some((n) => ldList(n["@type"]).some((t) => ARTICLE_LD.has(t)));
}

function fill(record, extra) {
  for (const [k, v] of Object.entries(extra)) if (v && !record.fields[k]) record.fields[k] = v;
  return record;
}

/**
 * The work on the page: `{itemType, source, creators, fields, identifiers,
 * pdfUrl, isPdf}`. `fields` holds only what the item type accepts, each one
 * non-empty. `isPdf` is true when the tab itself shows a PDF. `types` is the
 * extension's reading of the type (`pagetype.js`'s `pageType` and
 * `SCHEMA_TYPES`); without it the record's own type stands.
 */
export function extractMetadata(doc, pageUrl, { contentType = "", types = null } = {}) {
  // A page read through a library's proxy is the publisher's page: Zotero
  // matches its translators against the publisher's address, and so must
  // Pangur's grab, which cannot reach the proxy. The tab's own address stays
  // beside it, for what only the reader's session can fetch.
  const url = properUrl(pageUrl);
  const ctype = String(contentType || doc.contentType || "").toLowerCase();
  const isPdf = /pdf/.test(ctype) || /\.pdf(\?|#|$)/i.test(url);
  const fileKind = isPdf ? "pdf" : tabFileKind(ctype);
  if (fileKind) return fileInTab(url, fileKind, ctype);

  const record = fromHighwire(doc, url, pageUrl) || fromJsonLd(doc, url, types?.SCHEMA_TYPES) || fromDublinCore(doc)
    || fromCoins(doc) || fromPage(doc, url);
  const found = identifiersInPage(doc, url);
  const declared = types ? types.pageType(doc, url) : { itemType: "", guessed: true, by: "" };
  // COinS speaks for one work only when the page carries one span; Zotero's
  // COinS reading comes before its reading of the page's tags.
  const coins = allCoins(doc);
  let itemType = declared.by === "highwire" && !declared.guessed ? declared.itemType
    : record.source === "coins" && coins.length === 1 ? record.itemType
      : declared.itemType || record.itemType;
  // A plain page with no record of its own, linking to one work by DOI, is
  // that work's page (a repository landing page, a library record). A page
  // with a record of its own is what its record says, whatever it links to.
  const doi = found.ownDoi || (record.source === "page" ? found.linkedDoi : "");
  if (record.source === "page" && doi && (itemType === "webpage" || declared.guessed)) itemType = "journalArticle";
  if (!FIELDS[itemType]) itemType = FIELDS[record.itemType] ? record.itemType : "webpage";

  // What the work appeared in: the record's own word, else the site's name.
  const site = first(doc, "og:site_name") || hostOf(url);
  const container = record.fields.publicationTitle || record.fields.websiteTitle || site;
  if (CONTAINER[itemType] && !record.fields[CONTAINER[itemType]]) {
    record.fields[CONTAINER[itemType]] = itemType === "webpage" ? record.fields.websiteTitle || site : container;
  }
  fill(record, { DOI: doi, url, accessDate: new Date().toISOString().slice(0, 10) });
  if (record.source !== "page") fill(record, pageExtras(doc));
  if (itemType === "book" || itemType === "bookSection") {
    fill(record, { ISBN: found.isbn || cleanIsbn(first(doc, "book:isbn", "books:isbn")) });
  }
  if (record.source === "page" && itemType !== "webpage") {
    // A page known only by its tags may still name its authors as a book's.
    record.creators = record.creators.length ? record.creators
      : metas(doc, "book:author", "books:author").filter((a) => !/^https?:/.test(a)).map((a) => creator(a)).filter(Boolean);
  }

  const allowed = FIELDS[itemType] || FIELDS.webpage;
  const fields = {};
  for (const k of allowed) {
    const v = record.fields[k];
    if (v && String(v).trim()) fields[k] = String(v).trim();
  }
  return {
    itemType,
    source: record.source,
    // What decided the type, as `pagetype.js` reads it: for the popup and
    // for checking the extension's reading against Zotero's.
    typedBy: declared.by || record.source,
    creators: record.creators,
    fields,
    // pageIsbn: an ISBN printed on the page, whatever its record says the
    // page is; the server falls back on it when nothing recognises the page
    // and the page is not an article (`imports/grab.py`).
    identifiers: { doi: record.fields.DOI || "", isbn: record.fields.ISBN || "", pageIsbn: found.isbn },
    pdfUrl: record.pdfUrl || "",
    isPdf: false,
    isArticle: isArticlePage(doc),
    // The page says it is a video (og:type video.*): a player, not a text.
    isVideo: /^video/i.test(first(doc, "og:type")),
    // The works a page lists, when it lists several (a catalogue's results,
    // a reading list): Zotero's "multiple". Each is a record of its own.
    listed: listedWorks(doc, url, coins, found, record),
    url,
    ...(url !== pageUrl ? { pageUrl } : {}),
  };
}

// The hosts library proxies answer on, after the publisher's own name.
const PROXY_HOST = /(^|\.)(ezproxy\d*|libproxy\d*|proxy\d*|idm\.oclc\.org|openathens\.net|eresources|e-resources)(\.|$)/i;

/**
 * The publisher's own address for a page read through a library proxy, or
 * the address as it is. EZproxy writes the publisher's host into its own,
 * dots as hyphens and hyphens doubled (`www-jstor-org.ezproxy.ed.ac.uk` is
 * `www.jstor.org`), or, in its older form, whole in front of it
 * (`www.jstor.org.ezproxy.ed.ac.uk`); a login address carries it as `url=`.
 */
export function properUrl(url) {
  let u;
  try { u = new URL(url); } catch { return url; }
  const login = /\/login$/i.test(u.pathname) && PROXY_HOST.test(u.hostname) ? u.searchParams.get("url") || u.searchParams.get("qurl") : "";
  if (login && /^https?:\/\//i.test(login)) return properUrl(login);
  const [head, ...rest] = u.hostname.split(".");
  const tail = rest.join(".");
  let host = "";
  if (head.includes("-") && PROXY_HOST.test(tail)) {
    host = head.replace(/--/g, "\u0000").replace(/-/g, ".").replace(/\u0000/g, "-");
  } else {
    const at = u.hostname.search(/\.(ezproxy|libproxy)\d*\./i);
    if (at > 0) host = u.hostname.slice(0, at);
  }
  // Only a name that ends as a real host does (`.org`, `.co.uk`) is a
  // publisher's; anything else is the proxy's own page.
  if (!host || !/\.[a-z]{2,}$/i.test(host) || !host.includes(".")) return url;
  return `${u.protocol}//${host}${u.pathname}${u.search}${u.hash}`;
}

/** The kind of file a tab shows when it shows one rather than a page. */
function tabFileKind(ctype) {
  if (!ctype || /html|xml|^text\//.test(ctype)) return "";
  if (/epub/.test(ctype)) return "epub";
  if (/^image\//.test(ctype)) return "image";
  if (/^audio\//.test(ctype)) return "audio";
  if (/^video\//.test(ctype)) return "video";
  if (/msword|officedocument|opendocument|rtf/.test(ctype)) return "document";
  return "";
}

/** A file open in the tab itself (a PDF, an EPUB, a picture, a recording):
 *  the file is the copy, and what it is comes from reading it (Zotero
 *  saves such a tab as a file and recognises it; Pangur's grab reads it). */
function fileInTab(url, kind, ctype) {
  const doi = cleanDoi(url);
  const name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
  return {
    itemType: kind === "pdf" && doi ? "journalArticle" : FILE_TYPES[kind] || "document",
    source: kind === "pdf" ? "pdf" : "file",
    typedBy: "file",
    creators: [],
    fields: { title: name.replace(/\.[a-z0-9]{2,5}$/i, "") || name },
    identifiers: { doi, isbn: "" },
    pdfUrl: kind === "pdf" ? url : "",
    isPdf: kind === "pdf",
    isFile: kind !== "pdf",
    contentType: ctype,
    listed: [],
    url,
  };
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

/** What an ordinary page says beside a richer record: its language, its
 *  summary. */
function pageExtras(doc) {
  return {
    language: (doc.documentElement && doc.documentElement.lang) || "",
    abstractNote: first(doc, "og:description", "description"),
  };
}

/** The works a page lists: several COinS spans, or several DOIs on a page
 *  that is no work itself and whose address names none (Zotero's DOI
 *  reading of a contents page). An article's own reference list is not a
 *  listing: a page with a record of its own lists nothing. */
function listedWorks(doc, url, coins, found, record) {
  if (coins.length > 1) {
    return coins.slice(0, 200).map((c) => ({
      itemType: c.itemType, title: c.fields.title, creators: c.creators,
      fields: Object.fromEntries(Object.entries(c.fields).filter(([, v]) => v)),
      doi: c.fields.DOI || "", isbn: c.fields.ISBN || "",
    }));
  }
  if (record.source !== "page" || found.ownDoi || found.dois.length < 2) return [];
  return found.dois.slice(0, 200).map((d) => ({ doi: d, title: found.doiTitles[d] || "" }));
}
