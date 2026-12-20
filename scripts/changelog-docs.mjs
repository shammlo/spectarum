// Writes the docs' changelog page, docs/changelog.mdx, from the packages' CHANGELOG.md files, which
// `changeset version` writes, and the docs site's own changes, in docs/CHANGES.md. One <Update> per version, newest first: each change once, with the
// packages it is in. `pnpm version:packages` runs it after `changeset version`; `pnpm lint` runs it with
// --check and fails when the page differs, so the docs never miss a release.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const check = process.argv.includes("--check");
const root = new URL("..", import.meta.url).pathname;
const out = join(root, "docs", "changelog.mdx");

/** `{ version: { "Minor Changes": Map(text → [package names]) } }`, read from every changelog. */
const versions = new Map();
for (const dir of readdirSync(join(root, "packages")).sort()) {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(root, "packages", dir, "package.json"), "utf8"));
  } catch {
    continue;
  }
  if (pkg.private) continue;
  let text;
  try {
    text = readFileSync(join(root, "packages", dir, "CHANGELOG.md"), "utf8");
  } catch {
    continue;
  }
  let version;
  let kind;
  let entry;
  const finish = () => {
    if (!entry || !version || !kind) return;
    const body = entry.join(" ").trim();
    entry = undefined;
    // The dependency lines say only that a package moved with another: the other's entry says why.
    if (body === "" || body.startsWith("Updated dependencies")) return;
    const kinds = versions.get(version) ?? new Map();
    versions.set(version, kinds);
    const entries = kinds.get(kind) ?? new Map();
    kinds.set(kind, entries);
    entries.set(body, [...(entries.get(body) ?? []), pkg.name]);
  };
  for (const line of text.split("\n")) {
    const heading = /^## (\d+\.\d+\.\d+\S*)\s*$/.exec(line);
    const section = /^### (.+?)\s*$/.exec(line);
    if (heading) {
      finish();
      version = heading[1];
      kind = undefined;
    } else if (section) {
      finish();
      kind = section[1];
    } else if (/^- /.test(line)) {
      finish();
      entry = [line.slice(2)];
    } else if (entry && /^ {2}\S/.test(line)) {
      // A list under the entry (the dependencies it moved with) is not part of the text.
      if (/^ {2}- /.test(line)) continue;
      entry.push(line.trim());
    } else if (line.trim() === "") {
      finish();
    }
  }
  finish();
}

// The docs site's own changes, written by hand in docs/CHANGES.md: `- New: …` or `- Fixed: …`
// under the release they ship with.
const DOCS_KINDS = { New: "Minor Changes", Fixed: "Patch Changes", Breaking: "Major Changes" };
let docsVersion;
for (const line of readFileSync(join(root, "docs", "CHANGES.md"), "utf8").split("\n")) {
  const heading = /^## (\d+\.\d+\.\d+\S*)\s*$/.exec(line);
  if (heading) {
    docsVersion = heading[1];
    continue;
  }
  const entry = /^- (New|Fixed|Breaking): (.+)$/.exec(line);
  if (!entry || !docsVersion) {
    if (/^- /.test(line)) {
      throw new Error(
        `docs/CHANGES.md: "${line}" needs a release heading above it and New:, Fixed: or Breaking:.`,
      );
    }
    continue;
  }
  const kinds = versions.get(docsVersion) ?? new Map();
  versions.set(docsVersion, kinds);
  const kind = DOCS_KINDS[entry[1]];
  const entries = kinds.get(kind) ?? new Map();
  kinds.set(kind, entries);
  const body = entry[2].replace(/^./, (c) => c.toUpperCase());
  entries.set(body, [...(entries.get(body) ?? []), "docs"]);
}

/**
 * MDX reads `{` and `<` as code: escape them outside `code spans`. Links to the docs site are full
 * URLs in the changelogs, so they work on npm and GitHub; here they become the site's own paths,
 * which `mint broken-links` checks.
 */
function mdx(text) {
  return text
    .split(/(`[^`]*`)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/[{}<>]/g, (c) => `\\${c}`)
            .replaceAll("](https://spectarum.shamlo.dev/", "](/"),
    )
    .join("");
}

const semver = (v) => v.split(/[.-]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part));
const newestFirst = [...versions.keys()].sort((a, b) => {
  const [x, y] = [semver(a), semver(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i];
  return 0;
});
const ORDER = ["Major Changes", "Minor Changes", "Patch Changes"];
const TITLES = { "Major Changes": "Breaking", "Minor Changes": "New", "Patch Changes": "Fixed" };

const blocks = newestFirst.map((version) => {
  const kinds = versions.get(version);
  const names = [
    ...new Set([...kinds.values()].flatMap((entries) => [...entries.values()].flat())),
  ];
  const sections = [...kinds.keys()]
    .sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
    .map((kind) => {
      const items = [...kinds.get(kind)].map(
        ([body, packages]) =>
          `- ${mdx(body)} <span className="changelog-packages">${packages.map((name) => name.replace("@spectarum/", "")).join(", ")}</span>`,
      );
      return `**${TITLES[kind] ?? kind}**\n\n${items.join("\n")}`;
    });
  return `<Update label="${version}" description="${names.join(", ")}">\n\n${sections.join("\n\n")}\n\n</Update>`;
});

const page = `---
title: "Changelog"
icon: "history"
description: "What changed in each release of the Spectarum packages."
---

{/* Written by scripts/changelog-docs.mjs from each package's CHANGELOG.md, by \`pnpm version:packages\`. Do not edit. */}

Each release lists what changed and, after each change, the packages it is in (or \`docs\`, for
this site). Every package also has its own \`CHANGELOG.md\`, on npm and in the repository. Until 1.0, a minor release (0.2.0) can
change APIs; read its **New** entries before upgrading.

${blocks.join("\n\n")}
`;

if (check) {
  let current = "";
  try {
    current = readFileSync(out, "utf8");
  } catch {}
  if (current !== page) {
    console.error("docs/changelog.mdx is out of date: run `node scripts/changelog-docs.mjs`.");
    process.exit(1);
  }
  console.log(`Changelog: ${newestFirst.length} releases match the packages' changelogs.`);
} else {
  writeFileSync(out, page);
  console.log(`Changelog: ${newestFirst.length} releases written to docs/changelog.mdx.`);
}
