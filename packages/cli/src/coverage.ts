import { isAbsolute, resolve } from "node:path";
import type { PlanNode, PlatformConfig } from "@spectarum/core";
import { keysOf, pickPlatform } from "./import.js";
import { CliError, count, firstLine, type Io, painter } from "./io.js";
import { suitesOf } from "./list.js";
import { readDocument } from "./openapi/document.js";
import { afterPrefix, shapeOf } from "./openapi/plan.js";
import { type CoreInternal, Project } from "./project.js";

export interface CoverageOptions {
  /** The OpenAPI document: a file, or an http(s) address. */
  readonly source: string;
  readonly platform?: string | undefined;
  readonly config?: string | undefined;
  readonly resources?: string | undefined;
  /** Requests to leave out: `GET /health`, `/auth/*`. */
  readonly ignore: readonly string[];
  /** Fail below this many percent. */
  readonly min?: string | undefined;
  /** List what is tested too. */
  readonly all: boolean;
  readonly json: boolean;
}

/**
 * - `tested`: a case shows it works.
 * - `refusals`: only requests it must refuse are sent.
 * - `untested`: no suite sends it.
 */
type Status = "tested" | "refusals" | "untested";

interface Line {
  readonly method: string;
  readonly path: string;
  readonly status: Status;
  /** A resource has it, and no suite tests it: `patch: false`, or a skipped suite. */
  readonly described: boolean;
}

/** Compares an API's document with what the suites test: `spectarum coverage`. */
export async function coverage(io: Io, options: CoverageOptions): Promise<number> {
  const min = percent(options.min);
  const ignored = options.ignore.map(matcher);
  const project = new Project(io.cwd);
  const { internal, node } = await project.core();
  node.loadEnv({ cwd: project.root, target: io.env });
  const config = await project.config(project.configFile(options.config));
  const platform = pickPlatform(Object.keys(config.platforms), options.platform);
  const { prefix } = keysOf(config.platforms[platform] as PlatformConfig, (name) => name);

  const path = isAbsolute(options.source) ? options.source : resolve(project.root, options.source);
  const document = await readDocument(options.source, path);
  const suites = await testedBySuites(project, platform, internal);
  const described = await inResources(project, platform, internal, options.resources);

  const matched = new Set<string>();
  const lines: Line[] = [];
  const left = { deprecated: 0, ignored: 0 };
  for (const { method, path: written, deprecated } of document.endpoints) {
    const shown = afterPrefix(written, document.base, prefix);
    // A resource's path may hold what the config leaves out: the server's own path.
    const keys = [...new Set([shown, written, `${document.base}${written}`])].map((each) =>
      keyOf(method, each),
    );
    for (const key of keys) matched.add(key);
    if (deprecated) {
      left.deprecated++;
      continue;
    }
    if (ignored.some((matches) => matches(method, shown))) {
      left.ignored++;
      continue;
    }
    const found = keys.map((key) => suites.requests.get(key)?.status);
    lines.push({
      method,
      path: shown,
      status: found.includes("tested") ? "tested" : (found.find(Boolean) ?? "untested"),
      described: keys.some((key) => described.has(key)),
    });
  }
  const unknown = [...suites.requests.entries()]
    .filter(([key]) => !matched.has(key))
    .map(([, { request }]) => request);

  const tested = lines.filter(({ status }) => status === "tested").length;
  // Rounded down: 99.6% is not all of it.
  const share = lines.length === 0 ? 100 : Math.floor((tested / lines.length) * 100);
  const ok = suites.failed.length === 0 && share >= min;
  if (options.json) {
    io.out(
      JSON.stringify(
        { ok, percent: share, tested, total: lines.length, requests: lines, unknown, ...left },
        null,
        2,
      ),
    );
  } else print(io, document.title, { lines, unknown, left, tested, share }, options.all);

  const { red } = painter(io.color);
  for (const { file, error } of suites.failed) io.err(red(`${file} could not be read: ${error}`));
  if (share < min) io.err(red(`${share}% is below --min ${min}.`));
  return ok ? 0 : 1;
}

const keyOf = (method: string, path: string) => `${method} ${shapeOf(path)}`;

interface Tested {
  readonly requests: ReadonlyMap<string, { readonly request: string; readonly status: Status }>;
  readonly failed: readonly { readonly file: string; readonly error: string }[];
}

/** What the exported suites send, on this platform. A skipped suite sends nothing. */
async function testedBySuites(
  project: Project,
  platform: string,
  internal: CoreInternal,
): Promise<Tested> {
  const files = project.suiteFiles([]);
  if (files.length === 0) {
    throw new CliError(`No suites found: no file ending in .suite.ts in ${project.root}.`);
  }
  const requests = new Map<string, { request: string; status: Status }>();
  const failed: { file: string; error: string }[] = [];
  const visit = (node: PlanNode): void => {
    if (node.skip) return;
    const request = internal.requestOf(node);
    if (request?.platform === platform) {
      const cases = internal.planCases(node).filter(({ status }) => status === "run");
      const key = keyOf(request.method, request.path);
      if (cases.length > 0 && requests.get(key)?.status !== "tested") {
        requests.set(key, {
          request: `${request.method} ${request.path}`,
          status: cases.some(({ tags }) => tags.includes("happy")) ? "tested" : "refusals",
        });
      }
    }
    if (internal.isSuite(node)) for (const child of node.children) visit(child);
  };
  for (const path of files) {
    try {
      for (const root of suitesOf(await project.load(path), internal)) visit(root);
    } catch (error) {
      failed.push({ file: project.show(path), error: firstLine(error) });
    }
  }
  return { requests, failed };
}

/** What the resources say the API has, tested or not. A project may have no one file of them. */
async function inResources(
  project: Project,
  platform: string,
  internal: CoreInternal,
  given: string | undefined,
): Promise<ReadonlySet<string>> {
  let file: string;
  try {
    file = project.resourcesFile(given);
  } catch (error) {
    if (given !== undefined) throw error;
    return new Set();
  }
  const resources = Object.values(await project.resources(file, internal.isResource));
  return new Set(
    resources
      .filter((resource) => resource.platform === platform)
      .flatMap((resource) =>
        internal.operationsOf(resource).map((operation) => {
          const { method, path } = internal.endpointOf(resource, operation);
          return keyOf(method, internal.joinPath(resource.path, path));
        }),
      ),
  );
}

interface Report {
  readonly lines: readonly Line[];
  readonly unknown: readonly string[];
  readonly left: { readonly deprecated: number; readonly ignored: number };
  readonly tested: number;
  readonly share: number;
}

function print(
  io: Io,
  title: string,
  { lines, unknown, left, tested, share }: Report,
  all: boolean,
): void {
  const { bold, dim, green, red, yellow } = painter(io.color);
  const section = (heading: string, mark: string, status: Status) => {
    const own = lines.filter((line) => line.status === status);
    if (own.length === 0) return;
    io.out(`${heading}: ${own.length}`);
    for (const { method, path, described } of own) {
      const why =
        status === "untested" && described ? dim("  a resource has it, no suite tests it") : "";
      io.out(`  ${mark} ${method.padEnd(6)} ${path}${why}`);
    }
    io.out("");
  };
  if (all) section("Tested", green("✓"), "tested");
  section("Only what it must refuse is tested", yellow("!"), "refusals");
  section("Not tested", red("✗"), "untested");
  if (unknown.length > 0) {
    io.out(`Tested, but not in the document: ${unknown.length}`);
    // Enough to see a typo or an old document; a whole API's worth hides the rest of the report.
    const shown = all ? unknown : unknown.slice(0, 10);
    for (const request of shown) io.out(`  ${yellow("?")} ${request}`);
    if (shown.length < unknown.length) {
      io.out(dim(`  and ${unknown.length - shown.length} more: --all`));
    }
    io.out("");
  }
  const parts = [
    ...(left.deprecated > 0 ? [`${left.deprecated} deprecated`] : []),
    ...(left.ignored > 0 ? [`${left.ignored} ignored`] : []),
  ];
  io.out(
    `${bold(`${title}: ${tested} of ${count(lines.length, "request")} tested (${share}%)`)}${parts.length > 0 ? dim(`, ${parts.join(" and ")} left out`) : ""}`,
  );
}

function percent(text: string | undefined): number {
  if (text === undefined) return 0;
  const value = Number(text.replace(/%$/, ""));
  if (text.trim() === "" || !(value >= 0 && value <= 100)) {
    throw new CliError(`--min ${text}: give a number from 0 to 100.`, 2);
  }
  return value;
}

/** `GET /health` or `/auth/*`: `*` is anything, and without a method, every one. */
export function matcher(pattern: string): (method: string, path: string) => boolean {
  const [, method, path] = /^(?:([A-Za-z]+)\s+)?(\/\S*)$/.exec(pattern.trim()) ?? [];
  if (path === undefined) {
    throw new CliError(`--ignore ${pattern}: write it as "GET /health" or "/auth/*".`, 2);
  }
  const expression = shapeOf(path)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  const matches = new RegExp(`^${expression}$`);
  return (sent, at) =>
    (method === undefined || method.toUpperCase() === sent) && matches.test(shapeOf(at));
}
