import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { PlatformConfig } from "@spectarum/core";
import { changedLines, Imported, mergeInto } from "./imported.js";
import { importExtension } from "./init.js";
import { CliError, count, type Io, painter } from "./io.js";
import { readDocument } from "./openapi/document.js";
import { type ImportPlan, type PlannedResource, planImport, type Target } from "./openapi/plan.js";
import { Project } from "./project.js";

export interface ImportOptions {
  /** A file, or an http(s) address. */
  readonly source: string;
  readonly platform?: string | undefined;
  readonly config?: string | undefined;
  /** Only these resources, by name or path. */
  readonly only: readonly string[];
  /** Say what would be written, and write nothing. */
  readonly dryRun: boolean;
  /** Bring the files written before up to date with the document. */
  readonly update: boolean;
}

/** Writes resources, actions and suites from an OpenAPI document: `spectarum import`. */
export async function importSpec(io: Io, options: ImportOptions): Promise<number> {
  const project = new Project(io.cwd);
  const { bold, dim, green, yellow } = painter(io.color);
  const { internal, node } = await project.core();
  node.loadEnv({ cwd: project.root, target: io.env });
  const config = await project.config(project.configFile(options.config));
  const platform = pickPlatform(Object.keys(config.platforms), options.platform);
  const folder = project.root;

  const path = isAbsolute(options.source) ? options.source : resolve(folder, options.source);
  const document = await readDocument(options.source, path);
  const plan = planImport(
    document,
    {
      ...keysOf(config.platforms[platform] as PlatformConfig, internal.toCamelCase),
      platform,
      extension: importExtension(folder),
      existing: await existingResources(project, platform, internal.isResource),
    },
    options.only,
    options.update,
  );
  if (plan.resources.length === 0) {
    if (options.only.length > 0) {
      throw new CliError(
        `No resource of ${document.title} is ${options.only.join(" or ")}${plan.known.length > 0 ? `, or the project has it already (${plan.known.join(", ")})` : ""}.`,
      );
    }
    io.out(
      plan.known.length > 0
        ? `The project has every resource of ${document.title} already: ${plan.known.join(", ")}. To bring their files up to date with it, add --update.`
        : `${document.title} has no resources: no collection with records to read, make or change.`,
    );
    return plan.known.length > 0 ? 0 : 1;
  }

  const imported = new Imported(folder);
  const fresh = plan.resources.filter((resource) => !resource.known);
  const files = fresh.flatMap(filesOf);
  const kept = files.map(([name]) => name).filter((name) => existsSync(join(folder, name)));
  if (kept.length > 0) {
    throw new CliError(
      `${kept.join(", ")} ${kept.length === 1 ? "is" : "are"} there already, and would be overwritten: nothing was written. Move ${kept.length === 1 ? "it" : "them"}, or name the resources to import with --resource.`,
    );
  }
  const updates = plan.resources
    .filter((resource) => resource.known)
    .map((resource) => ({ resource, files: refresh(folder, resource, imported, options.source) }));

  const extension = importExtension(folder);
  const resources = fresh;
  const lines = {
    "resources/index.ts": resources.map(
      ({ name, file }) => `export { ${name} } from "./${file}${extension}";\n`,
    ),
    "suites/index.ts": resources.map(
      ({ name, file }) => `export { default as ${name} } from "./${file}.suite${extension}";\n`,
    ),
  };
  if (!options.dryRun) {
    for (const [name, content] of files) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), content);
    }
    for (const [name, added] of Object.entries(lines)) {
      if (added.length > 0) append(join(folder, name), added);
    }
    for (const [name, content] of files) imported.set(name, platform, content);
    for (const { name, code, next } of updates.flatMap((each) => each.files)) {
      if (code !== undefined) writeFileSync(join(folder, name), code);
      if (next !== undefined) imported.set(name, platform, next);
    }
    imported.save();
  }

  io.out(
    bold(
      `${document.title}: ${count(plan.resources.length, "resource")}${options.update ? `, ${resources.length} new` : ""}`,
    ),
  );
  io.out("");
  for (const { name, file, path: at, operations, actions, notes } of resources) {
    io.out(`${green("+")} ${bold(name)} ${dim(`${at}, resources/${file}.ts`)}`);
    io.out(`    ${[...operations, ...actions].join(", ")}`);
    for (const note of notes) io.out(yellow(`    ! ${note}`));
  }
  let changed = false;
  if (options.update) {
    if (fresh.length > 0 && updates.length > 0) io.out("");
    const gone = imported
      .files(platform)
      .filter((name) => name.startsWith("resources/") && !name.endsWith(".actions.ts"))
      .filter((name) => !plan.resources.some(({ file }) => name === `resources/${file}.ts`));
    changed = showUpdates(io, updates, options);
    if (gone.length > 0 && options.only.length === 0) {
      io.out(yellow(`! ${gone.join(", ")}: not in this document any more; left as it was`));
    }
  }
  report(io, { ...plan, resources }, options);
  if (changed && resources.length === 0 && !options.dryRun) {
    io.out(dim("See what changed in your files with git diff, then run the tests."));
  }
  return updates.some((each) => each.files.some(({ conflicts }) => conflicts > 0)) ? 1 : 0;
}

type Outcome = "updated" | "merged" | "conflicts" | "added" | "same" | "deleted" | "own";

interface Refreshed {
  readonly name: string;
  readonly outcome: Outcome;
  readonly conflicts: number;
  /** What the file becomes, when it changes. */
  readonly code?: string;
  /** What the document gives now: what the next update is set against. */
  readonly next?: string;
  /** What the document changed. */
  readonly changed: readonly string[];
}

const filesOf = (resource: PlannedResource): [string, string][] => [
  [`resources/${resource.file}.ts`, resource.resourceCode],
  ...(resource.actionsCode !== undefined
    ? [[`resources/${resource.file}.actions.ts`, resource.actionsCode] as [string, string]]
    : []),
  [`suites/${resource.file}.suite.ts`, resource.suiteCode],
];

/** What each file of a resource becomes, with the document's changes in it and the project's kept. */
function refresh(
  folder: string,
  resource: PlannedResource,
  imported: Imported,
  source: string,
): readonly Refreshed[] {
  return filesOf(resource).map(([name, next]): Refreshed => {
    const path = join(folder, name);
    const base = imported.get(name);
    const mine = existsSync(path) ? readFileSync(path, "utf8") : undefined;
    const none = { name, conflicts: 0, changed: [] };
    if (base === undefined) {
      // A first action is a new file. Any other is somebody's own.
      const adds =
        mine === undefined && imported.get(`resources/${resource.file}.ts`) !== undefined;
      return adds ? { ...none, outcome: "added", code: next, next } : { ...none, outcome: "own" };
    }
    if (mine === undefined) return { ...none, outcome: "deleted" };
    const changed = changedLines(base, next);
    if (changed.length === 0) return { ...none, outcome: "same" };
    const { code, conflicts } = mergeInto(mine, { base, next, source });
    const plain = mine.replaceAll("\r\n", "\n") === base;
    const outcome = conflicts > 0 ? "conflicts" : plain ? "updated" : "merged";
    return { name, outcome, conflicts, code, next, changed };
  });
}

function showUpdates(
  io: Io,
  updates: readonly { resource: PlannedResource; files: readonly Refreshed[] }[],
  { dryRun }: ImportOptions,
): boolean {
  const { bold, dim, green, red, yellow } = painter(io.color);
  const same: string[] = [];
  const own: string[] = [];
  for (const { resource, files } of updates) {
    if (files.every(({ outcome }) => outcome === "own")) own.push(resource.name);
    const shown = files.filter(({ outcome }) => !["same", "deleted", "own"].includes(outcome));
    if (shown.length === 0) {
      if (files.some(({ outcome }) => outcome === "same")) same.push(resource.name);
      continue;
    }
    io.out(`${yellow("~")} ${bold(resource.name)} ${dim(resource.path)}`);
    for (const { name, outcome, conflicts, changed } of shown) {
      const what = {
        added: green("new"),
        updated: green("updated"),
        merged: green("updated, with your changes kept"),
        conflicts: red(
          `${count(conflicts, "conflict")} with your changes${dryRun ? "" : ": look for <<<<<<< in it"}`,
        ),
      }[outcome as "added" | "updated" | "merged" | "conflicts"];
      io.out(`    ${name}: ${what}`);
      for (const line of changed) io.out(dim(`      ${line}`));
    }
  }
  if (same.length > 0) io.out(dim(`Up to date: ${same.join(", ")}`));
  if (own.length > 0) {
    io.out(dim(`Not written by import, so left alone: ${own.join(", ")}`));
  }
  return updates.some(({ files }) => files.some(({ code }) => code !== undefined));
}

function report(io: Io, plan: ImportPlan, { dryRun }: ImportOptions): void {
  const { bold, dim, yellow } = painter(io.color);
  if (plan.known.length > 0) {
    io.out("");
    io.out(dim(`Already in the project: ${plan.known.join(", ")}`));
  }
  if (plan.left.length > 0) {
    io.out("");
    io.out(`Not imported: ${count(plan.left.length, "request")}`);
    for (const { request, reason } of plan.left) io.out(dim(`  ${request}: ${reason}`));
  }
  io.out("");
  if (dryRun) {
    io.out(yellow("Nothing was written: --dry-run."));
    return;
  }
  if (plan.resources.length === 0) return;
  const notes = plan.resources.some((resource) => resource.notes.length > 0);
  const steps = [
    ...(plan.prefix !== undefined
      ? [
          `The API's paths start with ${plan.prefix}: add prefix: ${JSON.stringify(plan.prefix)} to the platform in your config, unless its baseUrl ends with it`,
        ]
      : []),
    ...(plan.unwrap !== undefined
      ? [
          `Records arrive inside "${plan.unwrap}": add response: { unwrap: ${JSON.stringify(plan.unwrap)} } to the platform in your config`,
        ]
      : []),
    ...(notes ? ["Fill in what is marked ! above"] : []),
    "See the tests: npx spectarum list",
    "Read the files over: a document can't say what is unique, or which permission is needed",
  ];
  io.out(bold("Next:"));
  for (const [i, step] of steps.entries()) io.out(`${i + 1}. ${step}`);
}

export function pickPlatform(names: readonly string[], given: string | undefined): string {
  if (given !== undefined) {
    if (names.includes(given)) return given;
    throw new CliError(`--platform ${given}: the config has ${names.join(", ")}.`, 2);
  }
  if (names.length === 1) return names[0] as string;
  throw new CliError(
    `The config has ${count(names.length, "platform")}: say whose document this is with --platform ${names.join(" or --platform ")}.`,
    2,
  );
}

/** What the platform does to paths and keys, read from the config as written. */
export function keysOf(
  platform: PlatformConfig,
  camel: (name: string) => string,
): Pick<Target, "prefix" | "unwrap" | "responseKey" | "bodyKey"> {
  const same = (name: string) => name;
  const { prefix, response, requestKeys } = platform;
  return {
    prefix:
      typeof prefix === "string" ? `/${prefix.replace(/^\/+|\/+$/g, "")}`.replace(/^\/$/, "") : "",
    unwrap: typeof response?.unwrap === "string" ? response.unwrap : undefined,
    responseKey: response?.keys === "camel" ? camel : same,
    bodyKey: requestKeys === "snake" ? camel : same,
  };
}

/** The project's resources on this platform, and the file each is written in. */
async function existingResources(
  project: Project,
  platform: string,
  isResource: (value: unknown) => boolean,
): Promise<Target["existing"]> {
  const index = join(project.root, "resources", "index.ts");
  if (!existsSync(index)) return new Map();
  const code = readFileSync(index, "utf8");
  const resources = await project.resources(index, isResource);
  return new Map(
    Object.entries(resources)
      .filter(([, resource]) => resource.platform === platform)
      .map(([name, { path }]) => {
        const from = new RegExp(`\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*"\\./([^"]+)"`).exec(
          code,
        );
        return [name, { path, file: from?.[1]?.replace(/\.[jt]s$/, "") ?? basename(index, ".ts") }];
      }),
  );
}

/** Adds lines to an index file, made if it is not there. */
function append(path: string, lines: readonly string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const gap = before === "" || before.endsWith("\n") ? "" : "\n";
  writeFileSync(path, `${before}${gap}${lines.join("")}`);
}
