// Adapted by Pangur, December 2026, from Zotero's translators "RDF" (its
// `detectType`) and "Embedded Metadata": the type vocabularies and their
// order are theirs (github.com/zotero/translators).
// Copyright © 2011 Center for History and New Media, George Mason University
// Copyright © 2011 Avram Lyon and the Center for History and New Media
// Changes copyright © 2026-2027 Pangur
// SPDX-License-Identifier: AGPL-3.0-or-later
// It must never reach the iOS or Mac app, nor the API (LICENSING.md).
/**
 * What kind of work a page says it is, read the way Zotero's connector reads
 * a page no site translator knows (its "Embedded Metadata", "COinS" and "DOI"
 * translators), so a page saved here gets the type Zotero would give it.
 *
 * Zotero's order, which this follows:
 *
 *   1. Highwire tags that name a container are surest: a journal title makes
 *      a journal article, a conference a paper, a book title a chapter, a
 *      degree-granting institution a thesis, a report institution a report.
 *   2. Then a type a vocabulary states outright, in this order: PRISM,
 *      ePrints, Open Graph, Dublin Core, schema.org (JSON-LD or microdata).
 *   3. Then a default: a bare `citation_title` (an article), a
 *      `citation_isbn` (a book), a blog's generator or WordPress's own marks
 *      (a blog post), and any vocabulary at all (a web page).
 *   4. Last, each vocabulary's guesses: `og:type=article`, `DC.type=Text`.
 *
 * Zotero reads no JSON-LD in its generic path; this does, at schema.org's
 * place in the order, since publishers without Highwire tags now mostly
 * describe themselves there. Pure: it reads the document and nothing else.
 */

import { schemaNodes, schemaTypesOf } from "./metadata.js";

// ePrints' and PRISM's type words, also used in Dublin Core by repositories
// (lower-cased, spaces removed). `null` is "no type", a guess is marked `~`.
const REPOSITORY_TYPES = {
  book: "book", authoredbook: "book", electronicbook: "book", ebook: "book",
  bookedit: "book", proceedings: "book", monograph: "book",
  bookitem: "bookSection", bookchapter: "bookSection", book_section: "bookSection", chapter: "bookSection",
  conferenceitem: "conferencePaper", conferencepaper: "conferencePaper", conferenceposter: "conferencePaper",
  confpaper: "conferencePaper", conference_item: "conferencePaper", conferenceobject: "conferencePaper",
  article: "journalArticle", journalitem: "journalArticle", journalarticle: "journalArticle",
  submittedjournalarticle: "journalArticle", "text.serial.journal": "journalArticle",
  scholarlytext: "journalArticle", contributiontoperiodical: "journalArticle",
  newsitem: "newspaperArticle",
  report: "report", techreport: "report", workingpaper: "report", technicalreport: "report",
  thesis: "thesis", dissertation: "thesis", bachelorthesis: "thesis", masterthesis: "thesis",
  doctoralthesis: "thesis", phdthesis: "thesis", mastersthesis: "thesis",
  patent: "patent", dataset: "dataset", map: "map",
  homepage: "webpage", webpage: "webpage", website: "webpage",
  illustration: "artwork", ad_item: "artwork", mu_item: "audioRecording",
  preprint: "preprint",
  // The DCMI type vocabulary is broad: only guesses.
  event: "~presentation", image: "~artwork", stillimage: "~artwork", movingimage: "~videoRecording",
  sound: "~audioRecording", software: "~computerProgram", text: "~journalArticle",
  musicitem: "~audioRecording", artdesignitem: "~artwork",
};

// Zotero's own item type names, accepted as they are wherever a type is given.
const ITEM_TYPES = new Set(["artwork", "audioRecording", "bill", "blogPost", "book", "bookSection",
  "case", "computerProgram", "conferencePaper", "dataset", "dictionaryEntry", "document", "email",
  "encyclopediaArticle", "film", "forumPost", "hearing", "instantMessage", "interview",
  "journalArticle", "letter", "magazineArticle", "manuscript", "map", "newspaperArticle", "patent",
  "podcast", "preprint", "presentation", "radioBroadcast", "report", "standard", "statute", "thesis",
  "tvBroadcast", "videoRecording", "webpage"]);

const OG_TYPES = {
  "video.movie": "videoRecording", "video.episode": "videoRecording", "video.tv_show": "videoRecording",
  "video.other": "videoRecording", book: "book", "books.book": "book",
  "music.song": "audioRecording", "music.album": "audioRecording", website: "webpage",
  article: "~journalArticle",
};

const PRISM_AGGREGATION = { book: "bookSection", journal: "journalArticle", magazine: "magazineArticle",
  newsletter: "newspaperArticle", feed: "~blogPost" };
const PRISM_GENRE = { blogentry: "blogPost", homepage: "webpage", webliography: "webpage",
  interview: "interview", letters: "letter", biography: "book", autobiography: "book",
  column: "~newspaperArticle", newsbulletin: "~newspaperArticle", opinion: "~newspaperArticle",
  coverstory: "~magazineArticle", essay: "~magazineArticle", feature: "~magazineArticle",
  analysis: "~journalArticle" };

// schema.org's types (lower-cased). Its plain `Article` is any article at
// all, so it is no more than a guess, and a page that says anything else
// is a web page before it is that guess.
export const SCHEMA_TYPES = {
  scholarlyarticle: "journalArticle", medicalscholarlyarticle: "journalArticle",
  newsarticle: "newspaperArticle", analysisnewsarticle: "newspaperArticle",
  backgroundnewsarticle: "newspaperArticle", opinionnewsarticle: "newspaperArticle",
  reportagenewsarticle: "newspaperArticle", reviewnewsarticle: "newspaperArticle",
  blogposting: "blogPost", liveblogposting: "blogPost", socialmediaposting: "blogPost",
  discussionforumposting: "forumPost",
  book: "book", chapter: "bookSection", thesis: "thesis", report: "report",
  movie: "film", tvepisode: "tvBroadcast", tvclip: "tvBroadcast", radioepisode: "radioBroadcast",
  radioclip: "radioBroadcast", podcastepisode: "podcast",
  musicrecording: "audioRecording", musicalbum: "audioRecording", audiobook: "audioRecording",
  audioobject: "audioRecording",
  softwareapplication: "computerProgram", mobileapplication: "computerProgram", videogame: "computerProgram",
  webapplication: "computerProgram", softwaresourcecode: "computerProgram",
  painting: "artwork", photograph: "artwork", visualartwork: "artwork", sculpture: "artwork",
  dataset: "dataset", datacatalog: "dataset", map: "map", legislation: "statute",
  message: "email", emailmessage: "email",
  // Guesses.
  article: "~magazineArticle", techarticle: "~report", apireference: "~report",
  clip: "~videoRecording", movieclip: "~videoRecording", videoobject: "~videoRecording",
  tvseries: "~tvBroadcast", episode: "~tvBroadcast", radioseries: "~radioBroadcast",
  presentationdigitaldocument: "~presentation",
};

const lc = (s) => String(s || "").trim().toLowerCase();

/** Every `<meta>` value under one of `names` (name or property, any case). */
function metaValues(doc, names) {
  const want = new Set(names.map(lc));
  const out = [];
  for (const el of doc.querySelectorAll("meta[name], meta[property]")) {
    // A tag may carry several names: "og:title twitter:title".
    const keys = (el.getAttribute("name") || el.getAttribute("property") || "").split(/\s+/).map(lc);
    if (!keys.some((k) => want.has(k))) continue;
    const v = (el.getAttribute("content") || "").trim();
    if (v) out.push(v);
  }
  return out;
}

const has = (doc, ...names) => metaValues(doc, names).length > 0;

/** A vocabulary's word as an item type: `{type, guess}` or null. */
function fromWord(word, table, { zoteroNames = true } = {}) {
  const raw = String(word || "").trim();
  if (!raw) return null;
  // A repository may write Zotero's own name for the type; schema.org's
  // words are its own (its WebPage is any page, not a web page reference).
  if (zoteroNames && ITEM_TYPES.has(raw)) return { type: raw, guess: false };
  const hit = table[lc(raw).replace(/\s+/g, "")];
  if (!hit) return null;
  return hit.startsWith("~") ? { type: hit.slice(1), guess: true } : { type: hit, guess: false };
}

/** Dublin Core's type: a repository's word, or a loose one we know. */
function dcType(word) {
  const hit = fromWord(word, REPOSITORY_TYPES);
  if (hit) return hit;
  const w = lc(word);
  if (/thesis|dissertation/.test(w)) return { type: "thesis", guess: false };
  if (/chapter/.test(w)) return { type: "bookSection", guess: false };
  if (/book/.test(w)) return { type: "book", guess: false };
  if (/article/.test(w)) return { type: "journalArticle", guess: true };
  return null;
}

function microdataTypes(doc) {
  const out = [];
  // Only the outermost items: a review's author inside an article is not the page.
  for (const el of doc.querySelectorAll("[itemscope][itemtype]")) {
    if (el.parentElement?.closest("[itemscope]")) continue;
    for (const t of (el.getAttribute("itemtype") || "").split(/\s+/)) {
      if (/schema\.org/i.test(t)) out.push(lc(t.replace(/^.*\//, "")));
    }
  }
  return out;
}

/** schema.org's word for the page: the first node that maps, a sure type
 *  before a guess. `Article` inside a periodical issue is a journal's. */
function schemaType(doc) {
  let guess = null;
  const nodes = schemaNodes(doc);
  const words = [...nodes.map((n) => ({ n, ts: schemaTypesOf(n) })), ...microdataTypes(doc).map((t) => ({ n: null, ts: [t] }))];
  for (const { n, ts } of words) {
    for (const t of ts) {
      if (t === "article" && n && /publication(issue|volume)|periodical/i.test(JSON.stringify(n.isPartOf || ""))) {
        return { type: "journalArticle", guess: false };
      }
      const hit = fromWord(t, SCHEMA_TYPES, { zoteroNames: false });
      if (hit && !hit.guess) return hit;
      if (hit && !guess) guess = hit;
    }
  }
  return guess;
}

/** The Highwire tags' type: `{sure, guess}`, Zotero's `hwType`/`hwTypeGuess`. */
function highwireType(doc, url) {
  let sure = "";
  if (has(doc, "citation_journal_title")) sure = "journalArticle";
  if (has(doc, "citation_technical_report_institution")) sure = "report";
  if (has(doc, "citation_conference_title", "citation_conference")) sure = "conferencePaper";
  if (has(doc, "citation_book_title", "citation_inbook_title")) sure = "bookSection";
  if (has(doc, "citation_dissertation_institution")) sure = "thesis";
  let guess = "";
  if (has(doc, "citation_title", "citation_series_title")) guess = "journalArticle";
  if (has(doc, "citation_isbn")) guess = "book";
  // A preprint server's own article is a preprint, not a journal's: Zotero's
  // site translators say so for arXiv and the rest, and so does this.
  if (!sure && guess === "journalArticle"
      && (has(doc, "citation_preprint_server", "citation_arxiv_id") || /arxiv\.org|biorxiv\.org|medrxiv\.org|ssrn\.com|osf\.io\/preprints|preprints\.org|zenodo\.org\/records?\/.*preprint/i.test(url))) {
    guess = "preprint";
  }
  return { sure, guess };
}

/** A blog by its own word: its generator, or WordPress's marks in the page. */
function blogType(doc) {
  if (metaValues(doc, ["generator"]).some((g) => /blogger|wordpress|wooframework|ghost|substack|medium/i.test(g))) return "blogPost";
  if (doc.getElementById("wp-block-library-css") || doc.getElementById("wp-block-library-inline-css")
      || doc.querySelector(".yoast-schema-graph")) return "blogPost";
  return "";
}

/**
 * `{itemType, guessed, by}` for the page: `by` names what decided it
 * (`highwire`, `prism`, `eprints`, `og`, `dc`, `schema`, `default`), and
 * `itemType` is "" when the page says nothing about itself at all.
 */
export function pageType(doc, url = "") {
  const hw = highwireType(doc, url);
  if (hw.sure) return { itemType: hw.sure, guessed: false, by: "highwire" };

  const prism = fromWord(metaValues(doc, ["prism.aggregationType", "prism:aggregationType"])[0], PRISM_AGGREGATION)
    || fromWord(metaValues(doc, ["prism.genre", "prism:genre"])[0], PRISM_GENRE);
  const eprints = fromWord(metaValues(doc, ["eprints.type"])[0], REPOSITORY_TYPES);
  const og = fromWord(metaValues(doc, ["og:type"])[0], OG_TYPES);
  const dc = metaValues(doc, ["dc.type", "dcterms.type", "dc.type.content"]).map(dcType).find(Boolean) || null;
  const schema = schemaType(doc);
  const said = [["prism", prism], ["eprints", eprints], ["og", og], ["dc", dc], ["schema", schema]];

  for (const [by, t] of said) if (t && !t.guess) return { itemType: t.type, guessed: false, by };

  const anyVocabulary = said.some(([, t]) => t) || schemaNodes(doc).length > 0
    || has(doc, "og:title", "dc.title", "dcterms.title", "prism.publicationName", "eprints.title");
  const fallback = hw.guess || blogType(doc) || (anyVocabulary ? "webpage" : "");
  if (fallback) return { itemType: fallback, guessed: true, by: hw.guess ? "highwire" : "default" };

  for (const [by, t] of said) if (t) return { itemType: t.type, guessed: true, by };
  return { itemType: "", guessed: true, by: "" };
}
