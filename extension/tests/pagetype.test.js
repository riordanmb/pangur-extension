import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { extractMetadata as read } from "../src/lib/metadata.js";
import * as types from "../src/lib/pagetype.js";

const { pageType } = types;
// As the extension reads a page (detect.js, extract.js).
const extractMetadata = (d, url, options = {}) => read(d, url, { ...options, types });

const doc = (head, body = "", url = "https://example.org/page") =>
  [new JSDOM(`<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`, { url }).window.document, url];
const typeOf = (head, body, url) => pageType(...doc(head, body, url)).itemType;
const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

describe("the type a page declares, in Zotero's order", () => {
  it("takes a Highwire container over anything a vocabulary says", () => {
    expect(typeOf(`<meta name="citation_title" content="T"><meta name="citation_journal_title" content="J">
      <meta property="og:type" content="website">`)).toBe("journalArticle");
    expect(typeOf(`<meta name="citation_title" content="T"><meta name="citation_conference_title" content="C">`)).toBe("conferencePaper");
  });

  it("reads a bare citation_title as an article and a citation_isbn as a book, after the vocabularies", () => {
    expect(typeOf(`<meta name="citation_title" content="T">`)).toBe("journalArticle");
    expect(typeOf(`<meta name="citation_title" content="T"><meta name="citation_isbn" content="9780140328721">`)).toBe("book");
    // A Dublin Core thesis outranks the bare Highwire guess.
    expect(typeOf(`<meta name="citation_title" content="T"><meta name="DC.type" content="Doctoral Thesis">`)).toBe("thesis");
  });

  it("reads repositories' type words in Dublin Core and ePrints", () => {
    expect(typeOf(`<meta name="DC.title" content="T"><meta name="DC.type" content="Conference Item">`)).toBe("conferencePaper");
    expect(typeOf(`<meta name="eprints.type" content="book_section">`)).toBe("bookSection");
    expect(typeOf(`<meta name="DC.type" content="journalArticle">`)).toBe("journalArticle");
  });

  it("reads Open Graph's sure types and only guesses from its article", () => {
    expect(typeOf(`<meta property="og:type" content="video.other">`)).toBe("videoRecording");
    expect(typeOf(`<meta property="og:type" content="book">`)).toBe("book");
    // og:type=article says only that the page is some article: a web page.
    expect(typeOf(`<meta property="og:type" content="article"><meta property="og:title" content="T">`)).toBe("webpage");
  });

  it("reads schema.org, a sure type before a guess, and not a page's WebPage", () => {
    expect(typeOf(ld({ "@graph": [{ "@type": "WebPage", name: "x" }, { "@type": "NewsArticle", headline: "h" }] }))).toBe("newspaperArticle");
    expect(typeOf(ld({ "@type": "BlogPosting", headline: "h" }))).toBe("blogPost");
    expect(typeOf(ld({ "@type": ["CreativeWork", "Book"], name: "b" }))).toBe("book");
    expect(typeOf(ld({ "@type": "Article", name: "a" }))).toBe("webpage");
    expect(typeOf(ld({ "@type": "Article", name: "a", isPartOf: { "@type": "PublicationIssue" } }))).toBe("journalArticle");
    expect(typeOf("", `<div itemscope itemtype="https://schema.org/Movie"><span itemprop="name">M</span></div>`)).toBe("film");
  });

  it("knows a blog by its generator or WordPress's marks", () => {
    expect(typeOf(`<meta name="generator" content="WordPress 6.5">`)).toBe("blogPost");
    expect(typeOf(`<link rel="stylesheet" id="wp-block-library-css" href="/x.css">`)).toBe("blogPost");
  });

  it("says nothing of a page that says nothing", () => {
    expect(typeOf("<title>Hello</title>")).toBe("");
  });
});

describe("the record the extension makes of it", () => {
  it("files a news article under its paper, a blog post under its blog", () => {
    const news = extractMetadata(...doc(`<meta property="og:site_name" content="The Scotsman">
      ${ld({ "@type": "NewsArticle", headline: "Leith docks to close", datePublished: "2024-02-01",
        author: { "@type": "Person", name: "Ann Grey" } })}`));
    expect(news.itemType).toBe("newspaperArticle");
    expect(news.fields).toMatchObject({ title: "Leith docks to close", publicationTitle: "The Scotsman", date: "2024-02-01" });
    expect(news.fields).not.toHaveProperty("websiteTitle");
    expect(news.creators).toEqual([{ creatorType: "author", firstName: "Ann", lastName: "Grey" }]);

    const blog = extractMetadata(...doc(`<title>On ports</title><meta name="generator" content="WordPress 6.5">
      <meta property="og:site_name" content="Harbour Notes">`));
    expect(blog.itemType).toBe("blogPost");
    expect(blog.fields).toMatchObject({ title: "On ports", blogTitle: "Harbour Notes" });
  });

  it("keeps fields within each type's own", () => {
    const video = extractMetadata(...doc(`<meta property="og:type" content="video.other"><meta property="og:title" content="A talk">
      <meta property="og:site_name" content="Vimeo">`));
    expect(video.itemType).toBe("videoRecording");
    expect(video.fields).not.toHaveProperty("websiteTitle");
    expect(video.isVideo).toBe(true);
  });

  it("knows a file the tab shows by its type", () => {
    const at = (url, contentType) => extractMetadata(new JSDOM("<html><body></body></html>", { url }).window.document, url, { contentType });
    const epub = at("https://example.org/files/leviathan.epub", "application/epub+zip");
    expect(epub).toMatchObject({ itemType: "book", isFile: true, isPdf: false, contentType: "application/epub+zip" });
    expect(epub.fields.title).toBe("leviathan");
    expect(at("https://example.org/a/map.jpg", "image/jpeg").itemType).toBe("artwork");
    expect(at("https://example.org/a/talk.mp3", "audio/mpeg").itemType).toBe("audioRecording");
  });

  it("lists the works of a page that carries several COinS", () => {
    const span = (t) => `<span class="Z3988" title="ctx_ver=Z39.88-2004&amp;rft.genre=book&amp;rft.btitle=${t}&amp;rft.isbn=9780140328721"></span>`;
    const m = extractMetadata(...doc("<title>Results</title>", span("One") + span("Two") + span("Three")));
    expect(m.listed.map((w) => w.title)).toEqual(["One", "Two", "Three"]);
    expect(m.listed[0]).toMatchObject({ itemType: "book", isbn: "9780140328721" });
  });

  it("lists the DOIs of a contents page, and nothing on an article with references", () => {
    const toc = `<ul><li><a href="https://doi.org/10.1000/a1">The first article in this issue</a></li>
      <li><a href="https://doi.org/10.1000/a2">The second article in this issue</a></li></ul>`;
    const m = extractMetadata(...doc("<title>Volume 3, Issue 2</title>", toc));
    expect(m.listed).toEqual([{ doi: "10.1000/a1", title: "The first article in this issue" },
      { doi: "10.1000/a2", title: "The second article in this issue" }]);

    const article = extractMetadata(...doc(`<meta name="citation_title" content="T"><meta name="citation_journal_title" content="J">`, toc));
    expect(article.listed).toEqual([]);
  });
});

describe("a page read through a library's proxy", async () => {
  const { properUrl } = await import("../src/lib/metadata.js");

  it("is the publisher's page, by the publisher's address", () => {
    expect(properUrl("https://www-jstor-org.ezproxy.ed.ac.uk/stable/10.2307/123?seq=1"))
      .toBe("https://www.jstor.org/stable/10.2307/123?seq=1");
    expect(properUrl("https://academic-oup-com.uoelibrary.idm.oclc.org/ehr/article/1/1"))
      .toBe("https://academic.oup.com/ehr/article/1/1");
    expect(properUrl("https://www-cambridge--core-org.libproxy.ucl.ac.uk/x"))
      .toBe("https://www.cambridge-core.org/x");
    expect(properUrl("https://onlinelibrary.wiley.com.ezproxy.lib.example.edu/doi/10.1111/x"))
      .toBe("https://onlinelibrary.wiley.com/doi/10.1111/x");
    expect(properUrl("https://ezproxy.ed.ac.uk/login?url=https://www.jstor.org/stable/123"))
      .toBe("https://www.jstor.org/stable/123");
  });

  it("leaves every other address as it is", () => {
    for (const u of ["https://www.jstor.org/stable/123", "https://my-blog.example.org/post",
      "https://ezproxy.ed.ac.uk/menu", "https://proxy-status.example.com/"]) expect(properUrl(u)).toBe(u);
  });

  it("files the reference under the publisher's address and keeps the tab's", () => {
    const tab = "https://www-jstor-org.ezproxy.ed.ac.uk/stable/123";
    const m = extractMetadata(...doc(`<meta name="citation_title" content="T"><meta name="citation_journal_title" content="J">
      <meta name="citation_pdf_url" content="/stable/pdf/123.pdf">`, "", tab));
    expect(m.url).toBe("https://www.jstor.org/stable/123");
    expect(m.fields.url).toBe("https://www.jstor.org/stable/123");
    expect(m.pageUrl).toBe(tab);
    // The PDF is fetched through the proxy, with the reader's access.
    expect(m.pdfUrl).toBe("https://www-jstor-org.ezproxy.ed.ac.uk/stable/pdf/123.pdf");
  });
});
