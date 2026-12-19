/** How object keys are rewritten between the wire format and your tests. */
export type KeyCase = "camel" | "snake" | "preserve";

/** `created_at` → `createdAt`. Leading underscores and non-word keys are kept as they are. */
export function toCamelCase(key: string): string {
  return key.replace(/(?<=[a-zA-Z0-9])_+([a-zA-Z0-9])/g, (_, char: string) => char.toUpperCase());
}

/** `createdAt` → `created_at`, `imageURL` → `image_url`. */
export function toSnakeCase(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();
}

/**
 * Rewrites the keys of plain objects, deeply, through arrays. Values are never touched,
 * and anything that is not a plain object or array (dates, files, class instances) is
 * returned as is.
 */
export function transformKeys(value: unknown, keyCase: KeyCase): unknown {
  if (keyCase === "preserve") return value;
  const rename = keyCase === "camel" ? toCamelCase : toSnakeCase;
  const visit = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(visit);
    if (!isPlainObject(node)) return node;
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) out[rename(key)] = visit(child);
    return out;
  };
  return visit(value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
