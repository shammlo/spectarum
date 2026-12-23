// The public API of every published package, one report per entry point in its `exports`, in
// `packages/<name>/api/`. `pnpm api` writes them; `pnpm api:check` (CI) fails when the built
// packages differ from the committed reports, so a change to the public API shows in the pull
// request's diff instead of slipping through. Run `pnpm build` first: the reports read `dist`.
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Extractor, ExtractorConfig } from "@microsoft/api-extractor";

const check = process.argv.includes("--check");
const root = new URL("..", import.meta.url).pathname;
const packages = join(root, "packages");
const failures = [];
let count = 0;

// Entries api-extractor cannot read, and what to report instead: `@spectarum/data/zod` exports a
// namespace that re-exports all of Zod, so its report is what it adds to Zod.
const REPORTED_AS = { "@spectarum/data/zod": "dist/zod/own.d.ts" };

for (const dir of readdirSync(packages).sort()) {
  const folder = join(packages, dir);
  const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  // A private one too: a package held back from npm is still checked, ready for its release.
  for (const [subpath, target] of Object.entries(manifest.exports ?? {})) {
    if (typeof target !== "object" || !target.types) continue;
    // `./internal` entries are plumbing between Spectarum's own packages, not public API.
    if (subpath === "./internal" || subpath.startsWith("./internal/")) continue;
    const entry = join(folder, REPORTED_AS[`${manifest.name}${subpath.slice(1)}`] ?? target.types);
    if (!existsSync(entry)) {
      failures.push(
        `${manifest.name}${subpath.slice(1)}: ${target.types} is missing; run pnpm build`,
      );
      continue;
    }
    const name = subpath === "." ? "index" : subpath.slice(2).replaceAll("/", "-");
    const reportFolder = join(folder, "api");
    mkdirSync(reportFolder, { recursive: true });
    const config = ExtractorConfig.prepare({
      configObject: {
        projectFolder: folder,
        mainEntryPointFilePath: entry,
        compiler: {
          overrideTsconfig: {
            compilerOptions: {
              module: "nodenext",
              moduleResolution: "nodenext",
              target: "es2023",
              lib: ["es2023", "dom"],
              strict: true,
              skipLibCheck: true,
            },
          },
        },
        apiReport: {
          enabled: true,
          reportFileName: `${name}.api.md`,
          reportFolder,
          reportTempFolder: join(root, "node_modules", ".cache", "api-report", dir),
        },
        // The model the reference pages are written from (scripts/api-docs.mjs).
        docModel: {
          enabled: true,
          apiJsonFilePath: join(
            root,
            "node_modules",
            ".cache",
            "api-model",
            `${dir}-${name}.api.json`,
          ),
        },
        dtsRollup: { enabled: false },
        tsdocMetadata: { enabled: false },
        messages: {
          compilerMessageReporting: { default: { logLevel: "warning" } },
          // Kept in the report itself (e.g. a type used but not exported), not printed.
          extractorMessageReporting: { default: { logLevel: "none", addToApiReportFile: true } },
          tsdocMessageReporting: { default: { logLevel: "none" } },
        },
      },
      configObjectFullPath: undefined,
      packageJsonFullPath: join(folder, "package.json"),
    });
    const result = Extractor.invoke(config, { localBuild: !check, messageCallback: quiet });
    count++;
    const label = `${manifest.name}${subpath.slice(1)}`;
    if (check && result.apiReportChanged) {
      failures.push(`${label}: differs from packages/${dir}/api/${name}.api.md`);
    } else if (!result.succeeded) failures.push(`${label}: analysis failed`);
  }
}

/** api-extractor's own chatter, and its report hints (this script says what to run instead). */
function quiet(message) {
  const hint = message.messageId?.startsWith("console-api-report");
  if (!hint && (message.logLevel === "error" || message.logLevel === "warning")) return;
  message.handled = true;
}

if (failures.length > 0) {
  console.error(`Public API reports:\n  ${failures.join("\n  ")}`);
  if (check)
    console.error("If the change is meant, run `pnpm build && pnpm api` and commit the reports.");
  process.exit(1);
}
console.log(`Public API: ${count} entry points ${check ? "match their reports" : "reported"}.`);
