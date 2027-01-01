import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { cleanDoi, cleanIsbn, creator, extractMetadata } from "../src/lib/metadata.js";

const page = (html, url = "https://example.org/page") => {
  const dom = new JSDOM(`<!doctype html><html lang="en"><head>${html}</head><body></body></html>`, { url });
  return [dom.window.document, url];
};
const pageWithBody = (head, body, url = "https://example.org/page") => {
  const dom = new JSDOM(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, { url });
  return [dom.window.document, url];
};

describe("a journal article page (Highwire tags)", () => {
  const [doc, url] = page(`
    <meta name="citation_title" content="The Letter-Book of a Leith Merchant">
    <meta name="citation_author" content="Smith, Jane">
    <meta name="citation_author" content="John Doe">
    <meta name="citation_journal_title" content="Scottish Historical Review">
    <meta name="citation_volume" content="98">
    <meta name="citation_issue" content="2">
    <meta name="citation_firstpage" content="201">
    <meta name="citation_lastpage" content="230">
    <meta name="citation_publication_date" content="2019/10/01">
    <meta name="citation_doi" content="doi:10.3366/shr.2019.0412">
    <meta name="citation_pdf_url" content="/doi/pdf/10.3366/shr.2019.0412">
    <meta name="citation_abstract" content="An abstract.">`, "https://www.euppublishing.com/doi/10.3366/shr.2019.0412");
  const m = extractMetadata(doc, url);

  it("is a journal article with its authors in order", () => {
    expect(m.itemType).toBe("journalArticle");
    expect(m.source).toBe("citation");
    expect(m.creators).toEqual([
      { creatorType: "author", lastName: "Smith", firstName: "Jane" },
      { creatorType: "author", firstName: "John", lastName: "Doe" },
    ]);
  });

  it("carries the fields a reference needs, and no others", () => {
    expect(m.fields).toMatchObject({
      title: "The Letter-Book of a Leith Merchant", publicationTitle: "Scottish Historical Review",
      volume: "98", issue: "2", pages: "201-230", date: "2019-10-01",
      DOI: "10.3366/shr.2019.0412", abstractNote: "An abstract.", url,
    });
    expect(m.fields).not.toHaveProperty("bookTitle");
    expect(m.identifiers.doi).toBe("10.3366/shr.2019.0412");
  });

  it("finds the PDF the publisher names, as a full address", () => {
    expect(m.pdfUrl).toBe("https://www.euppublishing.com/doi/pdf/10.3366/shr.2019.0412");
  });
});

it("reads a book chapter, a thesis and a preprint from their Highwire tags", () => {
  const chapter = extractMetadata(...page(`
    <meta name="citation_title" content="Merchants abroad">
    <meta name="citation_inbook_title" content="Trade and Empire">
    <meta name="citation_editor" content="Roe, Richard">
    <meta name="citation_isbn" content="978-0-19-953556-9">`));
  expect(chapter.itemType).toBe("bookSection");
  expect(chapter.fields.bookTitle).toBe("Trade and Empire");
  expect(chapter.fields.ISBN).toBe("9780199535569");
  expect(chapter.creators[0].creatorType).toBe("editor");

  const thesis = extractMetadata(...page(`
    <meta name="citation_title" content="Ports and People">
    <meta name="citation_dissertation_institution" content="University of Edinburgh">`));
  expect(thesis.itemType).toBe("thesis");
  expect(thesis.fields.university).toBe("University of Edinburgh");

  const preprint = extractMetadata(...page(`
    <meta name="citation_title" content="A Model">
    <meta name="citation_arxiv_id" content="2401.00001">`, "https://arxiv.org/abs/2401.00001"));
  expect(preprint.itemType).toBe("preprint");
  expect(preprint.fields.repository).toBe("arxiv.org");
});

it("reads a catalogue's book from JSON-LD", () => {
  const m = extractMetadata(...page(`
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[
      {"@type":"WebPage","name":"Catalogue"},
      {"@type":"Book","name":"Leviathan","author":[{"@type":"Person","name":"Thomas Hobbes"}],
       "publisher":{"@type":"Organization","name":"Andrew Crooke"},"datePublished":"1651",
       "isbn":"0-14-043195-0","numberOfPages":"728"}]}
    </script>`));
  expect(m.itemType).toBe("book");
  expect(m.source).toBe("json-ld");
  expect(m.creators).toEqual([{ creatorType: "author", firstName: "Thomas", lastName: "Hobbes" }]);
  expect(m.fields).toMatchObject({ title: "Leviathan", publisher: "Andrew Crooke", date: "1651",
    ISBN: "0140431950", numPages: "728" });
});

it("saves an encyclopaedia or news article as a web page", () => {
  const m = extractMetadata(...page(`
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article",
      "name":"Pangur Bán","publisher":{"@type":"Organization","name":"Wikimedia Foundation"},
      "datePublished":"2004-05-01"}</script>`, "https://en.wikipedia.org/wiki/Pangur_B%C3%A1n"));
  expect(m.itemType).toBe("webpage");
  expect(m.fields).toMatchObject({ title: "Pangur Bán", websiteTitle: "Wikimedia Foundation" });
});

it("reads Dublin Core and COinS", () => {
  const dc = extractMetadata(...page(`
    <meta name="DC.title" content="Records of the Court">
    <meta name="DC.creator" content="Brown, A.">
    <meta name="DC.type" content="Thesis">
    <meta name="DC.date" content="1987">`));
  expect(dc.itemType).toBe("thesis");
  expect(dc.fields.title).toBe("Records of the Court");

  const coins = extractMetadata(...pageWithBody("", `<span class="Z3988" title="${
    "ctx_ver=Z39.88-2004&rft_val_fmt=info%3Aofi%2Ffmt%3Akev%3Amtx%3Ajournal&rft.genre=article"
    + "&rft.atitle=Harbour+Dues&rft.jtitle=Northern+History&rft.volume=12&rft.spage=5&rft.epage=19"
    + "&rft.date=1976&rft.aulast=Grey&rft.aufirst=Ann&rft_id=info%3Adoi%2F10.1179%2Fnhi.1976.12.1.5"}"></span>`));
  expect(coins.itemType).toBe("journalArticle");
  expect(coins.creators).toEqual([{ creatorType: "author", lastName: "Grey", firstName: "Ann" }]);
  expect(coins.fields).toMatchObject({ title: "Harbour Dues", publicationTitle: "Northern History",
    pages: "5-19", DOI: "10.1179/nhi.1976.12.1.5" });
});

it("saves an ordinary page as a web page", () => {
  const m = extractMetadata(...page(`
    <title>Walking the Leith shore</title>
    <meta property="og:site_name" content="The Archive Blog">
    <meta name="author" content="Pat Lee">
    <meta property="article:published_time" content="2024-03-05T10:00:00Z">`, "https://blog.example.org/leith"));
  expect(m.itemType).toBe("webpage");
  expect(m.fields).toMatchObject({ title: "Walking the Leith shore", websiteTitle: "The Archive Blog",
    date: "2024-03-05", url: "https://blog.example.org/leith" });
  expect(m.fields.accessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(m.creators).toEqual([{ creatorType: "author", firstName: "Pat", lastName: "Lee" }]);
});

it("treats a plain page about one DOI as that article", () => {
  const m = extractMetadata(...pageWithBody("<title>Record</title>",
    `<p>Read it at <a href="https://doi.org/10.1093/ehr/cex123">the journal</a>.</p>`));
  expect(m.itemType).toBe("journalArticle");
  expect(m.identifiers.doi).toBe("10.1093/ehr/cex123");
});

it("never takes a cited work's DOI for the page's own", () => {
  const refs = `<ol><li><a href="https://doi.org/10.1000/one">one</a></li>
    <li><a href="https://doi.org/10.1000/two">two</a></li></ol>`;
  const plain = extractMetadata(...pageWithBody("<title>An essay</title>", refs));
  expect(plain.identifiers.doi).toBe("");
  expect(plain.itemType).toBe("webpage");

  const recorded = extractMetadata(...pageWithBody(
    `<script type="application/ld+json">{"@type":"Article","name":"Pangur Bán"}</script>`,
    `<a href="https://doi.org/10.1000/only-citation">a citation</a>`));
  expect(recorded.identifiers.doi).toBe("");
  expect(recorded.itemType).toBe("webpage");
});

it("finds an ISBN printed on a book page", () => {
  const m = extractMetadata(...pageWithBody(
    `<script type="application/ld+json">{"@type":"Book","name":"A Book"}</script>`,
    "<p>Hardback. ISBN: 978-1-4744-1234-5. 320 pages.</p>"));
  expect(m.identifiers.isbn).toBe("9781474412345");
});

it("knows a tab showing a PDF", () => {
  const dom = new JSDOM("<html><body></body></html>", { url: "https://journals.example.org/doi/pdf/10.1000/xyz.pdf" });
  const m = extractMetadata(dom.window.document, "https://journals.example.org/doi/pdf/10.1000/xyz.pdf",
    { contentType: "application/pdf" });
  expect(m.isPdf).toBe(true);
  expect(m.pdfUrl).toBe("https://journals.example.org/doi/pdf/10.1000/xyz.pdf");
  expect(m.identifiers.doi).toBe("10.1000/xyz");
});

describe("the small readers", () => {
  it("cleans DOIs from addresses and prefixes", () => {
    expect(cleanDoi("https://doi.org/10.1000/abc.def")).toBe("10.1000/abc.def");
    expect(cleanDoi("doi:10.1000/abc.")).toBe("10.1000/abc");
    expect(cleanDoi("https://x.org/doi/full/10.1080/01440390802267774/full")).toBe("10.1080/01440390802267774");
    expect(cleanDoi("no doi here")).toBe("");
  });
  it("keeps only real ISBN lengths", () => {
    expect(cleanIsbn("0-14-043195-0")).toBe("0140431950");
    expect(cleanIsbn("12345")).toBe("");
  });
  it("splits names written either way", () => {
    expect(creator("Bán, Pangur")).toEqual({ creatorType: "author", lastName: "Bán", firstName: "Pangur" });
    expect(creator("Plato")).toEqual({ creatorType: "author", name: "Plato" });
    expect(creator("")).toBeNull();
  });
});

describe("what a page is, for the copy", () => {
  it("reads an ISBN a catalogue record prints, labelled or marked up", () => {
    const [doc, url] = pageWithBody("<title>Fantastic Mr Fox | Open Library</title>",
      "<h1>Fantastic Mr Fox</h1><dl><dt>ISBN 13</dt><dd>9780140328721</dd></dl>");
    expect(extractMetadata(doc, url).identifiers.pageIsbn).toBe("9780140328721");
    const [marked, url2] = pageWithBody("<title>A record</title>", '<span itemprop="isbn">978-0-14-032872-1</span>');
    expect(extractMetadata(marked, url2).identifiers.pageIsbn).toBe("9780140328721");
  });

  it("knows an article and a video by what they say they are", () => {
    const [news, u1] = page(`<title>Archives at risk</title>
      <script type="application/ld+json">{"@type": "NewsArticle", "headline": "Archives at risk"}</script>`);
    expect(extractMetadata(news, u1).isArticle).toBe(true);
    const [video, u2] = page(`<title>A talk</title><meta property="og:type" content="video.other">`);
    const meta = extractMetadata(video, u2);
    expect(meta.isVideo).toBe(true);
    expect(meta.isArticle).toBe(false);
  });
});

describe("without the extension's type reading, as the iOS share script runs", () => {
  const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

  it("keeps the type the page's record gives", () => {
    expect(extractMetadata(...page('<meta name="citation_title" content="T"><meta name="citation_journal_title" content="J">')).itemType).toBe("journalArticle");
    expect(extractMetadata(...page(ld({ "@graph": [{ "@type": "WebSite", name: "x" }, { "@type": "Book", name: "B", isbn: "9780140328721" }] }))))
      .toMatchObject({ itemType: "book", source: "json-ld", fields: { title: "B", ISBN: "9780140328721" } });
    // Only the extension's table calls a news site's article a newspaper's.
    expect(extractMetadata(...page(ld({ "@type": "NewsArticle", headline: "Leith docks to close" })))).toMatchObject({ itemType: "webpage" });
  });
});
