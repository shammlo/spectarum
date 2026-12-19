import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator } from "@playwright/test";
import type { FieldValue } from "@spectarum/ui";
import type { FillContext } from "./controls.js";
import { FormError, show } from "./locate.js";

export async function setFiles(
  control: Locator,
  value: FieldValue,
  input: boolean,
  context: FillContext,
) {
  const { key, page } = context;
  const items = value === null ? [] : Array.isArray(value) ? value : [value];
  const files = await Promise.all(
    items.map(async (item) => {
      if (item instanceof File) {
        return {
          name: item.name,
          mimeType: item.type,
          buffer: Buffer.from(await item.arrayBuffer()),
        };
      }
      if (item instanceof URL) return fileURLToPath(item);
      if (typeof item === "string") return item;
      throw new FormError(`${key}: a file field takes a File, a path or a URL, got ${show(item)}.`);
    }),
  );
  // Playwright takes paths or in-memory files, not both: read the paths when they are mixed.
  const mixed =
    files.some((item) => typeof item === "string") &&
    files.some((item) => typeof item !== "string");
  const payload = (mixed ? await Promise.all(files.map(toBuffer)) : files) as Parameters<
    Locator["setInputFiles"]
  >[0];
  if (input) {
    await control.setInputFiles(payload);
    return;
  }
  const chooser = page.waitForEvent("filechooser", { timeout: context.timeout });
  chooser.catch(() => undefined); // awaited below; a failed click must not leave it unhandled
  await control.click();
  await (await chooser).setFiles(payload);
}

const MEDIA_TYPES: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
};

type FilePayload = { name: string; mimeType: string; buffer: Buffer };

async function toBuffer(item: string | FilePayload): Promise<FilePayload> {
  if (typeof item !== "string") return item;
  const mimeType = MEDIA_TYPES[extname(item).toLowerCase()] ?? "application/octet-stream";
  return { name: basename(item), mimeType, buffer: await readFile(item) };
}
