import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { FILE_EXTENSIONS, fileLinksIn, kindOf, pageHtml } from "../src/lib/files.js";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = "https://repo.example.ac.uk/id/eprint/42/";
const page = (head, body = "", url = BASE) =>
  new JSDOM(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, { url }).window.document;

describe("the files a page links", () => {
  it("reads a repository record's files, typed links and embeds", () => {
    const doc = page(
      `<meta name="citation_pdf_url" content="${BASE}1/article.pdf">
       <link rel="alternate" type="audio/mpeg" href="1/interview.mp3">
       <link rel="stylesheet" type="text/css" href="/site.css">
       <link rel="alternate" type="text/html" href="/other">
       <meta property="og:video" content="https://cdn.example.com/talk.mp4">`,
      `<video src="blob:https://repo.example.ac.uk/x"></video>
       <audio><source src="/media/clip.ogg" type="audio/ogg"></audio>
       <a href="1/supplement-figures.pdf">Figures</a>
       <a href="1/thesis.docx">Thesis (Word)</a>
       <a href="https://repo.example.ac.uk/bitstream/123/download/">Download</a>
       <a href="/about.html">About</a>
       <a href="1/cover.png">Cover</a>
       <a href="https://cdn.example.com/live.m3u8">Live</a>`,
    );
    const found = Object.fromEntries(fileLinksIn(doc, BASE).map((x) => [x.url, [x.kind, x.source]]));
    expect(found[`${BASE}1/article.pdf`]).toEqual(["pdf", "citation"]);
    expect(found[`${BASE}1/interview.mp3`]).toEqual(["audio", "alternate"]);
    expect(found["https://cdn.example.com/talk.mp4"]).toEqual(["video", "embed"]);
    expect(found["https://repo.example.ac.uk/media/clip.ogg"]).toEqual(["audio", "embed"]);
    expect(found[`${BASE}1/thesis.docx`]).toEqual(["document", "anchor"]);
    expect(found["https://repo.example.ac.uk/bitstream/123/download/"]).toEqual(["pdf", "anchor"]);
    const urls = Object.keys(found);
    expect(urls.some((u) => /blob:|\.html$|\.png$|\.css$|m3u8|\/other$/.test(u))).toBe(false);
    const anchors = fileLinksIn(doc, BASE).filter((x) => x.source === "anchor").map((x) => x.url);
    expect(anchors.indexOf(`${BASE}1/thesis.docx`)).toBeLessThan(anchors.indexOf(`${BASE}1/supplement-figures.pdf`));
  });

  it("finds nothing on a plain article", () => {
    const doc = page("<title>Archives at risk</title>", "<article><p>Words.</p><a href='/next'>Next</a></article>");
    expect(fileLinksIn(doc, BASE)).toEqual([]);
  });

  it("knows the kinds the server reads as a copy", () => {
    const fixture = JSON.parse(readFileSync(join(here, "..", "..", "shared", "media-kinds.json"), "utf8"));
    const copyKinds = new Set(["pdf", "document", "epub", "audio", "video", "table"]);
    for (const c of fixture.cases) {
      const ext = (c.filename.match(/\.[^.]+$/) || [""])[0].toLowerCase();
      if (!ext || c.content_type) continue;
      if (copyKinds.has(c.kind) && ext !== ".xls") expect(FILE_EXTENSIONS[ext], c.filename).toBe(c.kind);
      if (!copyKinds.has(c.kind)) expect(FILE_EXTENSIONS[ext], c.filename).toBeUndefined();
    }
    expect(kindOf("https://x.example/a/download.php?id=3", "", "pdf")).toBe("pdf");
    expect(kindOf("https://x.example/a/page.html", "", "pdf")).toBe("");
  });
});

describe("the page kept as its own copy", () => {
  it("drops scripts and styles but keeps the text", () => {
    const doc = page("<title>Archives at risk</title><style>p{}</style><script>track()</script>",
      "<article><p>The search room will close.</p></article><iframe src='/ad'></iframe>");
    const html = pageHtml(doc);
    expect(html).toContain("The search room will close.");
    expect(html).not.toMatch(/track\(\)|<style|<iframe/);
    expect(doc.querySelector("script")).not.toBeNull(); // the live page is untouched
  });

  it("is left out when it is too large to carry", () => {
    const doc = page("<title>Big</title>", `<p>${"x".repeat(2000)}</p>`);
    expect(pageHtml(doc, 1000)).toBe("");
  });
});
