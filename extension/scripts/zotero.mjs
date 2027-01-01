// Fetch Zotero's translation runtime at the commits zotero.lock.json pins,
// into vendor/zotero/<name>/. Already there at that commit, nothing happens;
// nor when a release's source archive brought it (its COMMIT file names it).
//
//   npm run zotero
//
// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "zotero.lock.json"), "utf8"));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

for (const [name, { repo, commit }] of Object.entries(lock)) {
  if (name === "_") continue;
  const dir = join(root, "vendor", "zotero", name);
  const archived = join(dir, "COMMIT");
  if (existsSync(archived) && readFileSync(archived, "utf8").trim() === commit) continue;
  if (existsSync(join(dir, ".git")) && git(dir, "rev-parse", "HEAD") === commit) continue;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "fetch", "-q", "--depth", "1", repo, commit);
  git(dir, "checkout", "-q", "FETCH_HEAD");
  console.log(`fetched ${name} at ${commit.slice(0, 8)}`);
}
