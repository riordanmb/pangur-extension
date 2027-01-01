import { describe, expect, it, vi } from "vitest";
import { grabBody } from "../src/lib/save.js";
import { metaFromItem, request } from "../src/lib/zotero.js";

const response = (text, { status = 200, url = "https://x.org/", type = "text/html; charset=utf-8" } = {}) => ({
  status, statusText: "OK", url, headers: new Headers({ "content-type": type }),
  arrayBuffer: async () => new TextEncoder().encode(text).buffer,
});

describe("a translator's request", () => {
  it("is refused to Pangur itself, and to anything but the web", async () => {
    const fetchImpl = vi.fn(async () => response("secret", { url: "https://pangur.io/api/me" }));
    for (const url of ["https://pangur.io/api/me", "https://auth.pangur.io./realms", "file:///etc/hosts", "chrome-extension://x/popup.html", "nonsense"]) {
      await expect(request({ method: "GET", url }, { fetchImpl }), url).rejects.toThrow("may not ask");
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    // Nor by way of a redirect.
    await expect(request({ method: "GET", url: "https://site.org/go" }, { fetchImpl })).rejects.toThrow("may not ask");
    fetchImpl.mockResolvedValueOnce(response("x", { url: "https://notpangur.io/" }));
    expect((await request({ method: "GET", url: "https://notpangur.io/" }, { fetchImpl })).text).toBe("x");
  });

  it("goes from the tab when it is to the page's own site", async () => {
    const fetchImpl = vi.fn();
    const executeScript = vi.fn(async () => [{ result: { status: 200, url: "https://site.org/export", headers: {}, text: "TY  - JOUR" } }]);
    const out = await request({ method: "GET", url: "https://site.org/export", headers: { Referer: "x", Accept: "text/plain" } },
      { ext: { scripting: { executeScript } }, tabId: 7, pageUrl: "https://site.org/article/1", fetchImpl });
    expect(out.text).toBe("TY  - JOUR");
    expect(fetchImpl).not.toHaveBeenCalled();
    const args = executeScript.mock.calls[0][0];
    expect(args.target).toEqual({ tabId: 7 });
    // A header the browser sets itself is not asked for.
    expect(args.args[0].headers).toEqual({ Accept: "text/plain" });
  });

  it("goes from the extension to another site, with the reader's cookies", async () => {
    const fetchImpl = vi.fn(async () => response('{"a":1}', { url: "https://api.crossref.org/works/x", type: "application/json" }));
    const out = await request({ method: "GET", url: "https://api.crossref.org/works/x" },
      { ext: { scripting: { executeScript: vi.fn() } }, tabId: 7, pageUrl: "https://site.org/a", fetchImpl });
    expect(out).toMatchObject({ status: 200, text: '{"a":1}', headers: { "content-type": "application/json" } });
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ credentials: "include", method: "GET" });
  });

  it("asks the tab when the extension cannot reach a site", async () => {
    const fetchImpl = vi.fn(async () => { throw new TypeError("Failed to fetch"); });
    const executeScript = vi.fn(async () => [{ result: { status: 200, url: "https://other.org/x", headers: {}, text: "ok" } }]);
    const out = await request({ method: "GET", url: "https://other.org/x" },
      { ext: { scripting: { executeScript } }, tabId: 7, pageUrl: "https://site.org/a", fetchImpl });
    expect(out.text).toBe("ok");
  });

  it("reads the response in the charset it declares", async () => {
    const latin = new Uint8Array([0x63, 0x61, 0x66, 0xe9]); // "café" in ISO-8859-1
    const fetchImpl = async () => ({ status: 200, statusText: "OK", url: "https://o.org/", headers: new Headers({ "content-type": "text/plain; charset=iso-8859-1" }), arrayBuffer: async () => latin.buffer });
    expect((await request({ method: "GET", url: "https://o.org/" }, { fetchImpl })).text).toBe("café");
  });
});

describe("a translator's item", () => {
  const item = {
    itemType: "journalArticle", title: "Harbour Dues", publicationTitle: "Northern History", volume: "12",
    DOI: "10.1179/nhi.1976.12.1.5", ISBN: "978-0-14-032872-1 0140328726", url: "https://journal.org/a/1",
    creators: [{ creatorType: "author", firstName: "Ann", lastName: "Grey" }, { creatorType: "editor", name: "Society" }],
    tags: [{ tag: "trade" }], notes: [{ note: "x" }],
    attachments: [{ title: "Snapshot", mimeType: "text/html", url: "https://journal.org/a/1" },
      { title: "Full Text PDF", mimeType: "application/pdf", url: "https://journal.org/a/1.pdf" }],
  };

  it("becomes the record the popup shows and the save falls back on", () => {
    const m = metaFromItem(item, { url: "https://journal.org/a/1", identifiers: { pageIsbn: "" }, isArticle: false });
    expect(m).toMatchObject({ itemType: "journalArticle", source: "zotero", pdfUrl: "https://journal.org/a/1.pdf",
      identifiers: { doi: "10.1179/nhi.1976.12.1.5", isbn: "9780140328721" }, url: "https://journal.org/a/1" });
    expect(m.fields).toEqual({ title: "Harbour Dues", publicationTitle: "Northern History", volume: "12",
      DOI: "10.1179/nhi.1976.12.1.5", ISBN: "978-0-14-032872-1 0140328726", url: "https://journal.org/a/1" });
    expect(m.creators).toEqual([{ creatorType: "author", firstName: "Ann", lastName: "Grey" }, { creatorType: "editor", name: "Society" }]);
  });

  it("keeps the page's address when the item names none, and the tab's through a proxy", () => {
    const m = metaFromItem({ itemType: "book", title: "B" }, { url: "https://www.jstor.org/stable/1", pageUrl: "https://www-jstor-org.ezproxy.x.ac.uk/stable/1" });
    expect(m.url).toBe("https://www.jstor.org/stable/1");
    expect(m.pageUrl).toBe("https://www-jstor-org.ezproxy.x.ac.uk/stable/1");
  });

  it("goes to grab beside the page's own record", () => {
    const body = grabBody({ url: "https://journal.org/a/1", pdfUrl: "" }, "c1", [], [item]);
    expect(body.translated).toEqual([item]);
    expect(grabBody({ url: "u" }, "c1").translated).toBeUndefined();
  });
});
