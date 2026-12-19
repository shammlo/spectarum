/** One query parameter's value; `null` and `undefined` are left out. */
export type QueryValue = string | number | boolean | null | undefined;
/** Query parameters by name; a list repeats the name. */
export type Query = Readonly<Record<string, QueryValue | readonly QueryValue[]>>;

/**
 * Joins `baseUrl + prefix + path` and appends `query`. `path` must start with `/`.
 * `undefined` and `null` query values are skipped; arrays repeat the key.
 */
export function buildUrl(baseUrl: string, prefix: string, path: string, query?: Query): string {
  if (!path.startsWith("/")) {
    throw new TypeError(`Request paths must start with "/", got "${path}".`);
  }
  const url = new URL(`${baseUrl}${prefix}${path}`);
  for (const [key, raw] of Object.entries(query ?? {})) {
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values as readonly QueryValue[]) {
      if (value === undefined || value === null) continue;
      url.searchParams.append(key, String(value));
    }
  }
  return url.toString();
}
