import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { CliError, causeOf, firstLine } from "../io.js";

/** A JSON object of the document: a schema, an operation, a parameter. */
export type Json = Readonly<Record<string, unknown>>;

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export type Method = (typeof METHODS)[number];

/** One request the document describes. */
export interface Endpoint {
  readonly method: Method;
  /** With `{param}` in it, as the document has it: `/orders/{orderId}`. */
  readonly path: string;
  readonly deprecated: boolean;
  /** Its query parameters: name and schema. */
  readonly query: readonly { readonly name: string; readonly schema: Json }[];
  readonly body?: {
    readonly schema: Json;
    readonly kind: "json" | "multipart" | "other";
  };
  /** The body of its first 2xx response, when that is JSON. */
  readonly response?: Json;
  /** What it may answer: a status (`"200"`, `"4XX"`, `"default"`) and its JSON body's schema. */
  readonly answers: readonly { readonly status: string; readonly schema?: Json }[];
  /** The parameters a request must fill in: the path's, and the query's required ones. */
  readonly needs: readonly Parameter[];
}

export interface Parameter {
  readonly name: string;
  readonly in: "path" | "query";
  /** A value the document gives: an example, a default, or an enum's first. */
  readonly example?: string | number | boolean;
}

export interface Document {
  readonly title: string;
  /** The first server's own path, `/api/v1`, or empty. */
  readonly base: string;
  readonly endpoints: readonly Endpoint[];
  /** Follows `$ref`s; an unknown or outside one gives `{}`, any value. */
  resolve(schema: unknown): Json;
}

export const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads an OpenAPI 3 document, JSON or YAML, from a file or an http(s) address. */
export async function readDocument(source: string, path: string): Promise<Document> {
  const remote = /^https?:\/\//.test(source);
  const text = remote ? await download(source) : readFile(source, path);
  let document: unknown;
  try {
    document = /^\s*\{/.test(text) ? JSON.parse(text) : parse(text);
  } catch (error) {
    throw new CliError(`${source} is not JSON or YAML: ${firstLine(error)}`);
  }
  if (!isObject(document)) throw new CliError(`${source} is not an OpenAPI document.`);
  if (typeof document.swagger === "string") {
    throw new CliError(
      `${source} is Swagger ${document.swagger}, the format before OpenAPI 3. Convert it first: npx swagger2openapi ${source} --outfile openapi.json`,
    );
  }
  if (typeof document.openapi !== "string" || !document.openapi.startsWith("3.")) {
    throw new CliError(`${source} is not an OpenAPI 3 document: it has no \`openapi: 3.x\`.`);
  }
  return new OpenApi(document);
}

function readFile(source: string, path: string): string {
  if (!existsSync(path)) throw new CliError(`${source}: no such file.`, 2);
  return readFileSync(path, "utf8");
}

async function download(url: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    throw new CliError(`${url} does not answer: ${causeOf(error)}`);
  }
  if (!response.ok) {
    throw new CliError(
      `${url} answers ${response.status}.${response.status === 401 || response.status === 403 ? " Download it signed in, and give the file." : ""}`,
    );
  }
  return response.text();
}

class OpenApi implements Document {
  readonly title: string;
  readonly base: string;
  readonly endpoints: readonly Endpoint[];
  readonly #document: Json;

  constructor(document: Json) {
    this.#document = document;
    this.title = String((document.info as Json | undefined)?.title || "The document");
    this.base = serverPath(document.servers);
    this.endpoints = [...this.#read()];
  }

  resolve(schema: unknown): Json {
    let current = schema;
    for (let hops = 0; hops < 50; hops++) {
      if (!isObject(current)) return {};
      if (typeof current.$ref !== "string") return current;
      const { $ref, ...beside } = current;
      const target = this.#at($ref);
      // OpenAPI 3.1 allows keywords beside a `$ref`: `{ $ref, description, nullable }`.
      current =
        isObject(target) && Object.keys(beside).length > 0 ? { ...target, ...beside } : target;
    }
    return {};
  }

  #at(ref: string): unknown {
    if (!ref.startsWith("#/")) return undefined;
    let current: unknown = this.#document;
    for (const part of ref.slice(2).split("/")) {
      const key = decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~");
      current = isObject(current) || Array.isArray(current) ? (current as Json)[key] : undefined;
    }
    return current;
  }

  *#read(): Generator<Endpoint> {
    const paths = isObject(this.#document.paths) ? this.#document.paths : {};
    for (const [path, value] of Object.entries(paths)) {
      const item = this.resolve(value);
      for (const method of METHODS) {
        const operation = item[method.toLowerCase()];
        if (!isObject(operation)) continue;
        const body = this.#body(operation.requestBody);
        const response = this.#response(operation.responses);
        yield {
          method,
          path,
          deprecated: operation.deprecated === true,
          query: this.#query([item.parameters, operation.parameters]),
          answers: this.#answers(operation.responses),
          needs: this.#needs([item.parameters, operation.parameters]),
          ...(body && { body }),
          ...(response && { response }),
        };
      }
    }
  }

  #query(lists: readonly unknown[]) {
    const found = new Map<string, Json>();
    for (const parameter of lists.flatMap((list) => (Array.isArray(list) ? list : []))) {
      const { in: where, name, schema } = this.resolve(parameter);
      if (where === "query" && typeof name === "string") found.set(name, this.resolve(schema));
    }
    return [...found].map(([name, schema]) => ({ name, schema }));
  }

  #needs(lists: readonly unknown[]): readonly Parameter[] {
    const found = new Map<string, Parameter>();
    for (const parameter of lists.flatMap((list) => (Array.isArray(list) ? list : []))) {
      const { in: where, name, required, schema, example, examples } = this.resolve(parameter);
      if (typeof name !== "string") continue;
      if (where !== "path" && !(where === "query" && required === true)) continue;
      const own = this.resolve(schema);
      const named = isObject(examples) ? this.resolve(Object.values(examples)[0]).value : undefined;
      const value = [example, named, own.example, own.default, (own.enum as unknown[])?.[0]].find(
        (each) => ["string", "number", "boolean"].includes(typeof each),
      ) as string | undefined;
      found.set(`${where} ${name}`, {
        name,
        in: where,
        ...(value !== undefined && { example: value }),
      });
    }
    return [...found.values()];
  }

  #answers(value: unknown): Endpoint["answers"] {
    return Object.entries(isObject(value) ? value : {}).map(([status, response]) => {
      const schema = jsonOf(this.resolve(response).content);
      return { status, ...(schema && { schema }) };
    });
  }

  #body(value: unknown): Endpoint["body"] {
    const content = this.resolve(value).content;
    const json = jsonOf(content);
    if (json) return { schema: json, kind: "json" };
    if (!isObject(content)) return undefined;
    const form = content["multipart/form-data"];
    if (isObject(form) && isObject(form.schema)) return { schema: form.schema, kind: "multipart" };
    return Object.keys(content).length > 0 ? { schema: {}, kind: "other" } : undefined;
  }

  #response(value: unknown): Json | undefined {
    if (!isObject(value)) return undefined;
    const status = Object.keys(value)
      .filter((key) => /^2(\d\d|XX)$/i.test(key))
      .sort()[0];
    return status === undefined ? undefined : jsonOf(this.resolve(value[status]).content);
  }
}

/** The schema of a JSON body, `application/json` or a kind of it: `application/hal+json`. */
function jsonOf(content: unknown): Json | undefined {
  if (!isObject(content)) return undefined;
  const type = Object.keys(content).find((key) =>
    /^(application\/([\w.-]+\+)?json|\*\/\*)\b/.test(key),
  );
  const media = type === undefined ? undefined : content[type];
  return isObject(media) && isObject(media.schema) ? media.schema : undefined;
}

/** `https://api.example.com/api/v1` → `/api/v1`. A server with variables says nothing sure. */
function serverPath(servers: unknown): string {
  const url = Array.isArray(servers) && isObject(servers[0]) ? servers[0].url : undefined;
  if (typeof url !== "string") return "";
  const path = url.replace(/^https?:\/\/[^/]*/, "").replace(/\/+$/, "");
  return path.startsWith("/") && !path.includes("{") ? path : "";
}
