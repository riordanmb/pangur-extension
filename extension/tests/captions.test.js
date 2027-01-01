import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import {
  captionsFor, chooseTrack, mergeRuns, segmentsFromJson3, segmentsFromPanel, segmentsFromVtt, youtubeId,
} from "../src/lib/captions.js";

const WATCH = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

function watchPage(player, { initial = null, cfg = null, url = WATCH } = {}) {
  const scripts = [
    `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};var meta = 1;</script>`,
    initial && `<script>var ytInitialData = ${JSON.stringify(initial)};</script>`,
    cfg && `<script>ytcfg.set({"OTHER": 1});ytcfg.set(${JSON.stringify(cfg)});</script>`,
  ].filter(Boolean).join("");
  return new JSDOM(`<!doctype html><html lang="en"><head>${scripts}</head><body></body></html>`, { url }).window.document;
}

const json = (body) => ({ ok: true, json: async () => body, text: async () => JSON.stringify(body) });

describe("which videos", () => {
  it("knows a YouTube address in its forms", () => {
    expect(youtubeId(WATCH)).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://youtu.be/dQw4w9WgXcQ?t=4")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://www.youtube.com/@channel")).toBe("");
    expect(youtubeId("https://example.org/watch?v=dQw4w9WgXcQ")).toBe("");
  });

  it("takes a person's captions before the automatic ones", () => {
    const tracks = [{ languageCode: "en", kind: "asr", baseUrl: "a" }, { languageCode: "fr", baseUrl: "b" },
      { languageCode: "en", baseUrl: "c" }];
    expect(chooseTrack(tracks, "en").baseUrl).toBe("c");
    expect(chooseTrack([tracks[0]], "en").baseUrl).toBe("a");
  });
});

describe("caption formats", () => {
  it("joins automatic captions' few words at a time into sentences", () => {
    const out = segmentsFromJson3({ events: [
      { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "the strike" }] },
      { tStartMs: 1000, dDurationMs: 1000, segs: [{ utf8: " began on" }, { utf8: " Monday." }] },
      { tStartMs: 2500, dDurationMs: 500 }, // a window event, no text
      { tStartMs: 3000, dDurationMs: 2000, segs: [{ utf8: "By Wednesday" }] },
    ] });
    expect(out).toEqual([
      { start_ms: 0, end_ms: 2000, text: "the strike began on Monday." },
      { start_ms: 3000, end_ms: 5000, text: "By Wednesday" },
    ]);
  });

  it("breaks a long run at fifteen seconds", () => {
    const runs = Array.from({ length: 10 }, (_, i) => ({ start_ms: i * 4000, end_ms: i * 4000 + 4000, text: "and" }));
    expect(mergeRuns(runs).map((s) => s.start_ms)).toEqual([0, 16000, 32000]);
  });

  it("reads the transcript panel", () => {
    const out = segmentsFromPanel({ actions: [{ panel: { initialSegments: [
      { transcriptSegmentRenderer: { startMs: "723000", endMs: "731000", snippet: { runs: [{ text: "The strike began." }] } } },
    ] } }] });
    expect(out).toEqual([{ start_ms: 723000, end_ms: 731000, text: "The strike began." }]);
  });

  it("reads WebVTT", () => {
    const out = segmentsFromVtt("WEBVTT\n\n1\n00:12:03.000 --> 00:12:10.500 align:start\n<v Ann>The strike began.\n\n00:12:11.000 --> 00:12:20.000\nOn the Monday.\n");
    expect(out).toEqual([
      { start_ms: 723000, end_ms: 730500, text: "The strike began." },
      { start_ms: 731000, end_ms: 740000, text: "On the Monday." },
    ]);
  });
});

describe("reading a watch page", () => {
  const player = { videoDetails: { videoId: "dQw4w9WgXcQ" }, captions: { playerCaptionsTracklistRenderer: {
    captionTracks: [{ languageCode: "en", kind: "asr", baseUrl: "https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en" }] } } };

  it("fetches the track with the page's own session", async () => {
    const fetchImpl = vi.fn(async () => json({ events: [{ tStartMs: 0, dDurationMs: 900, segs: [{ utf8: "Hello." }] }] }));
    const out = await captionsFor(watchPage(player), WATCH, fetchImpl);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en&fmt=json3");
    expect(fetchImpl.mock.calls[0][1].credentials).toBe("include");
    expect(out).toEqual({ source: "youtube", language: "en", automatic: true,
      segments: [{ start_ms: 0, end_ms: 900, text: "Hello." }] });
  });

  it("asks the transcript panel when the track answers empty", async () => {
    const initial = { engagementPanels: [{ getTranscriptEndpoint: { params: "PARAMS" } }] };
    const cfg = { INNERTUBE_API_KEY: "KEY", INNERTUBE_CONTEXT: { client: { clientName: "WEB" } } };
    const fetchImpl = vi.fn(async (url) => (url.includes("timedtext")
      ? { ok: true, text: async () => "" }
      : json({ actions: [{ transcriptSegmentRenderer: { startMs: "0", endMs: "800", snippet: { runs: [{ text: "Hi." }] } } }] })));
    const out = await captionsFor(watchPage(player, { initial, cfg }), WATCH, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[1];
    expect(url).toBe("https://www.youtube.com/youtubei/v1/get_transcript?key=KEY");
    expect(JSON.parse(init.body)).toEqual({ context: cfg.INNERTUBE_CONTEXT, params: "PARAMS" });
    expect(out.segments).toEqual([{ start_ms: 0, end_ms: 800, text: "Hi." }]);
  });

  it("reads the watch page again when the page's scripts are another video's", async () => {
    const stale = { ...player, videoDetails: { videoId: "aaaaaaaaaaa" } };
    const fresh = `<html><head><script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script></head></html>`;
    const fetchImpl = vi.fn(async (url) => (url.includes("/watch?")
      ? { ok: true, text: async () => fresh }
      : json({ events: [{ tStartMs: 0, dDurationMs: 900, segs: [{ utf8: "Right video." }] }] })));
    const out = await captionsFor(watchPage(stale), WATCH, fetchImpl);
    expect(fetchImpl.mock.calls[0][0]).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    expect(out.segments[0].text).toBe("Right video.");
  });

  it("has nothing for a video with no captions", async () => {
    const out = await captionsFor(watchPage({ videoDetails: { videoId: "dQw4w9WgXcQ" } }), WATCH, vi.fn());
    expect(out).toBeNull();
  });
});
