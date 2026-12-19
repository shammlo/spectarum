import type { Context } from "hono";
import { Hono } from "hono";
import { readJson } from "../auth.ts";
import type { AppEnv } from "../context.ts";
import { ApiError, type FieldError, validationError } from "../errors.ts";
import type { Store } from "../store.ts";

const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_IMAGE_BYTES = 1024 * 1024;

/**
 * Reads the multipart upload's image, `field`, with the checks a real API makes: multipart only
 * (415), a file present, an image type, at most 1 MB. Errors are DRF-style, on `field`.
 */
export async function readImage(c: Context<AppEnv>, field: string): Promise<File> {
  const contentType = c.req.header("content-type") ?? "";
  if (!contentType.startsWith("multipart/form-data")) {
    throw new ApiError(415, `Unsupported media type "${contentType}".`, "unsupported_media_type");
  }
  const form = await c.req.formData();
  const file = form.get(field);
  if (!(file instanceof File)) {
    throw validationError([{ path: [field], code: "required", message: "No file was submitted." }]);
  }
  const errors = checkImage(file, field);
  if (errors.length > 0) throw validationError(errors);
  return file;
}

/** The image rules alone, for a form that sends an image beside other fields. */
export function checkImage(file: File, field: string): FieldError[] {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return [
      {
        path: [field],
        code: "invalid",
        message: `Upload a valid image. Allowed types: ${ALLOWED_IMAGE_TYPES.join(", ")}.`,
      },
    ];
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return [{ path: [field], code: "invalid", message: "Image must be 1 MB or smaller." }];
  }
  return [];
}

/**
 * A create or update body: JSON, or multipart form fields with files beside them. Form fields
 * are all text; the validator reads numbers and lists from text, as DRF's parsers do. A file
 * input left empty still sends a part, with no name and no bytes: that counts as no file.
 */
export async function readBody(
  request: Request,
  fileFields: readonly string[] = [],
): Promise<{ input: unknown; files: Record<string, File>; multipart: boolean }> {
  if (!(request.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    return { input: await readJson(request), files: {}, multipart: false };
  }
  const form = await request.formData();
  const input: Record<string, unknown> = {};
  const files: Record<string, File> = {};
  for (const [key, entry] of form) {
    if (fileFields.includes(key)) {
      if (entry instanceof File && (entry.size > 0 || entry.name !== "")) files[key] = entry;
    } else if (typeof entry === "string") {
      input[key] = entry;
    }
  }
  return { input, files, multipart: true };
}

/** Keeps `file` in memory under `/media/<folder>/<id>/<name>` and returns that path. */
export async function saveImage(
  store: Store,
  folder: string,
  id: number,
  file: File,
): Promise<string> {
  // A new upload replaces the record's old one.
  const prefix = `/media/${folder}/${id}/`;
  for (const path of store.media.keys()) if (path.startsWith(prefix)) store.media.delete(path);
  const path = `${prefix}${encodeURIComponent(file.name)}`;
  store.media.set(path, { type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) });
  return path;
}

/** `GET /media/...`: the uploaded images, public as a CDN's would be. */
export const media = new Hono<AppEnv>().get("/*", (c) => {
  const found = c.var.store.media.get(c.req.path);
  if (!found) throw new ApiError(404, "Not found.", "not_found");
  return c.body(found.bytes.slice().buffer, 200, {
    "content-type": found.type,
    "cache-control": "no-cache",
  });
});
