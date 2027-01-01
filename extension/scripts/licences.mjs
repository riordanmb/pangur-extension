// The licence a translator states for itself, as a store build asks it. A
// translator with no licence notice is not ours to give out, so a store
// build and the source archive leave it out (LICENSING.md, "The browser
// extension"). Read from each file as it is built: there is no list to keep.
//
//   node scripts/licences.mjs          → what a store build leaves out
//
// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The comments of a translator's code, its test cases aside: a word like
 *  "copyright" in the code is the page's, not a notice. */
function comments(code) {
  const body = code.split("/** BEGIN TEST CASES **/")[0];
  return (body.match(/\/\*[\s\S]*?\*\/|^[ \t]*\/\/.*$/gm) || []).join("\n")
    .replace(/^[ \t]*(\*|\/\/)+/gm, " ").replace(/\s+/g, " ");
}

/**
 * The SPDX name of the licence `code` states, or "" when it states none that
 * lets it go out with the AGPL: version 3 of the GNU licences, or an earlier
 * version "or any later", and Apache 2.0.
 */
export function licenceOf(code) {
  const said = comments(code);
  const gnu = said.match(/GNU (Affero )?General Public License[^.]{0,120}?version (\d)[^.]{0,120}/i);
  if (gnu) {
    const [notice, affero, version] = gnu;
    const later = /any later version/i.test(notice);
    if (version !== "3" && !later) return "";
    return `${affero ? "AGPL" : "GPL"}-${version}.0-${later ? "or-later" : "only"}`;
  }
  if (/Apache License, Version 2\.0/i.test(said)) return "Apache-2.0";
  return "";
}

/** Every translator in `vendor/zotero/translators`: `{name, code, metadata, licence}`. */
export function readTranslators(root) {
  const dir = join(root, "vendor", "zotero", "translators");
  const out = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".js")).sort()) {
    const code = readFileSync(join(dir, f), "utf8");
    let metadata;
    try { metadata = JSON.parse(code.match(/^\s*(\{[\s\S]*?\n\})/)[1]); } catch { continue; }
    if (!metadata.translatorID) continue;
    out.push({ name: f.replace(/\.js$/, ""), file: f, code, metadata, licence: licenceOf(code) });
  }
  return out;
}

/** What leaving out the unlicensed costs: the translators themselves, and
 *  the kept ones that hand some of their work to one of them. */
export function leftOut(translators) {
  const out = translators.filter((t) => !t.licence);
  const uses = translators.filter((t) => t.licence)
    .map((t) => ({ name: t.name, uses: out.filter((o) => t.code.split("/** BEGIN TEST CASES **/")[0].includes(o.metadata.translatorID)).map((o) => o.name) }))
    .filter((t) => t.uses.length);
  return { out, uses };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const all = readTranslators(join(dirname(fileURLToPath(import.meta.url)), ".."));
  const counts = {};
  for (const t of all) counts[t.licence || "none stated"] = (counts[t.licence || "none stated"] || 0) + 1;
  const { out, uses } = leftOut(all);
  console.log(`${all.length} translators: ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(", ")}`);
  // Bit 4 of a translator's type: it reads web pages. The rest read or write files.
  const web = out.filter((t) => t.metadata.translatorType & 4);
  console.log(`\nLeft out of a store build, reading web pages (${web.length}):`);
  for (const t of web) console.log(`  ${t.name} — ${t.metadata.target}`);
  console.log(`\nLeft out, reading files or looking up numbers (${out.length - web.length}):`);
  for (const t of out) if (!web.includes(t)) console.log(`  ${t.name}`);
  console.log(`\nKept, but handing some work to one left out (${uses.length}):`);
  for (const t of uses) console.log(`  ${t.name} → ${t.uses.join(", ")}`);
}
