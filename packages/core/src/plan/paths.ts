type AnyRecord = Record<string, unknown>;

/**
 * Dotted paths into a request body, so an invalid case can make one nested field wrong:
 * `data: { "address.city": "" }`, `without: ["address.city"]`, `"items.0.quantity"`.
 * A key without a dot is a top-level field, as before.
 */
export function isPath(key: string): boolean {
  return key.includes(".");
}

function parts(path: string): string[] {
  return path.split(".");
}

function isIndex(part: string): boolean {
  return /^(?:0|[1-9]\d*)$/.test(part);
}

function isContainer(value: unknown): value is AnyRecord | unknown[] {
  return typeof value === "object" && value !== null;
}

/** A shallow copy of a container, so a change never reaches objects shared with other cases. */
function copy(value: AnyRecord | unknown[]): AnyRecord | unknown[] {
  return Array.isArray(value) ? [...value] : { ...value };
}

/** The value at `path`, or `undefined` when any part of it is missing. */
export function getPath(value: unknown, path: string): unknown {
  let current = value;
  for (const part of parts(path)) {
    if (!isContainer(current)) return undefined;
    current = (current as AnyRecord)[part];
  }
  return current;
}

/**
 * `body` with `value` at `path`. Objects on the way are copied, not changed; missing ones are
 * made (an array where the next part is an index).
 */
export function setPath(body: AnyRecord, path: string, value: unknown): AnyRecord {
  const keys = parts(path);
  const root = { ...body };
  let current: AnyRecord | unknown[] = root;
  keys.forEach((key, index) => {
    const container = current as AnyRecord;
    if (index === keys.length - 1) {
      container[key] = value;
      return;
    }
    const next = container[key];
    const nextIsIndex = isIndex(keys[index + 1] as string);
    const child: AnyRecord | unknown[] = isContainer(next) ? copy(next) : nextIsIndex ? [] : {};
    container[key] = child;
    current = child;
  });
  return root;
}

/**
 * `body` without the field at `path` (an array element is taken out, not left as a hole), or
 * `undefined` when the object or array holding it is not in the body: then leaving the field
 * out would change nothing, and the case would test nothing.
 */
export function deletePath(body: AnyRecord, path: string): AnyRecord | undefined {
  const keys = parts(path);
  const last = keys.pop() as string;
  const root = { ...body };
  let current: AnyRecord | unknown[] = root;
  for (const key of keys) {
    const next = (current as AnyRecord)[key];
    if (!isContainer(next)) return undefined;
    const child = copy(next);
    (current as AnyRecord)[key] = child;
    current = child;
  }
  if (Array.isArray(current) && isIndex(last)) current.splice(Number(last), 1);
  else delete (current as AnyRecord)[last];
  return root;
}

/** Splits a case's `data` into top-level fields and dotted paths. */
export function splitFields(fields: AnyRecord): {
  readonly top: AnyRecord;
  readonly paths: readonly (readonly [string, unknown])[];
} {
  const top: AnyRecord = {};
  const paths: [string, unknown][] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (isPath(key)) paths.push([key, value]);
    else top[key] = value;
  }
  return { top, paths };
}

/**
 * Makes a valid body invalid the way a case says: its dotted `data` paths set, then its
 * `without` fields left out. Throws when a nested field to leave out has no parent in the body.
 */
export function applyCase(
  body: AnyRecord,
  paths: readonly (readonly [string, unknown])[],
  without: readonly string[] | undefined,
  title: string,
): AnyRecord {
  let result = { ...body };
  for (const [path, value] of paths) result = setPath(result, path, value);
  for (const field of without ?? []) {
    if (!isPath(field)) {
      delete result[field];
      continue;
    }
    const next = deletePath(result, field);
    if (!next) {
      const parent = field.slice(0, field.lastIndexOf("."));
      throw new TypeError(
        `"${title}": the valid body has no ${parent}, so leaving out ${field} would change nothing. Fill ${parent} in the resource's \`sample\` (or the data source's optional fields), or leave this case out.`,
      );
    }
    result = next;
  }
  return result;
}
