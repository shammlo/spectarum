import { type Random, random as seeded } from "./random.js";

/** The kinds of file a `file` hint can ask for. */
export type FileKind = "image" | "pdf" | "text" | "csv" | "json";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** A one-page PDF with a correct cross-reference table, so strict parsers accept it. */
function pdf(): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

const FILES: Record<FileKind, { type: string; extension: string; bytes: () => Buffer }> = {
  image: { type: "image/png", extension: "png", bytes: () => PNG },
  pdf: { type: "application/pdf", extension: "pdf", bytes: pdf },
  text: { type: "text/plain", extension: "txt", bytes: () => Buffer.from("Spectarum test file\n") },
  csv: {
    type: "text/csv",
    extension: "csv",
    bytes: () => Buffer.from("name,value\nspectarum,1\n"),
  },
  json: {
    type: "application/json",
    extension: "json",
    bytes: () => Buffer.from('{"spectarum":true}\n'),
  },
};

export function isFileKind(kind: string): kind is FileKind {
  return kind in FILES;
}

/**
 * The file to make for a field that accepts `mediaTypes`: one whose bytes match exactly where
 * possible (`image/png`, `application/pdf`, `text/plain`, `text/csv`, `application/json`), else
 * the nearest kind sent under the first accepted type (a PNG as `image/webp`).
 */
export function fileFor(mediaTypes: readonly string[]): { kind: FileKind; type?: string } {
  for (const type of mediaTypes) {
    const exact = (Object.keys(FILES) as FileKind[]).find((kind) => FILES[kind].type === type);
    if (exact) return { kind: exact };
  }
  const [first] = mediaTypes;
  if (first === undefined) return { kind: "text" };
  return { kind: first.startsWith("image/") ? "image" : "text", type: first };
}

/**
 * A small, valid file of `kind`: `image` (PNG), `pdf`, `text`, `csv` or `json`. Its name comes
 * from `random`, so a failing upload can be traced; `type` overrides its media type.
 *
 * @example
 * await api.categories.image({ id, body: { image: makeFile("image") } }); // sent as multipart
 */
export function makeFile(kind: FileKind, random: Random = seeded(kind), type?: string): File {
  const file = FILES[kind];
  const name = `spectarum-${random.int(0, 0xffffff).toString(16).padStart(6, "0")}.${file.extension}`;
  return new File([new Uint8Array(file.bytes())], name, { type: type ?? file.type });
}
