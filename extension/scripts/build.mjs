// Build the extension for Chrome (and Edge, Brave, Arc) and for Firefox from
// one source: bundle the scripts, write each browser's manifest, make the
// icons from Pangur's own, and zip the stores' builds.
//
//   npm run build            → dist/chrome/, dist/firefox/ (to load unpacked)
//                              dist/store/chrome/, dist/store/firefox/ and
//                              their zips, dist/pangur-<browser>-<version>.zip
//   npm run build:store      → the store builds and zips alone
//   npm run build:ios        → ../ios/PangurShare/Resources/PangurShare.js,
//                              the script Safari runs for the iOS share sheet
//                              (committed: the Mac lane does not run npm)
//
// A store build is what anyone may be given. It differs from the unpacked
// one in what it leaves out: a translator that states no licence
// (licences.mjs), fetching an Internet Archive book (src/lib/ia-none.js) and
// the manifest key the store supplies itself.
//
// SPDX-License-Identifier: AGPL-3.0-or-later
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { IOS_SOURCES, iosStrays } from "./ios-sources.mjs";
import { bundleZotero } from "./zotero-bundle.mjs";
import { renderTypeIcons } from "./type-icons.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");
const dist = join(root, "dist");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const logo = join(root, "..", "frontend", "public", "android-chrome-512x512.png");

if (process.argv.includes("--ios")) {
  const out = join(root, "..", "ios", "PangurShare", "Resources");
  mkdirSync(out, { recursive: true });
  const made = await build({
    entryPoints: { PangurShare: join(src, "share-ios.js") }, absWorkingDir: root,
    bundle: true, format: "iife", target: ["safari17"], outdir: out, logLevel: "warning", metafile: true, write: false,
  });
  // The App Store build may hold no AGPL code but Pangur's own (LICENSING.md).
  const strays = iosStrays(made.metafile);
  if (strays.length) {
    console.error(`The iOS script may be built only from ${IOS_SOURCES.join(", ")}.\nIt would take in ${strays.join(", ")}: see LICENSING.md, "The iOS share script".`);
    process.exit(1);
  }
  for (const f of made.outputFiles) writeFileSync(f.path, f.contents);
  console.log("built ../ios/PangurShare/Resources/PangurShare.js");
  process.exit(0);
}

const CHROME_KEY = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA3KCPTfiDVu3kOIItyypblprWyH5VMxRDW8eDgvWRukRychaFoN+ekv/ZxLiecU3bGjQCMWBO09k2cLbmWjzXz3nyNf1oBz003WGfNi9mDregSbDr+D50p3ss3cQBNnV6f3Xk7c3K6ZDWVXMMPxb8faVbDMeutcXU6KWYgCSPbkd7VAzikc61ubOaPFP7BfMQp1x61tzOsN8M5DlnKO8Z8vK6EfNWDLh9cEBXp9b5Lr+x/qL4Vp941tnY6q5e370RLp9quEikH5rvCnkktEH9kiDUcEp3Ge+wo5MqcWEieiTjq3eA2DQTuhCuEhuQowls2vQjblKTygf0ZUQkES5pDQIDAQAB";

// Where the source of this release is published (package.json). Until the
// owner has chosen a place it is a placeholder, and the zips are drafts.
const SOURCE_URL = pkg.sourceUrl;
const draft = /\.invalid(\/|$)/.test(new URL(SOURCE_URL).host + "/");

rmSync(dist, { recursive: true, force: true });

const shapes = {
  // `key` fixes the Chrome-family ID (hagfjeedmomfakamfpapghlgggeaamnh)
  // however the extension is installed: the Mac app's native-messaging host
  // lets only that ID start it (macos/Sources/ShellCore/NativeHost.swift).
  // It is the public half; the private half was never kept, as an unpacked
  // install does not need it. A store build goes without: the store signs
  // with a key of its own, which gives the listing an ID of its own.
  // Chrome runs Zotero's translators in the reader's browser, in a sandboxed
  // page (src/lib/zotero.js); Firefox has no such page.
  chrome: (m, { store }) => ({ ...m, ...(store ? {} : { key: CHROME_KEY }),
    background: { service_worker: "background.js" }, minimum_chrome_version: "116",
    sandbox: { pages: ["zotero/sandbox.html"] },
    // The offscreen page runs the translators' detection as a page loads.
    permissions: [...m.permissions, "offscreen"] }),
  // Firefox asks the reader's consent to these at install, from 140 on; an
  // older one would need a consent screen of the extension's own.
  firefox: (m) => ({
    ...m,
    background: { scripts: ["background.js"] },
    browser_specific_settings: { gecko: { id: "extension@pangur.io", strict_min_version: "140.0",
      data_collection_permissions: { required: ["websiteContent", "browsingActivity", "authenticationInfo"] } } },
  }),
};

// The Archive's book is fetched only by a build the owner loads; the source
// archive of a release does not carry that code at all (source-archive.mjs).
const whole = existsSync(join(src, "lib", "ia-page.js"));
const targets = [
  { dir: "store/chrome", browser: "chrome", store: true },
  { dir: "store/firefox", browser: "firefox", store: true },
];
if (whole && !process.argv.includes("--store")) {
  targets.unshift({ dir: "chrome", browser: "chrome" }, { dir: "firefox", browser: "firefox" });
  // For scripts/live-check.mjs only, never shipped: a test cannot click the
  // toolbar button that grants activeTab, so this build may read any tab.
  if (process.env.PANGUR_EXT_TEST) targets.push({ dir: "test", browser: "chrome", test: true });
}

const noBooks = {
  name: "no-archive-books",
  setup: (b) => b.onResolve({ filter: /\/ia-page\.js$/ }, () => ({ path: join(src, "lib", "ia-none.js") })),
};

for (const target of targets) {
  const { dir, browser, store, test } = target;
  const firefox = browser === "firefox";
  const out = join(dist, dir);
  mkdirSync(join(out, "icons"), { recursive: true });
  const options = {
    bundle: true, format: "iife", target: ["chrome116", "firefox140"], outdir: out, logLevel: "warning",
    define: { __PANGUR_ZOTERO__: String(!firefox), __PANGUR_SOURCE__: JSON.stringify(SOURCE_URL) },
    banner: { js: `/*! Pangur browser extension ${pkg.version}. Copyright Pangur; AGPL-3.0-or-later (LICENSE, NOTICE). Source: ${SOURCE_URL} */` },
    plugins: store ? [noBooks] : [],
  };
  await build({ ...options,
    entryPoints: {
      background: join(src, "background.js"), popup: join(src, "popup.js"), detect: join(src, "detect.js"),
      ...(firefox ? {} : { "zotero-offscreen": join(src, "zotero-offscreen.js") }),
    },
  });
  if (!firefox) console.log(`  ${bundleZotero(root, out, { store })} Zotero translators in dist/${dir}`);
  // A script injected with scripting.executeScript returns its last value.
  await build({ ...options, entryPoints: { extract: join(src, "extract.js") }, footer: { js: "__pangurExtract();" } });
  await build({ ...options, entryPoints: { captions: join(src, "captions-page.js") }, footer: { js: "__pangurCaptions();" } });
  cpSync(join(src, "popup.html"), join(out, "popup.html"));
  cpSync(join(src, "popup.css"), join(out, "popup.css"));
  cpSync(join(root, "LICENSE"), join(out, "LICENSE"));
  cpSync(join(root, "NOTICE"), join(out, "NOTICE"));
  if (!firefox) cpSync(join(src, "zotero-offscreen.html"), join(out, "zotero-offscreen.html"));
  for (const size of [16, 32, 48, 128]) {
    // The stores ask for 96 pixels of picture in the 128, the rest clear.
    const pad = size === 128 ? 16 : 0;
    await sharp(logo).resize(size - 2 * pad, size - 2 * pad)
      .extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png().toFile(join(out, "icons", `icon-${size}.png`));
  }
  await renderTypeIcons(root, out);
  const manifest = shapes[browser]({ ...JSON.parse(readFileSync(join(src, "manifest.json"), "utf8")), version: pkg.version }, target);
  if (test) manifest.host_permissions = [...manifest.host_permissions, "<all_urls>"];
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  if (test) {
    await build({ ...options, entryPoints: { "zotero-check": join(src, "zotero-check.js") }, target: ["chrome116"] });
    writeFileSync(join(out, "zotero-check.html"), '<!doctype html><meta charset="utf-8"><script src="zotero-check.js"></script>\n');
    console.log("built dist/test (for the live check; not for release)");
    continue;
  }
  if (!store) { console.log(`built dist/${dir} (to load unpacked)`); continue; }
  const zip = `pangur-${browser}-${pkg.version}${draft ? "-draft" : ""}.zip`;
  execFileSync("zip", ["-qrX", join(dist, zip), "."], { cwd: out });
  console.log(`built dist/${dir} and dist/${zip}`);
}
if (draft) console.log(`\nDrafts, not for upload: ${SOURCE_URL} is a placeholder. Set sourceUrl in package.json once the source is published.`);
