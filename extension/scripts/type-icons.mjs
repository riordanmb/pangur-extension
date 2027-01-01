// SPDX-License-Identifier: AGPL-3.0-or-later
// The type marks (src/lib/typeicon.js), drawn from the web app's Phosphor
// glyphs (frontend/src/components/iconGlyphs.generated.ts): the toolbar
// button's glyph-with-Pangur at 16 and 32 pixels, and each glyph alone as an
// SVG for the popup.
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const INK = "#26706f"; // Pangur's teal, readable on a light or a dark toolbar

/** An ES module from source esbuild can read (TypeScript included). */
async function load(entry) {
  const r = await build({ entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "warning" });
  return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString("base64")}`);
}

const svg = (body, size, colour = "currentColor") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="${size}" height="${size}">${body.replaceAll("currentColor", colour)}</svg>`;

const blank = (size) => ({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });

export async function renderTypeIcons(root, out) {
  // Pangur's own mark (frontend/public/pangur-mark.svg), in the glyph's ink.
  const markSource = readFileSync(join(root, "..", "frontend", "public", "pangur-mark.svg"), "utf8");
  const catSvg = (size) => markSource.replaceAll("currentColor", INK)
    .replace("<svg ", `<svg width="${size}" height="${size}" preserveAspectRatio="xMinYMax meet" `);
  const { GLYPHS } = await load(join(root, "..", "frontend", "src", "components", "iconGlyphs.generated.ts"));
  const { ALL_GLYPHS } = await load(join(root, "src", "lib", "typeicon.js"));
  mkdirSync(join(out, "icons", "type"), { recursive: true });
  mkdirSync(join(out, "icons", "glyph"), { recursive: true });
  // The glyph fills the top right; Pangur sits small at the bottom left.
  const LAYOUT = { 32: { glyph: 23, cat: 15, weight: "regular" }, 16: { glyph: 12, cat: 8, weight: "bold" } };
  for (const name of ALL_GLYPHS) {
    const glyph = GLYPHS[name];
    if (!glyph) throw new Error(`No glyph ${name} in iconGlyphs.generated.ts`);
    writeFileSync(join(out, "icons", "glyph", `${name}.svg`), svg(glyph.regular, 16) + "\n");
    for (const [size, l] of Object.entries(LAYOUT).map(([s, l]) => [Number(s), l])) {
      const mark = await sharp(Buffer.from(svg(glyph[l.weight], l.glyph, INK))).png().toBuffer();
      const cat = await sharp(Buffer.from(catSvg(l.cat))).png().toBuffer();
      // The glyph is cut away a pixel round Pangur, so the two never touch.
      const gap = await sharp(Buffer.from(catSvg(l.cat + 2))).png().toBuffer();
      const glyphLayer = await sharp(blank(size)).composite([{ input: mark, left: size - l.glyph, top: 0 }]).png().toBuffer();
      const cut = await sharp(glyphLayer).composite([{ input: gap, left: 0, top: size - l.cat - 2, blend: "dest-out" }]).png().toBuffer();
      await sharp(cut).composite([{ input: cat, left: 0, top: size - l.cat }])
        .png().toFile(join(out, "icons", "type", `${name}-${size}.png`));
    }
  }
  return ALL_GLYPHS.length;
}
