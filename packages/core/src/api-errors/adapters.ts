import { isPlainObject } from "../http/case.js";
import { fieldIssue } from "./classify.js";
import type { ErrorAdapter, FieldIssue, ParsedError } from "./types.js";

type Parsed = ParsedError | undefined;

const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const join = (base: string, key: string | number) => (base === "" ? String(key) : `${base}.${key}`);

/**
 * Django REST Framework: field trees such as `{ "name": ["This field is required."] }`,
 * nested objects and lists (`{ "items": [{}, { "quantity": ["…"] }] }`),
 * `non_field_errors`, and `{ "detail": "…", "code": "…" }`. Error items may also be
 * `{ "message", "code" }` objects, as produced by common DRF exception handlers.
 */
export const drfErrors: ErrorAdapter = {
  name: "drf",
  parse({ body }): Parsed {
    if (!isPlainObject(body)) {
      // A bare list of messages: `["Invalid input."]`.
      if (
        Array.isArray(body) &&
        body.length > 0 &&
        body.every((item) => typeof item === "string")
      ) {
        return { fields: body.map((message) => fieldIssue("", message)) };
      }
      return undefined;
    }
    const detail = str(body.detail);
    const keys = Object.keys(body);
    if (detail !== undefined && keys.every((key) => key === "detail" || key === "code")) {
      const code = str(body.code);
      return { message: detail, ...(code !== undefined && { code }), fields: [] };
    }

    const fields: FieldIssue[] = [];
    const walk = (node: unknown, path: string): boolean => {
      if (Array.isArray(node)) {
        if (node.every((item) => typeof item === "string" || isMessageObject(item))) {
          for (const item of node) {
            const issuePath = path === "non_field_errors" ? "" : path;
            if (typeof item === "string") fields.push(fieldIssue(issuePath, item));
            else fields.push(fieldIssue(issuePath, item.message, item.code));
          }
          return true;
        }
        return node.every((item, index) => walk(item, join(path, index)));
      }
      if (isPlainObject(node)) {
        return Object.entries(node).every(([key, child]) => walk(child, join(path, key)));
      }
      // DRF always sends lists of messages; anything else is another format.
      return false;
    };
    if (keys.length === 0 || !walk(body, "")) return undefined;
    return { fields };
  },
};

function isMessageObject(value: unknown): value is { message: string; code?: string } {
  return (
    isPlainObject(value) &&
    typeof value.message === "string" &&
    (value.code === undefined || typeof value.code === "string")
  );
}

/**
 * RFC 9457 / 7807 problem details. Field errors are read from the common extensions:
 * `errors: [{ pointer | field | name | path, detail | message, code }]` and
 * `invalid-params: [{ name, reason }]`.
 */
export const problemErrors: ErrorAdapter = {
  name: "problem+json",
  parse({ body, headers }): Parsed {
    if (!isPlainObject(body)) return undefined;
    const declared = /application\/problem\+json/i.test(headers["content-type"] ?? "");
    const shaped = typeof body.title === "string" || typeof body.type === "string";
    if (!declared && !(shaped && typeof body.status === "number")) return undefined;

    const fields: FieldIssue[] = [];
    const lists = [body.errors, body["invalid-params"], body.invalidParams, body.violations];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!isPlainObject(item)) continue;
        const message =
          str(item.detail) ?? str(item.message) ?? str(item.reason) ?? str(item.title) ?? "";
        const pointer = str(item.pointer) ?? str(item.jsonPointer);
        const path = pointer
          ? fromPointer(pointer)
          : (str(item.field) ?? str(item.name) ?? str(item.path) ?? str(item.propertyPath) ?? "");
        fields.push(fieldIssue(path, message, str(item.code) ?? str(item.type)));
      }
    }
    const message = str(body.detail) ?? str(body.title);
    const code = str(body.code) ?? lastSegment(str(body.type));
    return {
      ...(message !== undefined && { message }),
      ...(code !== undefined && { code }),
      fields,
    };
  },
};

/**
 * Common hand-rolled shapes: `{ message, errors: { field: ["…"] } }` (Laravel, Rails),
 * `{ errors: [{ field, message, code }] }`, `{ error: "…" }` and
 * `{ error: { message, code } }`.
 */
export const genericErrors: ErrorAdapter = {
  name: "generic",
  parse({ body }): Parsed {
    if (typeof body === "string")
      return body.trim() ? { message: body.trim(), fields: [] } : undefined;
    if (!isPlainObject(body)) return undefined;
    const nested = isPlainObject(body.error) ? body.error : undefined;
    const message =
      str(body.message) ?? str(body.error) ?? str(nested?.message) ?? str(body.detail);
    const code = str(body.code) ?? str(nested?.code);
    const fields: FieldIssue[] = [];

    const errors = body.errors ?? nested?.errors ?? nested?.details;
    if (isPlainObject(errors)) {
      for (const [field, value] of Object.entries(errors)) {
        const messages = Array.isArray(value) ? value : [value];
        for (const item of messages) {
          if (typeof item === "string") fields.push(fieldIssue(field, item));
          else if (isPlainObject(item) && typeof item.message === "string") {
            fields.push(fieldIssue(field, item.message, str(item.code) ?? str(item.type)));
          }
        }
      }
    } else if (Array.isArray(errors)) {
      for (const item of errors) {
        if (typeof item === "string") {
          fields.push(fieldIssue("", item));
          continue;
        }
        if (!isPlainObject(item)) continue;
        const path = Array.isArray(item.path)
          ? item.path.join(".")
          : (str(item.field) ?? str(item.path) ?? str(item.param) ?? str(item.property) ?? "");
        const text = str(item.message) ?? str(item.msg) ?? str(item.detail) ?? "";
        fields.push(fieldIssue(path, text, str(item.code) ?? str(item.type) ?? str(item.rule)));
      }
    }

    if (message === undefined && code === undefined && fields.length === 0) return undefined;
    return {
      ...(message !== undefined && { message }),
      ...(code !== undefined && { code }),
      fields,
    };
  },
};

/** JSON Pointer (`/items/0/quantity`, `#/name`) → dotted path (`items.0.quantity`). */
export function fromPointer(pointer: string): string {
  return pointer
    .replace(/^#/, "")
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"))
    .join(".");
}

function lastSegment(type: string | undefined): string | undefined {
  if (!type || type === "about:blank") return undefined;
  return type.split(/[/#]/).filter(Boolean).at(-1);
}
