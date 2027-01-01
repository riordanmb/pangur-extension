import { build } from "esbuild";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { IOS_SOURCES, iosStrays } from "../scripts/ios-sources.mjs";
import { licenceOf, readTranslators } from "../scripts/licences.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const gnu = (name, version, later = "or (at your option) any later version.") =>
  `/*\n * it under the terms of the GNU ${name} as published by\n * the Free Software Foundation, either version ${version} of the License,\n * ${later}\n */\nfunction doWeb() {}`;

describe("the licence a translator states", () => {
  it("is read from its notice, whatever the comment's style", () => {
    expect(licenceOf(gnu("Affero General Public License", 3))).toBe("AGPL-3.0-or-later");
    expect(licenceOf(gnu("General Public License", 2))).toBe("GPL-2.0-or-later");
    expect(licenceOf("// under the terms of the GNU General Public License as published by\n// the Free Software Foundation, either version 3 of the License, or\n// (at your option) any later version.")).toBe("GPL-3.0-or-later");
    expect(licenceOf(" * under the Apache License, Version 2.0\n")).toBe("");
    expect(licenceOf("/* Licensed under the Apache License, Version 2.0 (the\n * \"License\") */")).toBe("Apache-2.0");
  });

  it("is none when only the code or its test cases speak of one", () => {
    expect(licenceOf('item.rights = text(doc, ".copyright, .license");')).toBe("");
    expect(licenceOf(`function doWeb() {}\n/** BEGIN TEST CASES **/\n${gnu("Affero General Public License", 3)}`)).toBe("");
  });

  it("is none when it does not reach the AGPL", () => {
    expect(licenceOf(gnu("General Public License", 2, "and no other."))).toBe("");
  });

  it.runIf(existsSync(join(root, "vendor", "zotero", "translators")))("is stated by all a build for the stores carries", () => {
    const all = readTranslators(root);
    const kept = all.filter((t) => t.licence);
    expect(kept.length).toBeGreaterThan(600);
    // The reading of a page no site translator knows rests on these.
    for (const name of ["Embedded Metadata", "RDF", "DOI", "COinS", "RIS", "BibTeX", "MARC"]) {
      expect(kept.map((t) => t.name)).toContain(name);
    }
  });
});

describe("what goes where", () => {
  const bundle = (entry, options = {}) => build({
    entryPoints: [join(root, "src", entry)], absWorkingDir: root, bundle: true, write: false, metafile: true, format: "iife", ...options,
  });

  // The share script and ia-page.js are not in a release's source archive.
  it.runIf(existsSync(join(root, "src", "share-ios.js")))("builds the iOS share script from Pangur's own files alone", async () => {
    const { metafile } = await bundle("share-ios.js");
    expect(iosStrays(metafile)).toEqual([]);
    expect(Object.keys(metafile.inputs).sort()).toEqual([...IOS_SOURCES].sort());
    const extension = await bundle("extract.js");
    expect(iosStrays(extension.metafile)).toContain("src/lib/pagetype.js");
  });

  it("has every source file say its licence", () => {
    const files = ["src", "src/lib", "src/zotero", "scripts"].flatMap((d) => readdirSync(join(root, d))
      .filter((f) => /\.m?js$/.test(f)).map((f) => join(d, f)));
    for (const f of files) {
      expect(readFileSync(join(root, f), "utf8"), f).toMatch(f === "src/share-ios.js"
        ? /SPDX-License-Identifier: LicenseRef-Pangur-Proprietary/ : /SPDX-License-Identifier: AGPL-3\.0-or-later/);
    }
  });
});
