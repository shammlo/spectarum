import { isAbsolute, resolve } from "node:path";
import type { HttpClient, HttpResponse, PlatformConfig } from "@spectarum/core";
import { matcher } from "./coverage.js";
import { keysOf, pickPlatform } from "./import.js";
import { CliError, causeOf, count, firstLine, type Io, painter } from "./io.js";
import { type Difference, differences } from "./openapi/check.js";
import { type Document, type Endpoint, isObject, readDocument } from "./openapi/document.js";
import { afterPrefix } from "./openapi/plan.js";
import { Project } from "./project.js";

export interface CompareOptions {
  /** The OpenAPI document: a file, or an http(s) address. */
  readonly source: string;
  readonly platform?: string | undefined;
  readonly config?: string | undefined;
  /** Requests to leave out: `GET /health`, `/auth/*`. */
  readonly ignore: readonly string[];
  /** Fail for fields the document does not mention too. */
  readonly strict: boolean;
  readonly json: boolean;
}

interface Compared {
  /** With `{param}` in it, as the document has it, after the platform's prefix. */
  readonly path: string;
  readonly status?: number;
  readonly differences: readonly Difference[];
  /** Why nothing could be compared. */
  readonly skipped?: string;
}

/** Compares what an API answers with what its document says: `spectarum compare`. Only reads. */
export async function compare(io: Io, options: CompareOptions): Promise<number> {
  const ignored = options.ignore.map(matcher);
  const project = new Project(io.cwd);
  const { core, node } = await project.core();
  node.loadEnv({ cwd: project.root, target: io.env });
  const given = await project.config(project.configFile(options.config));
  const name = pickPlatform(Object.keys(given.platforms), options.platform);
  const { prefix, unwrap } = keysOf(given.platforms[name] as PlatformConfig, (key) => key);
  const config = core.resolveConfig(given, { env: io.env });
  const platform = config.platforms[name];
  if (!platform) throw new CliError(`--platform ${name}: not in the config.`, 2);

  const path = isAbsolute(options.source) ? options.source : resolve(project.root, options.source);
  const document = await readDocument(options.source, path);
  const http = new core.HttpClient({
    platform,
    redactor: config.redactor,
    transport: node.nodeTransport(),
  });
  try {
    await http.authHeaders();
  } catch (error) {
    throw new CliError(config.redactor.redact(`The sign-in failed: ${firstLine(error)}`));
  }

  const reads: { endpoint: Endpoint; path: string }[] = [];
  const left = { writes: 0, deprecated: 0, ignored: 0 };
  for (const endpoint of document.endpoints) {
    const shown = afterPrefix(endpoint.path, document.base, prefix);
    if (ignored.some((matches) => matches(endpoint.method, shown))) left.ignored++;
    else if (endpoint.deprecated) left.deprecated++;
    else if (endpoint.method !== "GET") left.writes++;
    else reads.push({ endpoint, path: shown });
  }
  // A record's id comes from its collection's list, so the shorter paths go first.
  const depth = (each: string) => each.split("/").length;
  const reader = new Reader(http, document, unwrap);
  const compared: Compared[] = [];
  for (const read of [...reads].sort((a, b) => depth(a.path) - depth(b.path))) {
    const result = await reader.read(read.endpoint, read.path);
    compared.push({
      ...result,
      ...(result.skipped !== undefined && { skipped: config.redactor.redact(result.skipped) }),
    });
  }
  const order = new Map(reads.map(({ path: at }, index) => [at, index]));
  compared.sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0));

  const wrong = compared.filter(({ differences: found }) =>
    found.some(({ extra }) => options.strict || !extra),
  );
  const read = compared.filter(({ skipped }) => skipped === undefined);
  const ok = wrong.length === 0 && read.length > 0;
  if (options.json) {
    io.out(JSON.stringify({ ok, compared: read.length, requests: compared, left }, null, 2));
  } else print(io, document.title, compared, left, options.strict);
  if (read.length === 0) {
    io.err(painter(io.color).red("Nothing was compared, so this says nothing of the document."));
  }
  return ok ? 0 : 1;
}

type Row = Readonly<Record<string, unknown>>;

/** Sends the document's GET requests, and fills their paths in from the lists read before. */
class Reader {
  /** The first rows of each list read, by its path as sent: `/orders/7/notes`. */
  readonly #rows = new Map<string, readonly Row[] | string>();

  constructor(
    readonly http: HttpClient,
    readonly document: Document,
    readonly unwrap: string | undefined,
  ) {}

  async read(endpoint: Endpoint, path: string): Promise<Compared> {
    const filled = this.#fill(endpoint, path);
    if ("missing" in filled) return { path, differences: [], skipped: filled.missing };
    const query = Object.fromEntries(
      endpoint.needs
        .filter((each) => each.in === "query" && each.example !== undefined)
        .map(({ name, example }) => [name, example as string]),
    );
    const unset = endpoint.needs.find((each) => each.in === "query" && each.example === undefined);
    if (unset) {
      return {
        path,
        differences: [],
        skipped: `needs ?${unset.name}=…, and the document gives no example`,
      };
    }
    let response: HttpResponse<unknown>;
    try {
      response = await this.http.get(filled.path, { query, redirect: "none" });
    } catch (error) {
      this.#rows.set(filled.path, "its list could not be read");
      return { path, differences: [], skipped: causeOf(error) };
    }
    const { status, raw } = response;
    this.#rows.set(
      filled.path,
      status < 300 ? rowsOf(raw, this.unwrap) : `its list answers ${status}`,
    );
    return { path, status, differences: this.#compare(endpoint, response) };
  }

  #compare({ answers }: Endpoint, { status, raw }: HttpResponse<unknown>): Difference[] {
    const answer =
      answers.find((each) => each.status === String(status)) ??
      answers.find((each) => each.status.toUpperCase() === `${Math.floor(status / 100)}XX`) ??
      answers.find((each) => each.status === "default");
    if (!answer) {
      const said = answers.map((each) => each.status).join(", ") || "none";
      const why = status === 401 || status === 403 ? ": may these credentials read it?" : "";
      return [{ at: "", what: `answers ${status}; the document has ${said}${why}`, extra: false }];
    }
    if (!answer.schema) return [];
    if (raw === undefined || raw === "") {
      return [{ at: "", what: "has no body; the document says JSON", extra: false }];
    }
    return [...differences(raw, answer.schema, this.document.resolve.bind(this.document))];
  }

  /** `/orders/{id}/notes` → `/orders/7/notes`, with the id of an order the list has. */
  #fill(endpoint: Endpoint, path: string): { path: string } | { missing: string } {
    let filled = "";
    for (const part of path.split("/").slice(1)) {
      const param = /^\{([^}]+)\}$/.exec(part)?.[1];
      if (param === undefined) {
        const inside = /\{([^}]+)\}/.exec(part)?.[1];
        if (inside !== undefined) return { missing: `{${inside}} is only part of ${part}` };
        filled += `/${part}`;
        continue;
      }
      const example = endpoint.needs.find((each) => each.in === "path" && each.name === param);
      const rows = this.#rows.get(filled);
      const value = Array.isArray(rows) ? idOf(rows[0], param) : undefined;
      const id = value ?? example?.example;
      if (id === undefined) {
        const list = filled || "/";
        const why =
          rows === undefined
            ? `no GET ${list} to take one from`
            : typeof rows === "string"
              ? rows
              : rows.length === 0
                ? `${list} has no records`
                : `the records of ${list} have no ${param} or id`;
        return { missing: `needs a value for {${param}}: ${why}` };
      }
      filled += `/${encodeURIComponent(String(id))}`;
    }
    return { path: filled || "/" };
  }
}

/** The records in a list's body: the body itself, where records are wrapped, or its first list. */
function rowsOf(raw: unknown, unwrap: string | undefined): readonly Row[] {
  let body = raw;
  for (const key of unwrap?.split(".") ?? []) {
    if (isObject(body) && key in body) body = body[key];
  }
  const inside = (value: unknown, depth: number): readonly unknown[] | undefined => {
    if (Array.isArray(value)) return value;
    if (!isObject(value) || depth === 0) return undefined;
    for (const each of Object.values(value)) {
      const found = inside(each, depth - 1);
      if (found?.some(isObject)) return found;
    }
    return undefined;
  };
  return (inside(body, 2) ?? []).filter(isObject) as readonly Row[];
}

/** A record's value for a path's parameter: `{productId}` is its `productId`, else its `id`. */
function idOf(row: Row | undefined, param: string): string | number | undefined {
  if (!row) return undefined;
  const plain = (key: string) => key.replaceAll(/[_-]/g, "").toLowerCase();
  // `{category_slug}` is the category's `slug`; `{orderId}` its `id`.
  const last = param.split(/[_-]|(?=[A-Z])/).at(-1) ?? param;
  for (const name of [param, last, "id", "_id", "uuid"]) {
    const key = Object.keys(row).find((each) => plain(each) === plain(name));
    const value = key === undefined ? undefined : row[key];
    if (typeof value === "string" || typeof value === "number") return value;
  }
  return undefined;
}

function print(
  io: Io,
  title: string,
  compared: readonly Compared[],
  left: Readonly<Record<string, number>>,
  strict: boolean,
): void {
  const { bold, dim, green, red, yellow } = painter(io.color);
  for (const { path, differences: found, skipped } of compared) {
    const wrong = found.some(({ extra }) => strict || !extra);
    const mark = skipped !== undefined ? dim("-") : wrong ? red("✗") : green("✓");
    io.out(`${mark} GET ${path}${skipped !== undefined ? dim(`  not compared: ${skipped}`) : ""}`);
    for (const { at, what, extra } of found) {
      if (extra && !strict) continue;
      io.out(red(`    ✗ ${at === "" ? what : `${at} ${what}`}`));
    }
    const extras = strict ? [] : found.filter(({ extra }) => extra).map(({ at }) => at);
    if (extras.length > 0) io.out(yellow(`    ! not in the document: ${extras.join(", ")}`));
  }
  const differ = compared.filter(({ differences: found }) =>
    found.some(({ extra }) => strict || !extra),
  ).length;
  const extras = compared
    .flatMap(({ differences: found }) => found)
    .filter(({ extra }) => extra && !strict).length;
  const read = compared.filter(({ skipped }) => skipped === undefined).length;
  io.out("");
  io.out(
    bold(
      `${title}: ${differ === 0 ? `${count(read, "request")} compared, none differs` : `${differ} of ${count(read, "request")} compared ${differ === 1 ? "differs" : "differ"}`}`,
    ) + (extras > 0 ? `, ${count(extras, "field")} not in the document` : ""),
  );
  const parts = [
    ...(read < compared.length ? [`${compared.length - read} could not be sent`] : []),
    ...(left.writes ? [`${count(left.writes, "write")} never sent`] : []),
    ...(left.deprecated ? [`${left.deprecated} deprecated left out`] : []),
    ...(left.ignored ? [`${left.ignored} ignored`] : []),
  ];
  if (parts.length > 0) io.out(dim(parts.join(", ")));
}
