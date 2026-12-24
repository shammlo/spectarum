// Writes the reference pages, docs/reference/packages/*.mdx, from the doc comments in the code:
// every export of every public entry point, with its signature, options and what each does.
// `pnpm api` writes them after the API reports; `pnpm api:check` (CI) fails when they differ, so
// the reference always says what the code does. It reads the models scripts/api-report.mjs saves
// in node_modules/.cache/api-model: run that first.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ApiItemKind, ApiModel } from "@microsoft/api-extractor-model";

const check = process.argv.includes("--check");
const root = new URL("..", import.meta.url).pathname;
const models = join(root, "node_modules", ".cache", "api-model");
const out = join(root, "docs", "reference", "packages");

/**
 * The pages: each lists entry points (`<package folder>-<entry>`), optionally only the exports
 * whose source is in some folders (`areas`). `@spectarum/core` has hundreds, so it is split by
 * area, each page holding the functions of its area and the types they take.
 */
const CORE_AREAS = [
  {
    file: "core-config",
    title: "@spectarum/core: config",
    sidebar: "core: config",
    what: "the config, environment values, secrets and the users permission tests sign in as",
    areas: ["config", "secrets", "access"],
    node: true,
  },
  {
    file: "core-http",
    title: "@spectarum/core: HTTP and sign-in",
    sidebar: "core: HTTP and sign-in",
    what: "the HTTP client, sign-in strategies, transports and responses",
    areas: ["http"],
  },
  {
    file: "core-resources",
    title: "@spectarum/core: resources",
    sidebar: "core: resources",
    what: "resources, actions, dependencies, lists and the typed client",
    areas: ["resources"],
  },
  {
    file: "core-suites",
    title: "@spectarum/core: suites and cases",
    sidebar: "core: suites",
    what: "suites, generated and hand-written cases, invalid cases and running them",
    areas: ["plan"],
  },
  {
    file: "core-sessions",
    title: "@spectarum/core: sessions, data and cleanup",
    sidebar: "core: sessions and data",
    what: "sessions and test scopes, the run, generated data and cleanup",
    areas: ["session", "run", "data"],
  },
  {
    file: "core-assertions",
    title: "@spectarum/core: assertions and errors",
    sidebar: "core: assertions",
    what: "assertions, comparing values, and reading the API's error responses",
    areas: ["assert", "api-errors"],
  },
];
/** "config" → "Config". */
function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const PAGES = [
  {
    file: "core",
    title: "@spectarum/core",
    sidebar: "core",
    description: "What @spectarum/core exports, by area, from its doc comments.",
    intro: [
      "Resources, suites, the client, config, sign-in, assertions and cleanup. Its exports are on one page per area, each with the functions of that area and the types they take:",
      "",
      ...CORE_AREAS.map(
        (a) =>
          `- [${capitalize(a.title.replace("@spectarum/core: ", ""))}](/reference/packages/${a.file}): ${a.what}.`,
      ),
    ].join("\n"),
    entries: [],
  },
  ...CORE_AREAS.map((a) => ({
    file: a.file,
    title: a.title,
    sidebar: a.sidebar,
    description: `What @spectarum/core exports for ${a.what}, from its doc comments.`,
    intro: `Part of [@spectarum/core](/reference/packages/core): ${a.what}. An option table lists each key, its type, and what it does; \`?\` marks an optional key.`,
    entries: [
      { model: "core-index", import: "@spectarum/core", areas: a.areas },
      ...(a.node ? [{ model: "core-node", import: "@spectarum/core/node" }] : []),
    ],
  })),
  {
    file: "data",
    title: "@spectarum/data",
    sidebar: "data",
    description:
      "Every export of @spectarum/data and @spectarum/data/zod, from their doc comments.",
    intro:
      "Generated test data, the `password()` and `phone()` builders, and `zod` with typed hints. See [Generated data](/guides/generated-data) for how they fit together.",
    entries: [
      { model: "data-index", import: "@spectarum/data" },
      { model: "data-zod", import: "@spectarum/data/zod" },
    ],
  },
  {
    file: "ui",
    title: "@spectarum/ui",
    sidebar: "ui",
    description:
      "Every export of @spectarum/ui: form, table and detail specs, field builders and their options.",
    intro:
      "Specs for forms, data tables and detail pages, and the field builders. See [Form specs](/web/forms) for how they fit together.",
    entries: [{ model: "ui-index", import: "@spectarum/ui" }],
  },
  {
    file: "playwright",
    title: "@spectarum/playwright",
    sidebar: "playwright",
    description:
      "Every export of @spectarum/playwright and @spectarum/playwright/forms, from their doc comments.",
    intro:
      "The Playwright runner, and the form, table and detail suites with their helpers. See [Playwright](/runners/playwright) and [Form suites](/web/forms-on-playwright).",
    entries: [
      { model: "playwright-index", import: "@spectarum/playwright" },
      { model: "playwright-forms", import: "@spectarum/playwright/forms" },
    ],
  },
  {
    file: "vitest",
    title: "@spectarum/vitest",
    sidebar: "vitest",
    description:
      "Every export of @spectarum/vitest and @spectarum/vitest/config, from their doc comments.",
    intro: "The Vitest runner. See [Vitest](/runners/vitest).",
    entries: [
      { model: "vitest-index", import: "@spectarum/vitest" },
      { model: "vitest-config", import: "@spectarum/vitest/config" },
    ],
  },
  {
    file: "appium",
    title: "@spectarum/appium",
    sidebar: "appium",
    description: "Every export of @spectarum/appium, from its doc comments.",
    intro:
      "Form specs on Android apps through Appium and WebdriverIO: the suite, the form driver and the session. See [Your first mobile test](/mobile/getting-started).",
    entries: [{ model: "appium-index", import: "@spectarum/appium" }],
  },
];

const SECTIONS = [
  [ApiItemKind.Function, "Functions"],
  [ApiItemKind.Class, "Classes"],
  [ApiItemKind.Variable, "Constants"],
  [ApiItemKind.Namespace, "Namespaces"],
  [ApiItemKind.Interface, "Interfaces"],
  [ApiItemKind.TypeAlias, "Types"],
];

/** Longest type shown in full; longer ones (a union of 244 faker names) are cut. */
const MAX_TYPE = 160;
const MAX_ALIAS = 600;

// ---- TSDoc to Markdown -------------------------------------------------------------------------

/** Prose safe for MDX: braces and angle brackets would start an expression or a tag. */
function prose(text) {
  return text.replace(/[{}<>]/g, (c) => `\\${c}`);
}

/** A code span that survives any backticks inside it. */
function code(text) {
  const ticks = text.includes("`") ? "``" : "`";
  const pad = ticks.length > 1 ? " " : "";
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

function render(node) {
  switch (node.kind) {
    case "PlainText":
      return prose(node.text);
    case "CodeSpan":
      return code(node.code);
    case "SoftBreak":
      return " ";
    case "LinkTag":
      return code(
        node.linkText ??
          node.codeDestination?.memberReferences
            .map((r) => r.memberIdentifier?.identifier)
            .join(".") ??
          node.urlDestination ??
          "",
      );
    case "Paragraph":
      return `${node.nodes.map(render).join("").trim()}\n\n`;
    case "FencedCode":
      return `\`\`\`${node.language || "ts"}\n${node.code.trimEnd()}\n\`\`\`\n\n`;
    case "EscapedText":
      return prose(node.decodedText);
    case "ErrorText":
      return prose(node.text);
    case "HtmlStartTag":
    case "HtmlEndTag":
      return "";
    default:
      return node.getChildNodes ? node.getChildNodes().map(render).join("") : "";
  }
}

function section(sectionNode) {
  return sectionNode ? sectionNode.nodes.map(render).join("").trim() : "";
}

/** A doc comment's text on one line, for a table cell. */
function cell(sectionNode) {
  return section(sectionNode).replace(/\n+/g, " ").replace(/\|/g, "\\|");
}

/** The package folder of the entry being rendered (`core`), to read an export's source. */
let currentPackage = "";

/**
 * An example's code as written in the source. api-extractor stores doc comments with each line's
 * indentation collapsed, so the code is looked up in the export's source file, line by line, and
 * taken from there with its indentation. Code not found there is kept as it is.
 */
function asWritten(item, code) {
  const file = item.fileUrlPath && join(root, "packages", currentPackage, item.fileUrlPath);
  if (!file || !existsSync(file)) return code;
  const source = readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.replace(/^\s*\*( |$)/, ""));
  const want = code.split("\n").map((line) => line.trim());
  for (let start = 0; start + want.length <= source.length; start++) {
    if (!want.every((line, i) => source[start + i].trim() === line)) continue;
    const found = source.slice(start, start + want.length);
    const indent = Math.min(
      ...found.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length),
    );
    return found.map((line) => line.slice(indent).trimEnd()).join("\n");
  }
  return code;
}

/** A code block; a first line that names its file (`// tests/api.spec.ts`) becomes its title. */
function fence(lang, code) {
  const named = /^\/\/ ([\w./@-]+\.\w+)\n/.exec(code);
  return named
    ? `\`\`\`${lang} ${named[1]}\n${code.slice(named[0].length)}\n\`\`\``
    : `\`\`\`${lang}\n${code}\n\`\`\``;
}

/** The `@example` blocks: the text after the tag, with its code fenced. */
function examples(item) {
  const blocks = item.tsdocComment?.customBlocks.filter((b) => b.blockTag.tagName === "@example");
  if (!blocks?.length) return "";
  return blocks
    .map((b) => {
      const text = section(b.content);
      // An example written as plain lines (no fence) is code.
      return text.includes("```")
        ? text.replace(/```(\w*)\n([\s\S]*?)\n```/g, (_, lang, body) =>
            fence(lang, asWritten(item, body)),
          )
        : fence("ts", asWritten(item, b.content.nodes.map(plain).join("").trim()));
    })
    .join("\n\n");
}

/**
 * An export's name as users import it. api-extractor renames an export whose name clashes with
 * another symbol of the package (`self` becomes `self_2`); the suffix is not part of the API.
 */
function nameOf(item) {
  return item.displayName.replace(/_\d+$/, "");
}

/** A node's text as written, for code. */
function plain(node) {
  if (node.kind === "PlainText") return node.text;
  if (node.kind === "CodeSpan") return `\`${node.code}\``;
  if (node.kind === "SoftBreak") return "\n";
  if (node.kind === "EscapedText") return node.decodedText;
  if (node.kind === "ErrorText") return node.text;
  if (node.kind === "FencedCode") return node.code;
  if (node.kind === "Paragraph") return `${node.nodes.map(plain).join("")}\n`;
  return node.getChildNodes ? node.getChildNodes().map(plain).join("") : "";
}

// ---- Signatures and types ----------------------------------------------------------------------

function squash(text) {
  return text.replace(/\s+/g, " ").trim();
}

function shortType(text, max = MAX_TYPE) {
  const one = squash(text);
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** The declaration as a user writes the call or reads the type, without `export declare`. */
function declaration(item) {
  const text = item.excerpt.text
    .replace(/^export (declare )?/, "")
    .replace(/\s*\{\s*$/, "")
    .trim();
  // A function declared as a constant (`text: (options?) => TextField`) reads as one.
  return /^\w+: /.test(text) ? `const ${text}` : text;
}

/** Where each exported name is documented: `GenerateOptions` → `/reference/packages/data#generateoptions`. */
const homes = new Map();

/** A type for a table cell, linked to its own entry when it is one exported name. */
function typeCell(text) {
  const short = shortType(text);
  // Only type names: `string` is also a function of @spectarum/data/zod.
  const name = short.replace(/\[\]$/, "");
  const home = /^[A-Z]/.test(name) ? homes.get(name) : undefined;
  const shown = code(short).replace(/\|/g, "\\|");
  return home ? `[${shown}](${home})` : shown;
}

// ---- Items -------------------------------------------------------------------------------------

function summaryOf(item) {
  const summary = section(item.tsdocComment?.summarySection);
  const remarks = section(item.tsdocComment?.remarksBlock?.content);
  const deprecated = item.tsdocComment?.deprecatedBlock
    ? `**Deprecated.** ${section(item.tsdocComment.deprecatedBlock.content)}`
    : "";
  return [deprecated, summary, remarks].filter(Boolean).join("\n\n");
}

function parametersTable(item) {
  const params = item.parameters ?? [];
  // The signature already names them; a table only helps when it says more.
  if (!params.some((p) => p.tsdocParamBlock && section(p.tsdocParamBlock.content))) return "";
  const rows = params.map((p) => {
    const doc = p.tsdocParamBlock ? cell(p.tsdocParamBlock.content) : "";
    return `| ${code(`${p.name}${p.isOptional ? "?" : ""}`)} | ${typeCell(p.parameterTypeExcerpt.text)} | ${doc} |`;
  });
  return ["| Parameter | Type | What it is |", "| --- | --- | --- |", ...rows].join("\n");
}

function returns(item) {
  const block = item.tsdocComment?.returnsBlock;
  const type = item.returnTypeExcerpt?.text;
  if (!type || type.trim() === "void" || !block) return "";
  return `**Returns** ${typeCell(type)}: ${cell(block.content)}`;
}

/** Properties and methods of an interface or class, as one table. */
function membersTable(item) {
  const rows = [];
  for (const m of item.members) {
    const doc = cell(m.tsdocComment?.summarySection);
    if (m.kind === ApiItemKind.Property || m.kind === ApiItemKind.PropertySignature) {
      const name = `${m.isReadonly && m.kind === ApiItemKind.Property ? "" : ""}${m.displayName}${m.isOptional ? "?" : ""}`;
      rows.push(`| ${code(name)} | ${typeCell(m.propertyTypeExcerpt.text)} | ${doc} |`);
    } else if (
      m.kind === ApiItemKind.Method ||
      m.kind === ApiItemKind.MethodSignature ||
      m.kind === ApiItemKind.Constructor ||
      m.kind === ApiItemKind.ConstructSignature ||
      m.kind === ApiItemKind.CallSignature ||
      m.kind === ApiItemKind.IndexSignature
    ) {
      const params = (m.parameters ?? [])
        .map((p) => `${p.name}${p.isOptional ? "?" : ""}`)
        .join(", ");
      const name =
        m.kind === ApiItemKind.Constructor || m.kind === ApiItemKind.ConstructSignature
          ? `new (${params})`
          : m.kind === ApiItemKind.CallSignature
            ? `(${params})`
            : m.kind === ApiItemKind.IndexSignature
              ? `[${params}]`
              : `${m.displayName}${m.isOptional ? "?" : ""}(${params})`;
      const type = m.returnTypeExcerpt?.text ?? "";
      rows.push(`| ${code(name)} | ${type ? typeCell(type) : ""} | ${doc} |`);
    }
  }
  if (rows.length === 0) return "";
  return ["| Member | Type | What it is |", "| --- | --- | --- |", ...rows].join("\n");
}

function heritage(item) {
  const parts = [];
  const list = (types) =>
    types.map((t) => typeCell(t.excerpt.text).replace(/\\\|/g, "|")).join(", ");
  if (item.extendsType) parts.push(`Extends ${list([item.extendsType])}.`);
  if (item.extendsTypes?.length) parts.push(`Extends ${list(item.extendsTypes)}.`);
  if (item.implementsTypes?.length) parts.push(`Implements ${list(item.implementsTypes)}.`);
  return parts.join(" ");
}

function renderItem(item, level = "###") {
  const lines = [`${level} ${nameOf(item)}`, ""];
  const summary = summaryOf(item);
  switch (item.kind) {
    case ApiItemKind.Function: {
      for (const overload of [item]) {
        lines.push("```ts", declaration(overload), "```", "");
      }
      if (summary) lines.push(summary, "");
      const params = parametersTable(item);
      if (params) lines.push(params, "");
      const ret = returns(item);
      if (ret) lines.push(ret, "");
      break;
    }
    case ApiItemKind.TypeAlias: {
      const text = declaration(item);
      const shown = text.length > MAX_ALIAS ? `${squash(text).slice(0, MAX_ALIAS - 1)}…` : text;
      lines.push("```ts", shown, "```", "");
      if (summary) lines.push(summary, "");
      break;
    }
    case ApiItemKind.Variable: {
      lines.push(
        "```ts",
        `const ${nameOf(item)}: ${shortType(item.variableTypeExcerpt.text, MAX_ALIAS)}`,
        "```",
        "",
      );
      if (summary) lines.push(summary, "");
      break;
    }
    case ApiItemKind.Interface:
    case ApiItemKind.Class: {
      if (summary) lines.push(summary, "");
      const inherits = heritage(item);
      if (inherits) lines.push(inherits, "");
      const table = membersTable(item);
      if (table) lines.push(table, "");
      break;
    }
    case ApiItemKind.Namespace: {
      if (summary) lines.push(summary, "");
      const names = item.members.map((m) => code(m.displayName)).join(", ");
      if (names) lines.push(`Holds ${names}.`, "");
      break;
    }
    default:
      if (summary) lines.push(summary, "");
  }
  const example = examples(item);
  if (example) lines.push("**Example**", "", example, "");
  return lines.join("\n");
}

// ---- Pages -------------------------------------------------------------------------------------

/** Whether an export belongs on an entry's page: its source is in one of the entry's `areas`. */
function inEntry(entry, item) {
  if (!entry.areas) return true;
  const area = (item.fileUrlPath ?? "").split("/")[1];
  return entry.areas.includes(area);
}

function loadEntry(model) {
  const path = join(models, `${model}.api.json`);
  if (!existsSync(path)) throw new Error(`${path} is missing: run \`pnpm build && pnpm api\`.`);
  return new ApiModel().loadPackage(path).entryPoints[0];
}

function renderPage(page) {
  const parts = [
    "---",
    `title: "${page.title}"`,
    `sidebarTitle: "${page.sidebar}"`,
    `icon: "package"`,
    `description: "${page.description}"`,
    "---",
    "",
    "{/* Written by scripts/api-docs.mjs from the doc comments in the code. Do not edit: run `pnpm api`. */}",
    "",
    "<Info>",
    `  Generated from the code's doc comments: every export, with its signature and types. To find an option and its default, start with ${page.file === "ui" || page.file === "playwright" ? "[Web options](/web/options)" : "[Options](/reference/options)"}.`,
    "</Info>",
    "",
    page.intro,
    "",
  ];
  for (const entry of page.entries) {
    const ep = loadEntry(entry.model);
    currentPackage = entry.model.split("-")[0];
    if (page.entries.length > 1) parts.push(`## ${code(entry.import)}`, "");
    else parts.push(`Import from ${code(entry.import)}.`, "");
    for (const [kind, label] of SECTIONS) {
      const items = ep.members
        .filter((m) => m.kind === kind && inEntry(entry, m))
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      if (items.length === 0) continue;
      const level = page.entries.length > 1 ? "###" : "##";
      parts.push(`${level} ${label}`, "");
      for (const item of items) parts.push(renderItem(item, `${level}#`));
    }
  }
  return `${parts
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd()}\n`;
}

for (const page of PAGES) {
  for (const entry of page.entries) {
    for (const item of loadEntry(entry.model).members) {
      if (!inEntry(entry, item)) continue;
      if (!homes.has(nameOf(item))) {
        homes.set(nameOf(item), `/reference/packages/${page.file}#${nameOf(item).toLowerCase()}`);
      }
    }
  }
}

// Every export of an entry split by area must be on one of its pages.
const covered = new Map();
for (const page of PAGES) {
  for (const entry of page.entries) {
    if (!entry.areas) continue;
    for (const area of entry.areas) covered.set(`${entry.model}/${area}`, page.file);
  }
}
for (const model of new Set([...covered.keys()].map((key) => key.split("/")[0]))) {
  const lost = loadEntry(model)
    .members.filter((m) => !covered.has(`${model}/${(m.fileUrlPath ?? "").split("/")[1]}`))
    .map((m) => `${m.displayName} (${m.fileUrlPath})`);
  if (lost.length > 0) {
    console.error(
      `On no reference page; add its folder to an area in scripts/api-docs.mjs:\n  ${lost.join("\n  ")}`,
    );
    process.exit(1);
  }
}

mkdirSync(out, { recursive: true });
const stale = [];
for (const page of PAGES) {
  const path = join(out, `${page.file}.mdx`);
  const text = renderPage(page);
  if (check) {
    const current = existsSync(path) ? readFileSync(path, "utf8") : "";
    if (current !== text) stale.push(`docs/reference/packages/${page.file}.mdx`);
  } else writeFileSync(path, text);
}
// Pages this script no longer writes.
const written = new Set(PAGES.map((page) => `${page.file}.mdx`));
for (const file of readdirSync(out)) {
  if (written.has(file)) continue;
  if (check) stale.push(`docs/reference/packages/${file} (no longer written)`);
  else rmSync(join(out, file));
}
if (stale.length > 0) {
  console.error(`The reference is out of date:\n  ${stale.join("\n  ")}`);
  console.error("Run `pnpm build && pnpm api` and commit the pages.");
  process.exit(1);
}
console.log(`Reference: ${PAGES.length} pages ${check ? "match the code" : "written"}.`);
