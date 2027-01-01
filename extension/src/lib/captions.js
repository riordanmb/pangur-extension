// Copyright Pangur, whose own work this file is throughout.
// SPDX-License-Identifier: AGPL-3.0-or-later
// Pangur also builds its iOS share script from it, outside the AGPL: add
// nothing here adapted from Zotero (LICENSING.md, "The iOS share script").
/**
 * The captions a video page publishes, read in the reader's own browser (or
 * Safari, for the share sheet): YouTube refuses server addresses ("sign in
 * to confirm you're not a bot"), but serves its captions to the page that
 * plays the video. They become the video's timed transcript in Pangur, so
 * Ask cites "12:03" and a click opens the video there. No Pangur
 * transcription runs; a video with no captions stays a reference.
 *
 * Sources, in order:
 *  1. YouTube's caption tracks (ytInitialPlayerResponse → captionTracks →
 *     timedtext as json3), a person's captions before the automatic ones;
 *  2. YouTube's transcript panel (youtubei get_transcript), which serves
 *     the same text when timedtext answers empty;
 *  3. an HTML5 <track kind="captions|subtitles"> (WebVTT) on any player.
 *
 * Segments are `{start_ms, end_ms, text}`, as `media/transcripts.py` keeps.
 */

const MAX_SEGMENTS = 20000;

/** The YouTube video an address plays, or "". */
export function youtubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^(www|m|music)\./, "");
    if (host === "youtu.be") return u.pathname.slice(1, 12);
    if (host !== "youtube.com" && host !== "youtube-nocookie.com") return "";
    if (u.searchParams.get("v")) return u.searchParams.get("v").slice(0, 11);
    const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/);
    return m ? m[1] : "";
  } catch {
    return "";
  }
}

/** A JSON object assigned in one of the page's inline scripts
 *  (`var ytInitialPlayerResponse = {...};`), or null. */
export function inlineJson(doc, name) {
  for (const el of doc.querySelectorAll("script:not([src])")) {
    const text = el.textContent || "";
    const at = text.indexOf(name);
    if (at < 0) continue;
    const start = text.indexOf("{", at);
    if (start < 0) continue;
    const json = balanced(text, start);
    if (!json) continue;
    try { return JSON.parse(json); } catch { /* the next script */ }
  }
  return null;
}

/** Every `ytcfg.set({...})` on the page, merged: the player's settings
 *  (INNERTUBE_API_KEY, INNERTUBE_CONTEXT) arrive over several calls. */
export function ytcfgIn(doc) {
  const out = {};
  for (const el of doc.querySelectorAll("script:not([src])")) {
    const text = el.textContent || "";
    let at = text.indexOf("ytcfg.set(");
    while (at >= 0) {
      const start = text.indexOf("{", at);
      const json = start >= 0 && start - at < 12 ? balanced(text, start) : "";
      if (json) {
        try { Object.assign(out, JSON.parse(json)); } catch { /* not JSON */ }
      }
      at = text.indexOf("ytcfg.set(", at + 10);
    }
  }
  return out;
}

/** The `{...}` that starts at `start`, braces balanced outside strings. */
function balanced(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return "";
}

/** The first value under `key` anywhere in `node`. */
function find(node, key, seen = 0) {
  if (!node || typeof node !== "object" || seen > 40) return undefined;
  if (key in node) return node[key];
  for (const v of Object.values(node)) {
    const hit = find(v, key, seen + 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** The track to read: a person's captions in the page's language, then a
 *  person's in English, then any person's, then the automatic ones. */
export function chooseTrack(tracks, lang = "") {
  const want = (lang || "").slice(0, 2).toLowerCase();
  const human = tracks.filter((t) => t.kind !== "asr");
  const by = (list, code) => list.find((t) => (t.languageCode || "").slice(0, 2).toLowerCase() === code);
  return (want && by(human, want)) || by(human, "en") || human[0]
    || (want && by(tracks, want)) || by(tracks, "en") || tracks[0] || null;
}

/** Caption events into readable segments: automatic captions arrive a few
 *  words at a time, so runs are joined into sentences of up to ~15 s. */
export function mergeRuns(runs, { maxMs = 15000 } = {}) {
  const out = [];
  let cur = null;
  for (const r of runs) {
    const text = r.text.replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (cur && r.start_ms - cur.start_ms < maxMs && !/[.?!…]["”’)]?$/.test(cur.text)) {
      cur.text = `${cur.text} ${text}`;
      cur.end_ms = Math.max(cur.end_ms, r.end_ms);
    } else {
      cur = { start_ms: r.start_ms, end_ms: r.end_ms, text };
      out.push(cur);
    }
    if (out.length >= MAX_SEGMENTS) break;
  }
  return out;
}

/** timedtext `fmt=json3`: `{events: [{tStartMs, dDurationMs, segs: [{utf8}]}]}`. */
export function segmentsFromJson3(data) {
  const runs = (data?.events || [])
    .filter((e) => Array.isArray(e.segs))
    .map((e) => ({
      start_ms: Number(e.tStartMs) || 0,
      end_ms: (Number(e.tStartMs) || 0) + (Number(e.dDurationMs) || 0),
      text: e.segs.map((s) => s.utf8 || "").join(""),
    }));
  return mergeRuns(runs);
}

/** The transcript panel's answer: transcriptSegmentRenderer rows. */
export function segmentsFromPanel(data) {
  const rows = [];
  const walk = (node, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 40) return;
    if (node.transcriptSegmentRenderer) {
      const s = node.transcriptSegmentRenderer;
      rows.push({
        start_ms: Number(s.startMs) || 0,
        end_ms: Number(s.endMs) || Number(s.startMs) || 0,
        text: (s.snippet?.runs || []).map((r) => r.text || "").join("") || s.snippet?.simpleText || "",
      });
      return;
    }
    for (const v of Object.values(node)) walk(v, depth + 1);
  };
  walk(data);
  return mergeRuns(rows);
}

/** WebVTT cues into segments (cue settings and voice tags dropped). */
export function segmentsFromVtt(text) {
  const time = (t) => {
    const m = t.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})/);
    return m ? ((Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4]) : null;
  };
  const runs = [];
  for (const block of String(text || "").replace(/\r/g, "").split(/\n\n+/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const [a, b] = lines[at].split("-->");
    const start = time(a);
    const end = time(b || "");
    if (start === null) continue;
    const body = lines.slice(at + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    runs.push({ start_ms: start, end_ms: end ?? start, text: body });
  }
  return mergeRuns(runs);
}

async function youtubeCaptions(doc, url, fetchImpl) {
  const id = youtubeId(url);
  if (!id) return null;
  // A page reached inside YouTube keeps the first video's player response
  // in its scripts: when it is another video's, the watch page is read again.
  let player = inlineJson(doc, "ytInitialPlayerResponse");
  let initial = inlineJson(doc, "ytInitialData");
  let cfg = ytcfgIn(doc);
  if (player?.videoDetails?.videoId !== id) {
    const html = await fetchImpl(`https://${new URL(url).host}/watch?v=${id}`, { credentials: "include" })
      .then((r) => (r.ok ? r.text() : "")).catch(() => "");
    const Parser = doc.defaultView?.DOMParser || globalThis.DOMParser;
    const fresh = new Parser().parseFromString(html, "text/html");
    player = inlineJson(fresh, "ytInitialPlayerResponse");
    initial = inlineJson(fresh, "ytInitialData");
    const freshCfg = ytcfgIn(fresh);
    if (freshCfg.INNERTUBE_CONTEXT) cfg = freshCfg;
    if (player?.videoDetails?.videoId !== id) return null;
  }
  const tracks = find(player, "captionTracks") || [];
  const track = chooseTrack(tracks, doc.documentElement?.lang);
  if (track?.baseUrl) {
    const data = await fetchImpl(`${track.baseUrl}&fmt=json3`, { credentials: "include" })
      .then((r) => (r.ok ? r.text() : "")).then((t) => (t ? JSON.parse(t) : null)).catch(() => null);
    const segments = segmentsFromJson3(data);
    if (segments.length) {
      return { source: "youtube", language: track.languageCode || "", automatic: track.kind === "asr", segments };
    }
  }
  // timedtext can answer empty without a proof-of-origin token; the
  // transcript panel serves the same text to the page.
  const params = find(initial, "getTranscriptEndpoint")?.params;
  const key = cfg?.INNERTUBE_API_KEY;
  const context = cfg?.INNERTUBE_CONTEXT;
  if (!params || !context) return null;
  const host = new URL(url).host;
  const panel = await fetchImpl(`https://${host}/youtubei/v1/get_transcript${key ? `?key=${key}` : ""}`, {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ context, params }),
  }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const segments = segmentsFromPanel(panel);
  return segments.length
    ? { source: "youtube", language: track?.languageCode || "", automatic: track?.kind === "asr", segments }
    : null;
}

async function trackCaptions(doc, base, fetchImpl) {
  const el = [...doc.querySelectorAll('video track[src]')]
    .find((t) => /^(captions|subtitles)$/i.test(t.getAttribute("kind") || "subtitles"));
  if (!el) return null;
  let src = "";
  try { src = new URL(el.getAttribute("src"), base).href; } catch { return null; }
  const text = await fetchImpl(src, { credentials: "include" }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
  const segments = segmentsFromVtt(text);
  return segments.length ? { source: "track", language: el.getAttribute("srclang") || "", automatic: false, segments } : null;
}

/** The captions the page publishes for its video, or null. Never throws. */
export async function captionsFor(doc, url, fetchImpl = fetch) {
  try {
    return (await youtubeCaptions(doc, url, fetchImpl)) || (await trackCaptions(doc, url, fetchImpl));
  } catch {
    return null;
  }
}
