// Publishes every package under packages/ whose version is not on npm yet: `pnpm release` runs
// it after `pnpm build`. Each package is packed with `pnpm pack`, which turns `workspace:` ranges
// into versions, and the tarball is published with npm.
//
// - In the release workflow (`pnpm release:stage`), each version is staged with `npm stage
//   publish`: npm signs in through trusted publishing (the job's GitHub OIDC token, no npm
//   token), and the version waits until a maintainer approves it with 2FA (`npm stage approve`,
//   or on npmjs.com). Nothing reaches npm without that approval. Every version gets a
//   provenance statement.
// - On a maintainer's machine (`pnpm release`), after `npm login`, npm asks for the account's
//   2FA code and publishes at once.
//
// Each published package gets a git tag, `@spectarum/core@0.1.0`, and a "New tag:" line, which
// changesets/action reads to push the tags and make the GitHub releases. The tags are lightweight,
// so a git config that signs tags doesn't open an editor for each one.
//
// npm may hold a new version for a few minutes (staged publishing) before it shows on the
// registry. Run this again only once every version shows: until then it looks unpublished.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
// Stage each version for a maintainer to approve, instead of publishing it.
const stage = process.argv.includes("--stage");
const out = mkdtempSync(join(tmpdir(), "spectarum-publish-"));

// pnpm passes its own settings to scripts as npm_config_* variables; npm warns about each one.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !/^npm_config_(verify_deps_before_run|npm_globalconfig|_jsr_registry)$/i.test(key),
  ),
);

const run = (command, args, cwd, quiet = false) =>
  execFileSync(command, args, {
    cwd,
    env,
    stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
  });

/** Whether npm already has this version. A package npm has never seen has none. */
function published(name, version) {
  try {
    run("npm", ["view", `${name}@${version}`, "version"], root, true);
    return true;
  } catch {
    return false;
  }
}

let count = 0;
for (const dir of readdirSync(join(root, "packages"))) {
  const cwd = join(root, "packages", dir);
  const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  if (pkg.private) continue;
  const id = `${pkg.name}@${pkg.version}`;
  if (published(pkg.name, pkg.version)) {
    console.log(`${id} is already on npm.`);
    continue;
  }
  const before = new Set(readdirSync(out));
  run("pnpm", ["pack", "--pack-destination", out], cwd, true);
  const tarball = readdirSync(out).find((file) => !before.has(file));
  if (!tarball) throw new Error(`pnpm pack made no tarball for ${id}.`);
  const publish = stage ? ["stage", "publish"] : ["publish"];
  run("npm", [...publish, join(out, tarball), "--access", "public"], root);
  run("git", ["-c", "tag.gpgSign=false", "tag", id], root);
  console.log(`New tag: ${id}`);
  count++;
}
if (count === 0) console.log("Nothing to publish.");
else if (stage) {
  console.log(
    `Staged ${count} package(s). Approve each with 2FA to publish it: on npmjs.com, or \`npm stage list\` then \`npm stage approve <stage-id>\`. Until then npm does not show it, so approve or reject before running this again.`,
  );
} else console.log(`Published ${count} package(s).`);
