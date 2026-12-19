import { isPlainObject } from "./case.js";

/**
 * How nested fields are named in a multipart body:
 * - `dot`: `address.city`, `items.0.name`, and a list of plain values or files as the same key
 *   repeated, `tags=a&tags=b` (Django REST Framework)
 * - `brackets`: `address[city]`, `items[0][name]`, `tags[]=a&tags[]=b` (Rails, Laravel, PHP, `qs`)
 */
export type FormNotation = "dot" | "brackets";

/** True when `value` holds a file (`File` or `Blob`) anywhere, so it cannot be sent as JSON. */
export function hasFile(value: unknown): boolean {
  if (value instanceof Blob) return true;
  if (Array.isArray(value)) return value.some(hasFile);
  if (isPlainObject(value)) return Object.values(value).some(hasFile);
  return false;
}

/**
 * A multipart body from an object: nested fields are flattened (`notation`), files are sent as
 * files, `null` and `undefined` are left out, and other values are sent as text (booleans as
 * `true`/`false`, dates as ISO 8601). Empty strings are sent as they are, so a blank-field case
 * really sends a blank field.
 */
export function toFormData(value: unknown, notation: FormNotation = "dot"): FormData {
  if (!isPlainObject(value)) {
    throw new TypeError("A multipart body must be an object of fields.");
  }
  const form = new FormData();
  const add = (name: string, node: unknown): void => {
    if (node === null || node === undefined) return;
    if (node instanceof Blob) {
      form.append(name, node, node instanceof File ? node.name : "blob");
    } else if (Array.isArray(node)) {
      // Objects need an index to keep their fields together; plain values and files do not.
      const indexed = node.some((item) => isPlainObject(item) || Array.isArray(item));
      for (const [index, item] of node.entries()) {
        const key = indexed
          ? notation === "dot"
            ? `${name}.${index}`
            : `${name}[${index}]`
          : notation === "dot"
            ? name
            : `${name}[]`;
        add(key, item);
      }
    } else if (isPlainObject(node)) {
      for (const [key, child] of Object.entries(node)) {
        add(notation === "dot" ? `${name}.${key}` : `${name}[${key}]`, child);
      }
    } else {
      form.append(name, node instanceof Date ? node.toISOString() : String(node));
    }
  };
  for (const [key, child] of Object.entries(value)) add(key, child);
  return form;
}

/** One field of a sent multipart body, for reports and cURL. */
export type SentFormField =
  | { readonly name: string; readonly value: string }
  | {
      readonly name: string;
      readonly file: { readonly name: string; readonly type: string; readonly size: number };
    };

/** The fields of a form, with text values passed through `redact`, which also gets the name. */
export function formFields(
  form: FormData,
  redact: (text: string, name: string) => string,
): SentFormField[] {
  return [...form.entries()].map(([name, value]) =>
    typeof value === "string"
      ? { name, value: redact(value, name) }
      : { name, file: { name: value.name, type: value.type, size: value.size } },
  );
}

/** `name=Lamp, image=@spectarum-1a2b3c.png (image/png, 67 bytes)` */
export function describeForm(fields: readonly SentFormField[]): string {
  const parts = fields.map((field) =>
    "file" in field
      ? `${field.name}=@${field.file.name} (${field.file.type || "application/octet-stream"}, ${field.file.size} bytes)`
      : `${field.name}=${JSON.stringify(field.value)}`,
  );
  return `multipart: ${parts.join(", ")}`;
}
