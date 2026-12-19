import { conflict, type FieldError, validationError } from "../errors.ts";
import {
  PRODUCT_STATUSES,
  PRODUCT_TAGS,
  type Product,
  type ProductStatus,
  SALES_CHANNELS,
  type Store,
} from "../store.ts";
import { type ObjectSpec, validateObject } from "../validate.ts";
import { crudRoutes, findById } from "./crud.ts";
import { exportJob } from "./jobs.ts";
import { readBody } from "./media.ts";

const SKU = /^[A-Z0-9][A-Z0-9-]{2,31}$/;

const SPEC: ObjectSpec = {
  name: { type: "string", required: true, maxLength: 150 },
  sku: {
    type: "string",
    required: true,
    pattern: {
      regex: SKU,
      message: "SKU must be 3-32 characters: uppercase letters, digits and hyphens.",
    },
  },
  price: { type: "number", required: true, min: 0 },
  stock: { type: "integer", min: 0, default: 0 },
  status: { type: "string", choices: PRODUCT_STATUSES, default: "draft" },
  category_id: { type: "integer", required: true },
  description: { type: "string", nullable: true, maxLength: 2000 },
  tags: { type: "list", choices: PRODUCT_TAGS, default: [] },
  channels: { type: "list", choices: SALES_CHANNELS, default: [] },
  discount_percent: { type: "integer", min: 0, max: 90, default: 0 },
  reorder_level: { type: "integer", min: 0, nullable: true },
  available_from: { type: "date", nullable: true },
};

/** Unique SKU and an existing category: what a field's rules cannot know. */
function check(store: Store, input: Record<string, unknown>, existing?: Product): FieldError[] {
  const errors: FieldError[] = [];
  if (typeof input.sku === "string") {
    // A product in the trash keeps its SKU: it may come back.
    const taken = [...store.products.values(), ...store.trashedProducts.values()].some(
      (other) => other.id !== existing?.id && other.sku === input.sku,
    );
    if (taken) {
      errors.push({
        path: ["sku"],
        code: "unique",
        message: "product with this sku already exists.",
      });
    }
  }
  if (typeof input.category_id === "number" && !store.categories.has(input.category_id)) {
    errors.push({
      path: ["category_id"],
      code: "does_not_exist",
      message: `Invalid pk "${input.category_id}" - object does not exist.`,
    });
  }
  return errors;
}

export const products = crudRoutes<Product>({
  name: "product",
  sequence: "products",
  table: (store) => store.products,
  trash: (store) => store.trashedProducts,
  spec: SPEC,
  list: {
    search: ["name", "sku"],
    ordering: ["id", "name", "price", "stock", "created_at"],
    filters: {
      status: { type: "string", choices: PRODUCT_STATUSES },
      category_id: { type: "integer" },
    },
    defaultOrdering: "id",
  },
  check,
  beforeDelete(store, product) {
    const ordered = [...store.orders.values()].some((order) =>
      order.items.some((item) => item.product_id === product.id),
    );
    if (ordered) throw conflict("Cannot delete a product that appears in orders.", "protected");
  },
})
  .post("/:id{[0-9]+}/publish", (c) =>
    transition(c.var.store, c.req.param("id"), "draft", "published"),
  )
  .post("/:id{[0-9]+}/archive", (c) =>
    transition(c.var.store, c.req.param("id"), "published", "archived"),
  )
  // A CSV of new products, all or none: a bad row is a 422 naming its line and field.
  .post("/import", async (c) => {
    const store = c.var.store;
    const { files } = await readBody(c.req.raw, ["file"]);
    const rows = parseCsv(await readCsv(files.file));
    const errors: FieldError[] = [];
    const made: Record<string, unknown>[] = [];
    const skus = new Set<string>();
    rows.forEach((row, index) => {
      const category = [...store.categories.values()].find(
        (one) => one.name.toLowerCase() === (row.category ?? "").trim().toLowerCase(),
      );
      const input: Record<string, unknown> = {
        ...row,
        category_id: category?.id ?? -1,
      };
      // An empty cell is a value left out: a default, or "required".
      for (const key of Object.keys(input)) if (input[key] === "") delete input[key];
      const { value, errors: found } = validateObject(input, SPEC, { basePath: ["rows", index] });
      const more = check(store, value).map((error) => ({
        ...error,
        path: ["rows", index, ...error.path],
      }));
      if (typeof value.sku === "string") {
        if (skus.has(value.sku)) {
          more.push({
            path: ["rows", index, "sku"],
            code: "unique",
            message: "This SKU is in the file twice.",
          });
        }
        skus.add(value.sku);
      }
      // The file names a category; the error is on that column, not on category_id.
      for (const error of [...found, ...more]) {
        if (error.path.at(-1) === "category_id") {
          errors.push({
            ...error,
            path: ["rows", index, "category"],
            message: row.category?.trim()
              ? `No category named "${row.category.trim()}".`
              : "This field is required.",
          });
        } else {
          errors.push(error);
        }
      }
      made.push(value);
    });
    if (rows.length === 0) {
      errors.push({
        path: ["file"],
        code: "empty",
        message: "The file has no rows under its header.",
      });
    }
    if (errors.length > 0) throw validationError(errors);
    const at = store.timestamp();
    const created = made.map((value) => {
      const product = {
        ...value,
        id: store.nextId("products"),
        created_at: at,
        updated_at: at,
      } as Product;
      store.products.set(product.id, product);
      return product;
    });
    return c.json({ data: { created: created.length, ids: created.map((p) => p.id) } }, 201);
  })
  // Starts a CSV export: 202 and a job to poll at `Location`, done a moment later.
  .post("/export", (c) => {
    const store = c.var.store;
    const header = ["id", "name", "sku", "price", "stock", "status", "category", "tags"];
    const lines = [...store.products.values()].map((product) =>
      [
        product.id,
        product.name,
        product.sku,
        product.price,
        product.stock,
        product.status,
        store.categories.get(product.category_id)?.name ?? "",
        product.tags.join(","),
      ]
        .map(csvCell)
        .join(","),
    );
    const job = exportJob(store, c.var.user.id, {
      name: "products.csv",
      type: "text/csv; charset=utf-8",
      body: `${[header.join(","), ...lines].join("\n")}\n`,
    });
    return c.json({ data: job }, 202, { location: `/api/v1/jobs/${job.id}` });
  });

function transition(store: Store, rawId: string, from: ProductStatus, to: ProductStatus): Response {
  const product = findById(store.products, rawId);
  if (product.status !== from) {
    throw conflict(
      `Cannot move a ${product.status} product to ${to}; it must be ${from}.`,
      "invalid_state",
    );
  }
  product.status = to;
  product.updated_at = store.timestamp();
  return Response.json({ data: product });
}

async function readCsv(file: File | undefined): Promise<string> {
  if (!file) {
    throw validationError([
      { path: ["file"], code: "required", message: "No file was submitted." },
    ]);
  }
  if (!/\.csv$/i.test(file.name) && !file.type.includes("csv")) {
    throw validationError([{ path: ["file"], code: "invalid", message: "Upload a CSV file." }]);
  }
  if (file.size > 256 * 1024) {
    throw validationError([
      { path: ["file"], code: "invalid", message: "The file must be 256 KB or smaller." },
    ]);
  }
  return file.text();
}

/** A small CSV reader: a header row, quoted cells with "" for a quote, commas inside quotes. */
function parseCsv(text: string): Record<string, string>[] {
  const records: string[][] = [];
  let cell = "";
  let row: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      records.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    records.push(row);
  }
  const [header, ...body] = records.filter((record) => record.some((value) => value.trim() !== ""));
  if (!header) return [];
  const keys = header.map((key) => key.trim().toLowerCase());
  return body.map((record) => Object.fromEntries(keys.map((key, i) => [key, record[i] ?? ""])));
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
