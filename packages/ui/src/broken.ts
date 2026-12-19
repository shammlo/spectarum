import type { Constraint, FieldDef, FieldValue } from "./fields.js";
import { isDateKind, isTextKind } from "./fields.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The first constraint written on a field that a value breaks, or `undefined` when it breaks
 * none the spec states. Runners use it to know which error to expect after filling a value.
 */
export function brokenConstraint(def: FieldDef, value: FieldValue): Constraint | undefined {
  if (empty(value)) return def.required ? "required" : undefined;
  if (isTextKind(def.kind) && typeof value === "string") {
    if (def.minLength !== undefined && value.length < def.minLength) return "minLength";
    if (def.maxLength !== undefined && value.length > def.maxLength) return "maxLength";
    if (def.kind === "email" && !EMAIL.test(value)) return "format";
    if (def.kind === "url" && !isUrl(value)) return "format";
    if (def.pattern !== undefined && !fullMatch(def.pattern, value)) return "pattern";
    return undefined;
  }
  if (def.kind === "number" && (typeof value === "number" || typeof value === "string")) {
    const n = Number(value);
    if (def.min !== undefined && n < Number(def.min)) return "min";
    if (def.max !== undefined && n > Number(def.max)) return "max";
    return undefined;
  }
  if (isDateKind(def.kind) && typeof value === "string") {
    // ISO dates, times and date-times compare as text.
    if (def.min !== undefined && value < String(def.min)) return "min";
    if (def.max !== undefined && value > String(def.max)) return "max";
    return undefined;
  }
  if (def.kind === "file") {
    const items = Array.isArray(value) ? value : [value];
    if (def.maxFiles !== undefined && items.length > def.maxFiles) return "maxFiles";
    // Only a File says its type and size here; a path or URL is read when the field is filled.
    const files = items.filter((item): item is File => item instanceof File);
    const { accept, maxSize } = def;
    if (accept && files.some((file) => !accepts(accept, file.type, extensionOf(file.name)))) {
      return "accept";
    }
    if (maxSize !== undefined && files.some((file) => file.size > maxSize)) return "maxSize";
  }
  return undefined;
}

/** Whether an `accept` list takes a file: by media type, wildcard (`image/*`) or extension. */
export function accepts(accept: readonly string[], type: string, extension: string): boolean {
  return accept.some((rule) => {
    const lower = rule.trim().toLowerCase();
    if (lower.startsWith(".")) return lower === extension;
    if (lower.endsWith("/*")) return type.startsWith(lower.slice(0, -1));
    return lower === type;
  });
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot).toLowerCase();
}

function empty(value: FieldValue): boolean {
  return (
    value === undefined ||
    value === null ||
    value === "" ||
    value === false ||
    (Array.isArray(value) && value.length === 0)
  );
}

function isUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function fullMatch(pattern: RegExp, value: string): boolean {
  const flags = pattern.flags.replace(/[gy]/g, "");
  return new RegExp(`^(?:${pattern.source})$`, flags).test(value);
}
