// Publishes every package under packages/ whose version is not on npm yet: `pnpm release` runs
// it after `pnpm build`. Each package is packed with `pnpm pack`, which turns `workspace:` ranges
// into versions, and the tarball is published with npm.
//
// - In the release workflow, npm signs in through trusted publishing (the job's GitHub OIDC
//   token): no npm token, and every version gets a provenance statement.
// - On a maintainer's machine, after `npm login`, npm asks for the account's 2FA code.
//
// Each published package gets a git tag, `@spectarum/core@0.1.0`, and a "New tag:" line, which
// changesets/action reads to push the tags and make the GitHub releases.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const out = mkdtempSync(join(tmpdir(), "spectarum-publish-"));

const run = (command, args, cwd, pipe = false) =>
  execFileSync(command, args, {
    cwd,
    stdio: pipe ? ["ignore", "pipe", "inherit"] : "inherit",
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
  run("npm", ["publish", join(out, tarball), "--access", "public"], root);
  run("git", ["tag", id], root);
  console.log(`New tag: ${id}`);
  count++;
}
console.log(count === 0 ? "Nothing to publish." : `Published ${count} package(s).`);
