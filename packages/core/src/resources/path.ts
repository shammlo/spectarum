/** `"/orders/:orderId/items/:id"` → `"orderId" | "id"`. */
export type PathParamNames<TPath extends string> =
  TPath extends `${string}:${infer Param}/${infer Rest}`
    ? Param | PathParamNames<`/${Rest}`>
    : TPath extends `${string}:${infer Param}`
      ? Param
      : never;

export type PathParamValue = string | number;

/** Values for every `:param` in `TPath`; `{}` when there are none. */
export type PathParams<TPath extends string> = {
  readonly [K in PathParamNames<TPath>]: PathParamValue;
};

const PARAM = /:([A-Za-z_][A-Za-z0-9_]*)/g;

export function pathParamNames(path: string): string[] {
  return [...path.matchAll(PARAM)].map((match) => match[1] as string);
}

/**
 * An endpoint's path under its resource's: `/orders` and `/:id` make `/orders/:id`, and so do
 * `/orders/` and `/:id`, for an API whose every path ends in a slash.
 */
export function joinPath(base: string, path: string): string {
  return path.startsWith("/") ? `${base.replace(/\/+$/, "")}${path}` : `${base}${path}`;
}

/** Fills `:params` (URL-encoded). Throws, naming the missing ones, if any is not given. */
export function fillPath(path: string, params: Readonly<Record<string, PathParamValue>>): string {
  const missing = pathParamNames(path).filter((name) => params[name] === undefined);
  if (missing.length > 0) {
    throw new TypeError(
      `Missing path parameter${missing.length > 1 ? "s" : ""} ${missing.map((m) => `"${m}"`).join(", ")} for "${path}".`,
    );
  }
  return path.replace(PARAM, (_, name: string) => encodeURIComponent(String(params[name])));
}
