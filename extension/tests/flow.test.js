import { describe, expect, it, vi } from "vitest";
import { makeAuth } from "../src/lib/auth.js";
import { itemUrl, makeApi } from "../src/lib/api.js";
import { openInPangur } from "../src/lib/open.js";
import { copyNote, fetchFileWith, fetchPdfWith, saveWork } from "../src/lib/save.js";

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: async (key) => ({ [key]: data[key] }),
    set: async (obj) => Object.assign(data, obj),
    remove: async (key) => { delete data[key]; },
  };
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("signing in with a device code", () => {
  it("waits through pending and slow-down answers, then keeps the tokens", async () => {
    const answers = [
      json(400, { error: "authorization_pending" }),
      json(400, { error: "slow_down" }),
      json(200, { access_token: "A1", refresh_token: "R1", expires_in: 300 }),
    ];
    let challenge = "";
    const fetchImpl = vi.fn(async (url, init) => {
      const sent = new URLSearchParams(init.body);
      if (url.endsWith("/auth/device")) {
        // The client requires PKCE; without it Keycloak answers 400.
        expect(sent.get("code_challenge_method")).toBe("S256");
        challenge = sent.get("code_challenge");
        return json(200, { device_code: "D", user_code: "ABCD-EFGH", interval: 5, expires_in: 600 });
      }
      expect(sent.get("client_id")).toBe("zcp-cli");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sent.get("code_verifier")));
      expect(Buffer.from(digest).toString("base64url")).toBe(challenge);
      return answers.shift();
    });
    const storage = memoryStorage();
    const auth = makeAuth(storage, fetchImpl);
    const started = await auth.startDeviceLogin();
    expect(started.user_code).toBe("ABCD-EFGH");
    const sleeps = [];
    await auth.finishDeviceLogin(started, { sleep: async (ms) => { sleeps.push(ms); } });
    expect(sleeps).toEqual([5000, 5000, 10000]);
    expect(await auth.accessToken()).toBe("A1");
    expect(storage.data["pangur.tokens"].refresh_token).toBe("R1");
  });

  it("says so when the code is declined", async () => {
    const auth = makeAuth(memoryStorage(), async () => json(400, { error: "access_denied" }));
    await expect(auth.finishDeviceLogin({ device_code: "D", interval: 1 }, { sleep: async () => {} }))
      .rejects.toThrow("declined");
  });

  it("refreshes an expired token, and signs out when the refresh is refused", async () => {
    const storage = memoryStorage({ "pangur.tokens": { access_token: "OLD", refresh_token: "R", expires_at: 0 } });
    const fetchImpl = vi.fn(async () => json(200, { access_token: "NEW", refresh_token: "R2", expires_in: 300 }));
    const auth = makeAuth(storage, fetchImpl);
    expect(await auth.accessToken()).toBe("NEW");
    expect(new URLSearchParams(fetchImpl.mock.calls[0][1].body).get("grant_type")).toBe("refresh_token");

    const refused = makeAuth(memoryStorage({ "pangur.tokens": { access_token: "X", refresh_token: "R", expires_at: 0 } }),
      async () => json(400, { error: "invalid_grant" }));
    await expect(refused.accessToken()).rejects.toMatchObject({ name: "SignedOut" });
    expect(await refused.signedIn()).toBe(false);
  });
});

describe("the API client", () => {
  it("names itself, and retries once with a fresh token after a 401", async () => {
    const tokens = ["T1", "T2"];
    const auth = { accessToken: vi.fn(async () => tokens.shift() || "T2") };
    const seen = [];
    const fetchImpl = vi.fn(async (url, init) => {
      seen.push(init.headers);
      return seen.length === 1 ? json(401, {}) : json(200, [{ id: "p1", hosted: true }, { id: "z", hosted: false }]);
    });
    const api = makeApi(auth, fetchImpl);
    expect(await api.projects()).toEqual([{ id: "p1", hosted: true }]);
    expect(seen[0]["X-Pangur-Client"]).toBe("clipper");
    expect(seen[1].Authorization).toBe("Bearer T2");
  });

  it("passes the server's own sentence on", async () => {
    const api = makeApi({ accessToken: async () => "T" }, async () => json(422, { detail: "Choose a project." }));
    await expect(api.createItem({})).rejects.toThrow("Choose a project.");
  });
});

const article = {
  itemType: "journalArticle",
  fields: { title: "On Things", publicationTitle: "J" },
  creators: [{ creatorType: "author", lastName: "Doe", firstName: "J" }],
  identifiers: { doi: "10.1000/xyz", isbn: "" },
  pdfUrl: "",
  url: "https://pub.example/things",
};

const grabNothing = () => ({ status: "draft", candidates: [], draft: { itemType: "webpage", fields: {}, creators: [] },
  pdf: { url: null, on_page: false }, duplicate: null });

function fakeApi(overrides = {}) {
  return {
    grab: vi.fn(async () => ({ status: "found", candidates: [{ candidate_token: "C1", identifiers: { doi: "10.1000/xyz" } }],
      draft: { itemType: "journalArticle", fields: { title: "On Things (as catalogued)" }, creators: [] },
      pdf: { url: null, on_page: false }, duplicate: null })),
    lookup: vi.fn(async () => ({ candidates: [{ candidate_token: "C1" }] })),
    importSave: vi.fn(async () => ({ created: "NEW1", title: "On Things (as catalogued)", pdf: { status: "attached" } })),
    createItem: vi.fn(async () => ({ created: "PAGE1" })),
    uploadFile: vi.fn(async () => ({})),
    ...overrides,
  };
}

describe("saving", () => {
  it("grabs the page first, with what the browser read, and lets Pangur look for the PDF", async () => {
    const api = fakeApi();
    const out = await saveWork(api, article, { connectionId: "P", collectionKey: "C" });
    expect(api.grab).toHaveBeenCalledWith({
      url: "https://pub.example/things", page_meta: article, pdf_url: undefined, connection_id: "P",
    });
    expect(api.lookup).not.toHaveBeenCalled();
    expect(api.importSave).toHaveBeenCalledWith(expect.objectContaining({
      candidate_token: "C1", connection_id: "P", collection_key: "C", resolve_pdf: true, allow_duplicate: false,
    }));
    expect(api.createItem).not.toHaveBeenCalled();
    expect(out).toMatchObject({ itemKey: "NEW1", pdf: "attached", via: "grab", duplicate: false,
      title: "On Things (as catalogued)" });
  });

  it("uses Pangur's lookup for a DOI when grab is unreachable", async () => {
    const api = fakeApi({ grab: vi.fn(async () => { throw new Error("down"); }) });
    const out = await saveWork(api, article, { connectionId: "P", collectionKey: "C" });
    expect(api.lookup).toHaveBeenCalledWith("10.1000/xyz");
    expect(out).toMatchObject({ itemKey: "NEW1", via: "lookup" });
  });

  it("reports what grab found already in the library and saves nothing", async () => {
    const api = fakeApi({ grab: vi.fn(async () => ({ ...grabNothing(),
      duplicate: { item_key: "OLD", title: "On Things", matched_on: "doi" } })) });
    const out = await saveWork(api, article, { connectionId: "P" });
    expect(out).toEqual({ duplicate: true, itemKey: "OLD", title: "On Things" });
    expect(api.importSave).not.toHaveBeenCalled();
    expect(api.createItem).not.toHaveBeenCalled();
  });

  it("fills the page's own details from the server's reading when grab has only a draft", async () => {
    const api = fakeApi({ grab: vi.fn(async () => ({ ...grabNothing(),
      draft: { itemType: "report", fields: { title: "On Things", institution: "The Institute", date: "2020" },
        creators: [{ creatorType: "author", name: "The Institute" }] } })) });
    const page = { ...article, identifiers: { doi: "", isbn: "" }, creators: [] };
    const out = await saveWork(api, page, { connectionId: "P", collectionKey: "C" });
    expect(api.lookup).not.toHaveBeenCalled();
    // The server's draft leads: it is what the browser read, and what the
    // server made of it.
    expect(api.createItem).toHaveBeenCalledWith({
      item_type: "report",
      fields: { title: "On Things", institution: "The Institute", date: "2020" },
      creators: [{ creatorType: "author", name: "The Institute" }],
      collection_keys: ["C"], connection_id: "P",
    });
    expect(out).toMatchObject({ itemKey: "PAGE1", via: "page" });
  });

  it("attaches the page's own PDF instead of searching for one", async () => {
    const api = fakeApi();
    const blob = new Blob(["%PDF-1.4"]);
    const out = await saveWork(api, { ...article, pdfUrl: "https://pub.example/x.pdf" },
      { connectionId: "P", fetchFile: async () => ({ blob, filename: "x.pdf" }) });
    expect(api.grab.mock.calls[0][0].pdf_url).toBe("https://pub.example/x.pdf");
    expect(api.importSave.mock.calls[0][0].resolve_pdf).toBe(false);
    expect(api.uploadFile).toHaveBeenCalledWith("NEW1", blob, "x.pdf", "P");
    expect(out.pdf).toBe("attached_from_page");
  });

  it("reports a work already in the library and saves nothing", async () => {
    const api = fakeApi({ importSave: vi.fn(async () => ({ duplicate: true, item_key: "OLD", title: "On Things" })) });
    const out = await saveWork(api, article, { connectionId: "P" });
    expect(out).toEqual({ duplicate: true, itemKey: "OLD", title: "On Things" });
    expect(api.createItem).not.toHaveBeenCalled();
  });

  it("falls back to the page's own details when the lookup has nothing or fails", async () => {
    for (const lookup of [async () => ({ candidates: [] }), async () => { throw new Error("down"); }]) {
      const api = fakeApi({ lookup: vi.fn(lookup), grab: vi.fn(async () => { throw new Error("down"); }) });
      const out = await saveWork(api, article, { connectionId: "P", collectionKey: "C" });
      expect(api.createItem).toHaveBeenCalledWith({
        item_type: "journalArticle", fields: article.fields, creators: article.creators,
        collection_keys: ["C"], connection_id: "P",
      });
      expect(out).toMatchObject({ itemKey: "PAGE1", via: "page" });
    }
  });

  it("still saves the reference when the PDF upload fails", async () => {
    const api = fakeApi({ uploadFile: vi.fn(async () => { throw new Error("413"); }), grab: vi.fn(grabNothing) });
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" }, pdfUrl: "https://p/x.pdf" },
      { connectionId: "P", fetchFile: async () => ({ blob: new Blob(["%PDF-"]), filename: "x.pdf" }) });
    expect(out).toMatchObject({ itemKey: "PAGE1", pdf: "upload_failed" });
  });

  it("keeps a news article as its own text and looks for nothing", async () => {
    const api = fakeApi({ grab: vi.fn(async () => ({
      status: "found", candidates: [{ candidate_token: "N1", identifiers: {} }],
      draft: { itemType: "newspaperArticle", fields: { title: "Archives at risk" }, creators: [] },
      pdf: { url: null, on_page: false }, duplicate: null,
      copy: { use: "page", url: null, kind: null, content_type: null, item_type: "newspaperArticle" } })),
      importSave: vi.fn(async () => ({ created: "NEWS1", title: "Archives at risk", pdf: { status: "saved" } })) });
    const fetchFile = vi.fn();
    const out = await saveWork(api, { ...article, pdfUrl: "https://news.example/report.pdf" },
      { connectionId: "P", fetchFile, pageHtml: "<!doctype html><article>Words</article>" });
    expect(api.importSave.mock.calls[0][0].resolve_pdf).toBe(false);
    expect(fetchFile).not.toHaveBeenCalled();
    const [key, blob, name] = api.uploadFile.mock.calls[0];
    expect([key, name, blob.type]).toEqual(["NEWS1", "Archives at risk.html", "text/html"]);
    expect(out.pdf).toBe("page_kept");
  });

  it("saves a video Pangur cannot hold as its reference alone", async () => {
    const api = fakeApi({ grab: vi.fn(async () => ({ ...grabNothing(),
      draft: { itemType: "videoRecording", fields: { title: "A talk" }, creators: [] },
      copy: { use: "stream", url: null, kind: null, content_type: null, item_type: "videoRecording" } })) });
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" } },
      { connectionId: "P", pageHtml: "<p>comments</p>" });
    expect(api.uploadFile).not.toHaveBeenCalled();
    expect(api.createItem.mock.calls[0][0].item_type).toBe("videoRecording");
    expect(out.pdf).toBe("stream");
  });

  it("keeps a video's captions as its transcript", async () => {
    const api = fakeApi({
      grab: vi.fn(async () => ({ ...grabNothing(),
        draft: { itemType: "videoRecording", fields: { title: "A talk" }, creators: [] },
        copy: { use: "stream", url: null, kind: null, content_type: null, item_type: "videoRecording" } })),
      captions: vi.fn(async () => ({ attachmentKey: "LINK1", version: 1 })),
    });
    const captions = { source: "youtube", language: "en", automatic: true,
      segments: [{ start_ms: 0, end_ms: 900, text: "Hello." }] };
    const video = { ...article, identifiers: { doi: "", isbn: "" }, url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" };
    const out = await saveWork(api, video, { connectionId: "P", captions });
    expect(api.captions).toHaveBeenCalledWith("PAGE1", {
      url: video.url, segments: captions.segments, language: "en", automatic: true, connection_id: "P" });
    expect(out.pdf).toBe("captions_kept");
  });

  it("has the server fetch the page's file when the browser cannot", async () => {
    const api = fakeApi({
      grab: vi.fn(async () => ({ status: "found", candidates: [{ candidate_token: "T1", identifiers: {} }],
        draft: { itemType: "thesis", fields: { title: "A thesis" }, creators: [] },
        pdf: { url: null, on_page: false }, duplicate: null,
        copy: { use: "file", url: "https://repo.example/1/thesis.docx", kind: "document",
                content_type: "application/msword", item_type: "thesis" } })),
      ingest: vi.fn(async () => ({ files: [{ status: "matched", item_key: "NEW1" }] })),
    });
    const out = await saveWork(api, article, { connectionId: "P", fetchFile: async () => null });
    expect(api.importSave.mock.calls[0][0].resolve_pdf).toBe(false);
    expect(api.ingest).toHaveBeenCalledWith({
      files: [{ filename: "On Things (as catalogued).docx", content_type: "application/msword",
                chosen: { item_key: "NEW1" }, source_url: "https://repo.example/1/thesis.docx" }],
      connection_id: "P",
    });
    expect(out.pdf).toBe("fetched_by_server");
  });

  it("asks for a smaller copy of a book the extension assembled", async () => {
    const api = fakeApi({
      grab: vi.fn(grabNothing),
      uploadFile: vi.fn(async () => ({ created: "ATT1" })),
      shrink: vi.fn(async () => ({ attachmentKey: "ATT1", job: { state: "queued" } })),
    });
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" } }, {
      connectionId: "P",
      fetchFile: async () => ({ blob: new Blob(["%PDF-"], { type: "application/pdf" }), filename: "A book.pdf" }),
      copy: { use: "file", kind: "pdf", fetch: true },
    });
    expect(api.shrink).toHaveBeenCalledWith("ATT1", "P");
    expect(out.pdf).toBe("attached_from_page");
    expect(out.smaller).toBe(true);
  });

  it("does not ask for a smaller copy of a file the page linked", async () => {
    const api = fakeApi({
      grab: vi.fn(grabNothing),
      uploadFile: vi.fn(async () => ({ created: "ATT2" })),
      shrink: vi.fn(async () => ({})),
    });
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" }, pdfUrl: "https://p/x.pdf" }, {
      connectionId: "P",
      fetchFile: async () => ({ blob: new Blob(["%PDF-"]), filename: "x.pdf" }),
    });
    expect(api.shrink).not.toHaveBeenCalled();
    expect(out.smaller).toBe(false);
  });

  it("sends a book the extension assembled through a ticket, asking for its smaller copy", async () => {
    const api = fakeApi({
      grab: vi.fn(grabNothing),
      mintUpload: vi.fn(async () => ({ upload_url: "https://pangur.io/api/import/uploads/T1", part_mb: 50, duplicate: false })),
      putToTicket: vi.fn(async () => ({ created: "ATT1", shrink: "queued" })),
      uploadFile: vi.fn(async () => { throw new Error("the ticketed path is the one to take"); }),
    });
    const blob = new Blob(["%PDF-"], { type: "application/pdf" });
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" } }, {
      connectionId: "P",
      fetchFile: async () => ({ blob, filename: "A book.pdf" }),
      copy: { use: "file", kind: "pdf", fetch: true },
    });
    expect(api.mintUpload).toHaveBeenCalledWith(expect.objectContaining({
      item_key: "PAGE1", filename: "A book.pdf", connection_id: "P",
      content_type: "application/pdf", size_bytes: blob.size, shrink: true,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    }));
    expect(api.putToTicket).toHaveBeenCalledWith("https://pangur.io/api/import/uploads/T1",
      blob, "application/pdf", null, 50);
    expect(api.uploadFile).not.toHaveBeenCalled();
    expect(out.pdf).toBe("attached_from_page");
    expect(out.smaller).toBe(true);
  });

  it("waits for the smaller copy before the save ends, and names it", async () => {
    const states = [
      { state: "running", link: { web: "/library?i=PAGE1" } },
      { state: "running", link: { web: "/library?i=PAGE1" } },
      { state: "done", summary: "255.4 MB became 53.6 MB.", link: { web: "/p/x/library?i=PAGE1&a=SMALL1" } },
    ];
    const api = fakeApi({
      grab: vi.fn(grabNothing),
      mintUpload: vi.fn(async () => ({ upload_url: "https://pangur.io/api/import/uploads/T1", part_mb: 50, duplicate: false })),
      putToTicket: vi.fn(async () => ({ created: "", staged: true, shrink: "queued", task_id: "TASK1" })),
      task: vi.fn(async () => states.shift()),
    });
    const onShrinking = vi.fn(async () => {});
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" } }, {
      connectionId: "P",
      fetchFile: async () => ({ blob: new Blob(["%PDF-"], { type: "application/pdf" }), filename: "A book.pdf" }),
      copy: { use: "file", kind: "pdf", fetch: true },
      onShrinking, wait: async () => {},
    });
    expect(api.task).toHaveBeenCalledTimes(3);
    expect(api.task).toHaveBeenCalledWith("TASK1");
    expect(onShrinking).toHaveBeenCalled();
    expect(out.shrink).toBe("done");
    expect(out.attachmentKey).toBe("SMALL1");
  });

  it("reports a smaller copy that failed, and one still going when the wait ends", async () => {
    const base = {
      grab: vi.fn(grabNothing),
      mintUpload: vi.fn(async () => ({ upload_url: "https://pangur.io/api/import/uploads/T1", part_mb: 50, duplicate: false })),
      putToTicket: vi.fn(async () => ({ created: "", staged: true, shrink: "queued", task_id: "TASK1" })),
    };
    const opts = {
      connectionId: "P",
      fetchFile: async () => ({ blob: new Blob(["%PDF-"], { type: "application/pdf" }), filename: "A book.pdf" }),
      copy: { use: "file", kind: "pdf", fetch: true }, wait: async () => {},
    };
    const book = { ...article, identifiers: { doi: "", isbn: "" } };
    const failed = await saveWork(fakeApi({ ...base, task: vi.fn(async () => ({
      state: "failed", summary: "Still 1200.0 MB after shrinking.", link: { web: "/library?i=PAGE1" } })) }), book, opts);
    expect(failed.shrink).toBe("failed");
    expect(failed.shrinkSummary).toBe("Still 1200.0 MB after shrinking.");
    expect(failed.attachmentKey).toBe("");

    const pending = await saveWork(fakeApi({ ...base, task: vi.fn(async () => ({ state: "running", link: { web: "" } })) }),
      book, { ...opts, maxWaitMs: 0 });
    expect(pending.shrink).toBe("pending");
  });

  it("links to the file the save ended with", () => {
    expect(itemUrl({ slug: "x" }, "PAGE1", "SMALL1")).toBe("https://pangur.io/p/x/library?c=all&i=PAGE1&a=SMALL1");
    expect(itemUrl({ slug: "x" }, "PAGE1")).toBe("https://pangur.io/p/x/library?c=all&i=PAGE1");
  });

  it("sends a page's own file through a ticket without asking for a smaller copy", async () => {
    const api = fakeApi({
      grab: vi.fn(grabNothing),
      mintUpload: vi.fn(async () => ({ upload_url: "https://pangur.io/api/import/uploads/T2", part_mb: 50, duplicate: false })),
      putToTicket: vi.fn(async () => ({ created: "ATT2" })),
      uploadFile: vi.fn(async () => { throw new Error("the ticketed path is the one to take"); }),
    });
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" }, pdfUrl: "https://p/x.pdf" }, {
      connectionId: "P",
      fetchFile: async () => ({ blob: new Blob(["%PDF-"]), filename: "x.pdf" }),
    });
    expect(api.mintUpload.mock.calls[0][0].shrink).toBeUndefined();
    expect(api.putToTicket).toHaveBeenCalled();
    expect(out.pdf).toBe("attached_from_page");
    expect(out.smaller).toBe(false);
  });

  it("reports bytes the library already has, without sending them again", async () => {
    const api = fakeApi({
      grab: vi.fn(grabNothing),
      mintUpload: vi.fn(async () => ({ upload_url: "https://p/u", duplicate: true, attachment_key: "HELD" })),
      putToTicket: vi.fn(async () => { throw new Error("not sent"); }),
    });
    const out = await saveWork(api, { ...article, identifiers: { doi: "", isbn: "" }, pdfUrl: "https://p/x.pdf" }, {
      connectionId: "P",
      fetchFile: async () => ({ blob: new Blob(["%PDF-"]), filename: "x.pdf" }),
    });
    expect(api.putToTicket).not.toHaveBeenCalled();
    expect(out.pdf).toBe("attached_from_page");
  });

  it("says what the copy will be", () => {
    expect(copyNote({ use: "file", kind: "pdf" })).toEqual({ glyph: "attach", text: "PDF" });
    expect(copyNote({ use: "file", kind: "audio" })).toEqual({ glyph: "attach", text: "Recording" });
    expect(copyNote({ use: "page" })).toEqual({ glyph: "document", text: "Page text" });
    expect(copyNote({ use: "resolve" })).toEqual({ glyph: "search", text: "Finds a copy" });
    expect(copyNote({})).toBeNull();
  });
});

describe("a ticketed upload", () => {
  it("sends a big file in parts, then completes", async () => {
    const fetchImpl = vi.fn(async (url, init) => json(200, { created: "ATT9" }));
    const api = makeApi({ accessToken: async () => "T" }, fetchImpl);
    const blob = new Blob([new Uint8Array(3000)]);
    const pcts = [];
    const out = await api.putToTicket("https://pangur.io/api/import/uploads/T", blob,
      "application/pdf", (p) => pcts.push(p), 0.001);
    const calls = fetchImpl.mock.calls.map(([url, init]) => `${init.method} ${url}`);
    expect(calls).toEqual([
      "PUT https://pangur.io/api/import/uploads/T/parts/1",
      "PUT https://pangur.io/api/import/uploads/T/parts/2",
      "PUT https://pangur.io/api/import/uploads/T/parts/3",
      "POST https://pangur.io/api/import/uploads/T/complete",
    ]);
    // The completing call says how many parts to expect.
    expect(JSON.parse(fetchImpl.mock.calls[3][1].body)).toEqual({ parts: 3 });
    expect(out).toEqual({ created: "ATT9" });
    expect(pcts[pcts.length - 1]).toBe(100);
  });

  it("sends a small file in one PUT", async () => {
    const fetchImpl = vi.fn(async () => json(200, {}));
    const api = makeApi({ accessToken: async () => "T" }, fetchImpl);
    const pcts = [];
    await api.putToTicket("https://pangur.io/api/import/uploads/T",
      new Blob(["%PDF-"]), "application/pdf", (p) => pcts.push(p));
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].method).toBe("PUT");
    expect(pcts).toEqual([100]);
  });

  it("sends a dropped part again, but not one the server refuses", async () => {
    let dropped = 0;
    const fetchImpl = vi.fn(async (url) => {
      if (url.endsWith("/parts/2") && dropped < 1) { dropped += 1; throw new TypeError("network"); }
      return json(200, {});
    });
    const api = makeApi({ accessToken: async () => "T" }, fetchImpl);
    await api.putToTicket("https://pangur.io/api/import/uploads/T",
      new Blob([new Uint8Array(3000)]), "", null, 0.001);
    expect(dropped).toBe(1);
    expect(fetchImpl.mock.calls.filter(([u]) => u.endsWith("/parts/2"))).toHaveLength(2);

    const refused = makeApi({ accessToken: async () => "T" },
      async (url) => (url.endsWith("/parts/2") ? json(413, { detail: "too big" }) : json(200, {})));
    await expect(refused.putToTicket("https://pangur.io/api/import/uploads/T",
      new Blob([new Uint8Array(3000)]), "", null, 0.001)).rejects.toMatchObject({ status: 413 });
  });
});

describe("fetching the page's file", () => {
  it("keeps a recording as what it is", async () => {
    const resp = new Response(new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]), {
      status: 200, headers: { "content-type": "audio/mpeg" } });
    Object.defineProperty(resp, "url", { value: "https://repo.example/42/download" });
    const out = await fetchFileWith(async () => resp, "https://repo.example/42/download");
    expect(out.filename).toBe("download.mp3");
    expect(out.blob.type).toBe("audio/mpeg");
  });
});

describe("fetching a PDF", () => {
  it("keeps a real PDF with its name", async () => {
    const resp = new Response("%PDF-1.7 body", { status: 200 });
    Object.defineProperty(resp, "url", { value: "https://pub.example/files/smith%202020.pdf" });
    const out = await fetchPdfWith(async (url, init) => {
      expect(init.credentials).toBe("include");
      return resp;
    }, "https://pub.example/files/smith%202020.pdf");
    expect(out.filename).toBe("smith 2020.pdf");
    expect(out.blob.type).toBe("application/pdf");
  });

  it("refuses a login page dressed as a PDF", async () => {
    const out = await fetchPdfWith(async () => new Response("<html>Sign in</html>", { status: 200 }), "https://p/x.pdf");
    expect(out).toBeNull();
  });
});

describe("opening in Pangur", () => {
  it("names the account the link was made for", () => {
    expect(itemUrl({ slug: "x" }, "PAGE1", "SMALL1", "sub-a"))
      .toBe("https://pangur.io/p/x/library?c=all&i=PAGE1&a=SMALL1&as=sub-a");
  });

  it("opens in the Mac app when its host answers", async () => {
    const ext = { runtime: { sendNativeMessage: vi.fn(async () => ({ ok: true })) }, tabs: { create: vi.fn() } };
    expect(await openInPangur(ext, "https://pangur.io/p/x/library?i=A")).toBe("app");
    expect(ext.runtime.sendNativeMessage).toHaveBeenCalledWith("io.pangur.mac", { type: "open", path: "/p/x/library?i=A" });
    expect(ext.tabs.create).not.toHaveBeenCalled();
  });

  it("opens on the web when there is no Mac app", async () => {
    const ext = { runtime: { sendNativeMessage: vi.fn(async () => { throw new Error("Specified native messaging host not found."); }) },
                  tabs: { create: vi.fn(async () => ({})) } };
    expect(await openInPangur(ext, "https://pangur.io/p/x/library?i=A")).toBe("web");
    expect(ext.tabs.create).toHaveBeenCalledWith({ url: "https://pangur.io/p/x/library?i=A" });
  });

  it("never hands the app an address off Pangur's origin", async () => {
    const ext = { runtime: { sendNativeMessage: vi.fn() }, tabs: { create: vi.fn(async () => ({})) } };
    await openInPangur(ext, "https://elsewhere.example/p/x");
    expect(ext.runtime.sendNativeMessage).not.toHaveBeenCalled();
  });
});

describe("the signed-in account", () => {
  it("is read from the access token", async () => {
    const payload = btoa(JSON.stringify({ sub: "sub-a" })).replace(/=+$/, "");
    const data = { "pangur.tokens": { access_token: `h.${payload}.s`, expires_at: 0 } };
    const storage = { get: async (k) => ({ [k]: Object.values(data)[0] }), set: async () => {}, remove: async () => {} };
    expect(await makeAuth(storage).accountId()).toBe("sub-a");
    const empty = { get: async () => ({}), set: async () => {}, remove: async () => {} };
    expect(await makeAuth(empty).accountId()).toBe("");
  });
});
