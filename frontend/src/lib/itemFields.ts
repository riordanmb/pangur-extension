/** Display helpers for compact items. Pure, and deliberately free of React and
 *  of the api module, so they can be unit-tested on their own. `IconName` is
 *  a type-only import: the type-to-glyph map has to name marks in the sprite,
 *  and a plain string would let a typo ship. */

import type { IconName } from "@/components/Icon";

export interface CreatorFields {
  creators?: string;
  authors?: string[];
  year?: string;
  date?: string;
}

/** The mirror sends a joined string; the live Zotero path sends an array. */
export function creatorsOf(it: CreatorFields): string {
  if (it.creators) return it.creators;
  if (it.authors?.length) return it.authors.join("; ");
  return "";
}

/** Zotero dates are free-form ("c. 1560", "1988-03", "n.d."), so pull the first
 *  plausible year out rather than trying to parse them. */
export function yearOf(it: CreatorFields): string {
  if (it.year) return it.year;
  const m = (it.date || "").match(/\b(1[0-9]{3}|2[0-9]{3})\b/);
  return m ? m[1] : it.date || "";
}

/** The item types the web client offers for creating and filtering. */
export const ITEM_TYPES = [
  "journalArticle", "book", "bookSection", "thesis", "conferencePaper",
  "report", "manuscript", "letter", "webpage", "document",
];

/** Turn a Zotero `itemType` id into a sentence-case label. Fallback for types
 *  without a curated string — "journalArticle" → "Journal article". */
export function humaniseItemType(itemType: string): string {
  const words = itemType.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(" ");
  return words
    .map((w, i) => (w === w.toUpperCase() ? w
      : i === 0 ? w.charAt(0).toUpperCase() + w.slice(1)
      : w.toLowerCase()))
    .join(" ");
}

/** Curated labels. Keys are Tolgee paths so the create dialog, the type
 *  column, the filter and the icon tooltip all say the same word. */
const ITEM_TYPE_LABELS: Record<string, readonly [string, string]> = {
  journalArticle: ["common.item-type.journal-article", "Journal article"],
  book: ["common.item-type.book", "Book"],
  bookSection: ["common.item-type.book-section", "Book section"],
  thesis: ["common.item-type.thesis", "Thesis"],
  conferencePaper: ["common.item-type.conference-paper", "Conference paper"],
  report: ["common.item-type.report", "Report"],
  manuscript: ["common.item-type.manuscript", "Manuscript"],
  webpage: ["common.item-type.webpage", "Web page"],
  document: ["common.item-type.document", "Document"],
  letter: ["common.item-type.letter", "Letter"],
  newspaperArticle: ["common.item-type.newspaper-article", "Newspaper article"],
  magazineArticle: ["common.item-type.magazine-article", "Magazine article"],
  preprint: ["common.item-type.preprint", "Preprint"],
  artwork: ["common.item-type.artwork", "Artwork"],
  map: ["common.item-type.map", "Map"],
  patent: ["common.item-type.patent", "Patent"],
  blogPost: ["common.item-type.blog-post", "Blog post"],
  encyclopediaArticle: ["common.item-type.encyclopedia-article", "Encyclopaedia article"],
  dictionaryEntry: ["common.item-type.dictionary-entry", "Dictionary entry"],
  email: ["common.item-type.email", "Email"],
  interview: ["common.item-type.interview", "Interview"],
  film: ["common.item-type.film", "Film"],
  audioRecording: ["common.item-type.audio-recording", "Audio recording"],
  podcast: ["common.item-type.podcast", "Podcast"],
  presentation: ["common.item-type.presentation", "Presentation"],
  computerProgram: ["common.item-type.computer-program", "Computer program"],
  dataset: ["common.item-type.dataset", "Dataset"],
  bill: ["common.item-type.bill", "Bill"],
  case: ["common.item-type.case", "Case"],
  hearing: ["common.item-type.hearing", "Hearing"],
  statute: ["common.item-type.statute", "Statute"],
  forumPost: ["common.item-type.forum-post", "Forum post"],
  instantMessage: ["common.item-type.instant-message", "Instant message"],
  radioBroadcast: ["common.item-type.radio-broadcast", "Radio broadcast"],
  tvBroadcast: ["common.item-type.tv-broadcast", "TV broadcast"],
  videoRecording: ["common.item-type.video-recording", "Video recording"],
  standard: ["common.item-type.standard", "Standard"],
  note: ["common.item-type.note", "Note"],
  attachment: ["common.item-type.attachment", "Attachment"],
};

type ItemTypeTranslator = (key: string, fallback: string) => string;

/** The name a type is called in the UI. Uses the curated label when we have
 *  one, otherwise splits the Zotero id. */
export function labelForItemType(
  itemType: string | undefined | null,
  t?: ItemTypeTranslator,
): string {
  if (!itemType) return "";
  const pair = ITEM_TYPE_LABELS[itemType];
  if (pair) return t ? t(pair[0], pair[1]) : pair[1];
  return humaniseItemType(itemType);
}

/**
 * Glyph for a Zotero item type. Unknown types fall back to `document` (a
 * folded leaf) rather than inventing a mark that would mean nothing.
 *
 * Several Zotero types share a silhouette at 15px — audio with podcast,
 * statute with case — the way Zotero itself reuses a treeitem glyph when
 * two kinds would not read apart.
 */
const ITEM_TYPE_ICONS: Record<string, IconName> = {
  journalArticle: "type-article",
  magazineArticle: "type-magazine",
  newspaperArticle: "type-newspaper",
  preprint: "type-preprint",
  book: "type-book",
  bookSection: "type-book-section",
  encyclopediaArticle: "type-encyclopedia",
  dictionaryEntry: "type-encyclopedia",
  thesis: "type-thesis",
  manuscript: "type-manuscript",
  letter: "type-letter",
  email: "type-email",
  conferencePaper: "type-conference",
  report: "type-report",
  webpage: "type-webpage",
  blogPost: "type-blog",
  forumPost: "type-forum",
  instantMessage: "type-forum",
  document: "document",
  standard: "document",
  presentation: "type-presentation",
  patent: "type-patent",
  bill: "type-legal",
  case: "type-legal",
  hearing: "type-legal",
  statute: "type-legal",
  artwork: "type-artwork",
  map: "map",
  audioRecording: "type-audio",
  podcast: "type-audio",
  radioBroadcast: "type-audio",
  film: "type-video",
  videoRecording: "type-video",
  tvBroadcast: "type-video",
  interview: "type-interview",
  computerProgram: "type-software",
  dataset: "table",
  note: "type-note",
  attachment: "attach",
};

/** Every type the mapping knows, for the contract tests. */
export const KNOWN_ITEM_TYPES = Object.keys(ITEM_TYPE_ICONS);

export function iconForItemType(itemType?: string | null): IconName {
  if (!itemType) return "document";
  return ITEM_TYPE_ICONS[itemType] ?? "document";
}

/**
 * Turn `req()`'s "404: {json}" throw into a sentence worth showing a user.
 *
 * The status code decides the sentence: it says what happened and what to do
 * next. The API's own `detail`, which is written for developers, is kept only
 * as a short parenthesis so the reader still has the specific reason. These
 * raw strings used to be rendered straight into the page, and a pane could
 * consist of the two words "Not found."
 */
export function friendly(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  // Safari/WebKit: "Load failed"; Chromium: "Failed to fetch"; Firefox: "NetworkError…"
  if (/^(failed to fetch|load failed|networkerror when attempting to fetch resource\.?|network ?error)$/i
    .test(msg.trim())) {
    return "Could not reach Pangur. Check your connection and try again.";
  }
  const m = msg.match(/^(\d{3}):\s*(.*)$/s);
  if (!m) return msg;
  const status = Number(m[1]);
  let detail = m[2].trim();
  try {
    const body = JSON.parse(detail) as { detail?: unknown; error?: unknown };
    const inner = body.detail ?? body.error;
    // A conflict's detail is an object whose `message` is the sentence.
    const message = inner && typeof inner === "object" ? (inner as { message?: unknown }).message : undefined;
    detail = typeof inner === "string" ? inner : typeof message === "string" ? message
      : inner ? JSON.stringify(inner) : "";
  } catch {
    // not JSON — the body is the detail
  }
  const base = statusSentence(status);
  // Long or markup-shaped bodies are stack traces and HTML error pages, not reasons.
  let usable = detail && detail.length <= 160 && !/[<{]/.test(detail) ? detail.replace(/[.\s]+$/, "") : "";
  // The HTTP reason phrase restates the status; it adds nothing to the sentence.
  if (/^(not found|forbidden|unauthori[sz]ed|bad request|unprocessable entity|conflict|internal server error|bad gateway|service unavailable|gateway time-?out|too many requests)$/i.test(usable)) usable = "";
  if (!base) return usable || `Request failed (${status}).`;
  return usable ? `${base.replace(/\.$/, "")} (${usable}).` : base;
}

function statusSentence(status: number): string {
  switch (status) {
    case 400: return "Pangur could not make sense of that request.";
    case 401: return "Your session has ended. Sign in again.";
    case 403: return "You do not have access to that.";
    case 404: return "Pangur could not find that. It may have been removed.";
    case 408: return "That took too long. Try again.";
    case 409: return "That clashes with something already there.";
    case 413: return "That file is too large to upload.";
    case 422: return "Pangur could not accept that.";
    case 429: return "Too many requests at once. Wait a moment and try again.";
    case 502: case 503: case 504: return "Pangur is not responding. Try again in a moment.";
    default:
      return status >= 500 ? "Something went wrong on Pangur's side. Try again in a moment." : "";
  }
}
