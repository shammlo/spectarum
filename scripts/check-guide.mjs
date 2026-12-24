// Keeps the guides' code true to the examples CI runs. A code block names its file in its title
// (```ts spectarum.config.ts), which Mintlify shows above the block:
// - docs/getting-started.mdx shows whole files of examples/quickstart: each block must equal its
//   file, whose first line is the same name as a comment (`// spectarum.config.ts`).
// - the QA walkthrough's pages (docs/qa-walkthrough*), docs/web/example.mdx, docs/web/react-example.mdx,
//   docs/web/first-table.mdx, docs/web/getting-started.mdx and docs/web/forms.mdx show excerpts
//   of examples/demo-qa and examples/demo-web, docs/mobile/getting-started.mdx of
//   examples/mobile-first-test, docs/mobile/flutter-example.mdx of examples/demo-mobile-flutter, and the other pages
//   of docs/mobile listed below of examples/demo-mobile-rn: each line of a block must appear in its file, in
//   order. Comments, blank lines and doc comments are not compared, and an import on one line
//   passes when the file imports those names, so a block can explain itself and leave parts of
//   the file out.
// Only the pages listed below are checked. On any other page, a block's title only names the file
// the reader would write.
import { readFileSync } from "node:fs";

const guides = [
  { guide: "docs/getting-started.mdx", root: "examples/quickstart/", mode: "whole" },
  { guide: "docs/qa-walkthrough.mdx", root: "examples/demo-qa/", mode: "excerpt" },
  {
    guide: "docs/qa-walkthrough/actions-and-suites.mdx",
    root: "examples/demo-qa/",
    mode: "excerpt",
  },
  { guide: "docs/qa-walkthrough/whole-page.mdx", root: "examples/demo-qa/", mode: "excerpt" },
  {
    guide: "docs/qa-walkthrough/runs-and-failures.mdx",
    root: "examples/demo-qa/",
    mode: "excerpt",
  },
  {
    guide: "docs/qa-walkthrough/own-tests-and-web.mdx",
    root: "examples/demo-qa/",
    mode: "excerpt",
  },
  {
    guide: "docs/qa-walkthrough/customers-and-app.mdx",
    root: "examples/demo-qa/",
    mode: "excerpt",
  },
  { guide: "docs/web/getting-started.mdx", root: "examples/demo-web/", mode: "excerpt" },
  { guide: "docs/web/forms.mdx", root: "examples/demo-web/", mode: "excerpt" },
  { guide: "docs/web/example.mdx", root: "examples/demo-qa/", mode: "excerpt" },
  { guide: "docs/web/react-example.mdx", root: "examples/demo-qa/", mode: "excerpt" },
  { guide: "docs/web/first-table.mdx", root: "examples/demo-qa/", mode: "excerpt" },
  { guide: "docs/api-and-web.mdx", root: "examples/demo-qa/", mode: "excerpt" },
  {
    guide: "docs/mobile/getting-started.mdx",
    root: "examples/mobile-first-test/",
    mode: "excerpt",
  },
  { guide: "docs/mobile/first-list.mdx", root: "examples/demo-mobile-rn/", mode: "excerpt" },
  { guide: "docs/mobile/forms.mdx", root: "examples/demo-mobile-rn/", mode: "excerpt" },
  { guide: "docs/mobile/fields.mdx", root: "examples/demo-mobile-rn/", mode: "excerpt" },
  { guide: "docs/mobile/forms-and-the-api.mdx", root: "examples/demo-mobile-rn/", mode: "excerpt" },
  { guide: "docs/mobile/signing-in.mdx", root: "examples/demo-mobile-rn/", mode: "excerpt" },
  {
    guide: "docs/mobile/lists-and-detail-screens.mdx",
    root: "examples/demo-mobile-rn/",
    mode: "excerpt",
  },
  { guide: "docs/mobile/device-checks.mdx", root: "examples/demo-mobile-rn/", mode: "excerpt" },
  { guide: "docs/mobile/own-tests.mdx", root: "examples/demo-mobile-rn/", mode: "excerpt" },
  {
    guide: "docs/mobile/react-native-example.mdx",
    root: "examples/demo-mobile-rn/",
    mode: "excerpt",
  },
  {
    guide: "docs/mobile/flutter-example.mdx",
    root: "examples/demo-mobile-flutter/",
    mode: "excerpt",
  },
];

/** A line as compared: no comment, no indentation; doc comment lines count as blank. */
function code(line) {
  const text = line.replace(/\/\/.*$/, "").trim();
  return /^(\/\*\*|\*\/|\*( |$))/.test(text) ? "" : text;
}

/** Every name each module is imported under in a file, imports over several lines included. */
function imports(file) {
  const byModule = new Map();
  for (const [, names, from] of file.matchAll(/^import (?:type )?\{([^}]*)\} from "([^"]+)";/gm)) {
    const known = byModule.get(from) ?? new Set();
    for (const name of names.split(",")) if (name.trim()) known.add(name.trim());
    byModule.set(from, known);
  }
  return byModule;
}

const IMPORT = /^import (?:type )?\{([^}]*)\} from "([^"]+)";$/;

function excerptProblems(block, file) {
  const lines = file.split("\n").map(code);
  const imported = imports(file);
  const missing = [];
  let at = 0;
  for (const raw of block.split("\n")) {
    const line = code(raw);
    if (!line) continue;
    // An import on one line passes when the file imports each of its names from that module,
    // on however many lines: a guide shows only the names its excerpt uses.
    const one = IMPORT.exec(line);
    if (one) {
      const known = imported.get(one[2]);
      const names = one[1]
        .split(",")
        .map((n) => n.trim())
        .filter(Boolean);
      if (!known || names.some((n) => !known.has(n))) missing.push(raw.trim());
      continue;
    }
    const found = lines.indexOf(line, at);
    if (found < 0) missing.push(raw.trim());
    else at = found + 1;
  }
  return missing;
}

let failed = false;
for (const { guide, root, mode } of guides) {
  const text = readFileSync(new URL(`../${guide}`, import.meta.url), "utf8");
  // A block may be indented, inside a component such as <Steps> or <Columns>.
  const blocks = [
    ...text.matchAll(/^([ \t]*)```ts ([\w./-]+)(?: \{[\d,-]+\})?\n([\s\S]*?)^\1```/gm),
  ].map(([, indent, path, block]) => [
    block
      .split("\n")
      .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
      .join("\n"),
    path,
  ]);
  const problems = [];
  for (const [block, path] of blocks) {
    let file;
    try {
      file = readFileSync(new URL(`../${root}${path}`, import.meta.url), "utf8");
    } catch {
      problems.push(`${path}: no such file in ${root}`);
      continue;
    }
    if (mode === "whole") {
      const whole = `// ${path}\n${block}`;
      if (file.trimEnd() !== whole.trimEnd()) problems.push(`${path}: differs from the guide`);
    } else {
      const missing = excerptProblems(block, file);
      if (missing.length > 0) {
        problems.push(
          `${path}: not in the file, or out of order:\n      ${missing.join("\n      ")}`,
        );
      }
    }
  }
  if (blocks.length === 0) problems.push("no code blocks found");
  if (problems.length > 0) {
    console.error(`${guide} is out of sync with ${root}:\n  ${problems.join("\n  ")}`);
    failed = true;
  } else {
    const how = mode === "whole" ? "match" : "are excerpts of";
    console.log(`${guide}: ${blocks.length} code blocks ${how} ${root}.`);
  }
}
if (failed) process.exit(1);
