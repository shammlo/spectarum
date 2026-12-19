// Installs the packages the way a user gets them, from `pnpm pack` tarballs, into a copy of
// examples/quickstart outside the workspace, then typechecks it and runs its suites on both
// runners against the demo API. Catches what the workspace hides: a file missing from `files`,
// a broken `exports` path, a dependency only the monorepo provides, a `workspace:` range left in.
// Each tarball must also carry LICENSE and a README with no repo-relative links. Run
// `pnpm build` first.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const quickstart = join(root, "examples", "quickstart");
const work = mkdtempSync(join(tmpdir(), "spectarum-pack-"));
const tarballs = join(work, "tarballs");
const app = join(work, "app");
const problems = [];
const keep = process.argv.includes("--keep");

const run = (command, args, cwd, env = {}) =>
  execFileSync(command, args, {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
const step = (label) => console.log(`\n▸ ${label}`);

try {
  step("Packing");
  mkdirSync(tarballs);
  const packed = {};
  for (const dir of readdirSync(join(root, "packages")).sort()) {
    const folder = join(root, "packages", dir);
    const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    if (manifest.private) continue;
    const before = new Set(readdirSync(tarballs));
    run("pnpm", ["pack", "--pack-destination", tarballs], folder);
    const file = readdirSync(tarballs).find((name) => !before.has(name));
    packed[manifest.name] = join(tarballs, file);
    inspect(manifest.name, packed[manifest.name]);
    console.log(`  ${file}`);
  }
  if (problems.length > 0) throw new Error("the tarballs are not ready");

  step("Installing into a copy of examples/quickstart");
  cpSync(quickstart, app, {
    recursive: true,
    filter: (source) =>
      !/node_modules|test-results|playwright-report|with-demo-api\.ts$/.test(source),
  });
  const own = JSON.parse(readFileSync(join(quickstart, "package.json"), "utf8")).devDependencies;
  const repo = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).devDependencies;
  const fromRepo = (name) => {
    const version = own[name] ?? repo[name];
    if (!version || version.startsWith("workspace:")) throw new Error(`no version for ${name}`);
    return version;
  };
  writeFileSync(
    join(app, "package.json"),
    `${JSON.stringify(
      {
        name: "spectarum-pack-check",
        private: true,
        type: "module",
        devDependencies: {
          ...Object.fromEntries(
            Object.entries(packed).map(([name, file]) => [name, `file:${file}`]),
          ),
          ...Object.fromEntries(
            ["@playwright/test", "vitest", "zod", "@hono/node-server", "tsx"].map((name) => [
              name,
              fromRepo(name),
            ]),
          ),
          typescript: fromRepo("typescript"),
          "@types/node": fromRepo("@types/node"),
        },
      },
      null,
      2,
    )}\n`,
  );
  // The repo's compiler options, inlined: the copy must not reach back into the workspace.
  const base = JSON.parse(readFileSync(join(root, "tsconfig.base.json"), "utf8"));
  const local = JSON.parse(readFileSync(join(quickstart, "tsconfig.json"), "utf8"));
  writeFileSync(
    join(app, "tsconfig.json"),
    `${JSON.stringify(
      {
        // skipLibCheck off: the packages' own .d.ts files are checked too, as shipped.
        compilerOptions: { ...base.compilerOptions, ...local.compilerOptions, skipLibCheck: false },
        include: local.include
          .filter((path) => path !== "*.ts")
          .concat("spectarum.*.ts", "*.config.ts"),
      },
      null,
      2,
    )}\n`,
  );
  run("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error"], app);

  step("Typechecking as a user");
  run(join(app, "node_modules", ".bin", "tsc"), ["--noEmit", "-p", "."], app);
  console.log("  no errors");

  // with-demo-api.ts stays in the repo: it starts the workspace's demo API (not published) and
  // runs the command given here, in the copy, against it.
  const harness = [
    join(quickstart, "node_modules", ".bin", "tsx"),
    join(quickstart, "with-demo-api.ts"),
  ];
  for (const [label, command] of [
    ["Vitest", [join(app, "node_modules", ".bin", "vitest"), "run"]],
    ["Playwright", [join(app, "node_modules", ".bin", "playwright"), "test"]],
  ]) {
    step(`Running the quickstart on ${label}`);
    const output = run(harness[0], [harness[1], ...command], app, { CI: "1" });
    console.log(
      output
        // biome-ignore lint/suspicious/noControlCharactersInRegex: strips terminal colours
        .replace(/\x1b\[[0-9;]*m/g, "")
        .split("\n")
        .filter((line) => /Tests? +\d|passed|failed|skipped/.test(line))
        .map((line) => `  ${line.trim()}`)
        .join("\n"),
    );
  }
} catch (error) {
  if (problems.length === 0) problems.push(error.stdout ?? error.message);
} finally {
  if (keep) console.log(`\nKept ${work}`);
  else rmSync(work, { recursive: true, force: true });
}

/** What a tarball must hold; problems are collected, not thrown, so one run lists them all. */
function inspect(name, tarball) {
  const files = new Set(
    run("tar", ["-tzf", tarball], root)
      .split("\n")
      .filter(Boolean)
      .map((path) => path.replace(/^package\//, "")),
  );
  const read = (path) => run("tar", ["-xzOf", tarball, `package/${path}`], root);
  for (const required of ["LICENSE", "README.md", "package.json"]) {
    if (!files.has(required)) problems.push(`${name}: ${required} is not in the tarball`);
  }
  const manifest = JSON.parse(read("package.json"));
  if (JSON.stringify(manifest).includes("workspace:")) {
    problems.push(`${name}: a "workspace:" range is left in the packed package.json`);
  }
  for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
    for (const path of typeof target === "string" ? [target] : Object.values(target)) {
      if (!files.has(path.replace(/^\.\//, ""))) {
        problems.push(`${name}: exports["${subpath}"] points at ${path}, not in the tarball`);
      }
    }
  }
  if (files.has("README.md") && /\]\(\.\.?\//.test(read("README.md"))) {
    problems.push(`${name}: README.md has a repo-relative link, which breaks on npm`);
  }
}

if (problems.length > 0) {
  console.error(`\nPack check failed:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log("\nThe packed packages install, typecheck and run.");
