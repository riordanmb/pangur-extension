// Write Zotero's translation runtime into a build: zotero/sandbox.html, the
// page Chrome lets evaluate translator code; zotero/runtime.js, Zotero's
// translate and utilities in the order its own example loads them, the field
// tables it needs (src/zotero/csl.js) and Pangur's host (src/zotero/host.js);
// and the translators, with an index of their metadata. Fetched first by
// scripts/zotero.mjs.
//
// SPDX-License-Identifier: AGPL-3.0-or-later
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readTranslators } from "./licences.mjs";

export const RUNTIME = [
  "translate/src/zotero.js", "translate/src/promise.js",
  "utilities/openurl.js", "utilities/date.js", "utilities/xregexp-all.js", "utilities/xregexp-unicode-zotero.js",
  "utilities/utilities.js", "utilities/utilities_item.js", "utilities/schema.js",
  "utilities/resource/zoteroTypeSchemaData.js", "utilities/cachedTypes.js",
  "translate/src/utilities_translate.js", "translate/src/debug.js", "translate/src/http.js",
  "translate/src/translator.js", "translate/src/translators.js", "translate/src/repo.js",
  "translate/src/translation/translate.js", "translate/src/translation/sandboxManager.js",
  "translate/src/translation/translate_item.js", "translate/src/tlds.js", "translate/src/proxy.js",
  "translate/src/rdf/init.js", "translate/src/rdf/uri.js", "translate/src/rdf/term.js",
  "translate/src/rdf/identity.js", "translate/src/rdf/n3parser.js", "translate/src/rdf/rdfparser.js",
  "translate/src/rdf/serialize.js",
  // The example's translator store and item saver: translators from Repo,
  // items handed back rather than saved.
  "translate/example/translators.js", "translate/example/translate_item.js",
];

/** `store`: only the translators that state a licence (scripts/licences.mjs). */
export function bundleZotero(root, out, { store = false } = {}) {
  const vendor = join(root, "vendor", "zotero");
  const dir = join(out, "zotero");
  mkdirSync(join(dir, "translators"), { recursive: true });
  const parts = RUNTIME.map((f) => `// ---- ${f}\n${readFileSync(join(vendor, f), "utf8")}\n`);
  parts.push(readFileSync(join(root, "src", "zotero", "csl.js"), "utf8"));
  parts.push(`globalThis.PANGUR_ZOTERO_DATE_FORMATS = ${readFileSync(join(vendor, "utilities", "resource", "dateFormats.json"), "utf8")};\n`);
  parts.push(readFileSync(join(root, "src", "zotero", "host.js"), "utf8"));
  writeFileSync(join(dir, "runtime.js"), parts.join("\n"));
  writeFileSync(join(dir, "sandbox.html"),
    '<!doctype html><html><head><meta charset="utf-8"><script src="runtime.js"></script></head><body></body></html>\n');

  const index = [];
  for (const { code, metadata, licence } of readTranslators(root)) {
    if (store && !licence) continue;
    const file = `${metadata.translatorID}.js`;
    writeFileSync(join(dir, "translators", file), code);
    index.push({ file, metadata });
  }
  writeFileSync(join(dir, "translators", "index.json"), JSON.stringify(index));
  cpSync(join(root, "vendor", "zotero", "translate", "COPYING"), join(dir, "COPYING"));
  return index.length;
}
