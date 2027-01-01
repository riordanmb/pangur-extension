import { describe, expect, it } from "vitest";
import { GLYPHS } from "../../frontend/src/components/iconGlyphs.generated.ts";
import { ALL_GLYPHS, glyphFor, MULTIPLE, toolbarIcon, typeName } from "../src/lib/typeicon.js";

describe("the type marks", () => {
  it("are the web app's glyphs", () => {
    expect(glyphFor("book")).toBe("type-book");
    expect(glyphFor("newspaperArticle")).toBe("type-newspaper");
    expect(glyphFor(MULTIPLE)).toBe("folder");
    expect(glyphFor("")).toBe("");
    for (const name of ALL_GLYPHS) expect(GLYPHS[name], name).toBeTruthy();
  });

  it("give the toolbar button its type, or the plain button", () => {
    expect(toolbarIcon("book")).toEqual({ 16: "icons/type/type-book-16.png", 32: "icons/type/type-book-32.png" });
    expect(toolbarIcon("")).toEqual({ 16: "icons/icon-16.png", 32: "icons/icon-32.png" });
    expect(typeName(MULTIPLE)).toBe("Several works");
  });
});
