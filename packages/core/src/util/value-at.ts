/**
 * The value at a dotted path such as `data.results`, or `undefined` when any step is missing.
 * A key that itself holds a dot (`{ "data.results": [] }`) is found first, as written.
 */
export function valueAt(body: unknown, path: string): unknown {
  if (isObject(body) && Object.hasOwn(body, path)) return body[path];
  return path
    .split(".")
    .reduce<unknown>((node, key) => (isObject(node) ? node[key] : undefined), body);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
