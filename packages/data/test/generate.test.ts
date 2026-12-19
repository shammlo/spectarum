import { faker } from "@faker-js/faker";
import { isSpectarumValue } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { GenerateError, generate } from "../src/index.js";

const Address = z.object({
  street: z.string().min(3).max(60),
  city: z.string(),
  zip: z.string().regex(/^\d{5}$/),
  country: z.enum(["IQ", "DE", "US"]),
});

/** Every kind of constraint the generator promises to respect. */
const Everything = z.object({
  name: z.string().min(2).max(150),
  short: z.string().max(3),
  long: z.string().min(40),
  exact: z.string().length(8),
  sku: z.string().regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/),
  email: z.email(),
  website: z.url(),
  id: z.uuid(),
  born: z.iso.date(),
  updated: z.iso.datetime(),
  at: z.iso.time(),
  ip: z.ipv4(),
  ip6: z.ipv6(),
  count: z.int().min(1).max(5),
  quantity: z.int(),
  negative: z.number().max(-10),
  price: z.number().min(0).max(10_000),
  rate: z.number().gt(0).lt(1),
  cents: z.number().multipleOf(0.25).min(1).max(3),
  even: z.int().multipleOf(2),
  flag: z.boolean(),
  status: z.enum(["draft", "published"]).optional(),
  kind: z.literal("product"),
  note: z.string().nullable(),
  tags: z.array(z.string().min(1)).min(1).max(5),
  codes: z.array(z.int().min(0).max(3)).length(3),
  pair: z.tuple([z.string(), z.number()]),
  address: Address,
  addresses: z.array(Address).max(2),
  shipping: Address.optional(),
  labels: z.record(z.string().regex(/^[a-z]{2}$/), z.string()),
  either: z.union([z.string().min(1), z.int()]),
  both: z.intersection(z.object({ a: z.string() }), z.object({ b: z.number() })),
  withDefault: z.string().default("x"),
});

describe("generated data", () => {
  it("is valid for its own schema, whatever the seed", () => {
    for (let seed = 0; seed < 300; seed++) {
      const value = generate(Everything, { seed });
      const result = Everything.safeParse(value);
      expect(result.error?.issues ?? [], `seed ${seed}: ${JSON.stringify(value)}`).toEqual([]);
    }
  });

  it("is the same for the same seed, and differs between seeds", () => {
    expect(generate(Everything, { seed: "s1" })).toEqual(generate(Everything, { seed: "s1" }));
    expect(generate(Everything, { seed: "s1" })).not.toEqual(generate(Everything, { seed: "s2" }));
  });

  it("keeps each field's value when another field is added", () => {
    const before = generate(z.object({ name: z.string(), price: z.number() }), { seed: 7 });
    const after = generate(z.object({ name: z.string(), extra: z.int(), price: z.number() }), {
      seed: 7,
    });
    expect(after).toMatchObject(before as object);
  });

  it("prefers small positive numbers a person would type", () => {
    const value = generate(z.object({ id: z.int(), price: z.number() }), { seed: 1 }) as {
      id: number;
      price: number;
    };
    expect(value.id).toBeGreaterThanOrEqual(1);
    expect(value.id).toBeLessThanOrEqual(1000);
    expect(value.price).toBeLessThanOrEqual(1000);
  });

  it("leaves out optional fields and named fields when asked", () => {
    const schema = z.object({ name: z.string(), note: z.string().optional(), categoryId: z.int() });
    expect(
      Object.keys(generate(schema, { seed: 1, optional: "omit", omit: ["categoryId"] }) as object),
    ).toEqual(["name"]);
  });

  it("follows recursive schemas without looping", () => {
    const Node: z.ZodType<{ name: string; children?: unknown[] | undefined }> = z.lazy(() =>
      z.object({ name: z.string(), children: z.array(Node).optional() }),
    );
    for (let seed = 0; seed < 20; seed++) {
      expect(Node.safeParse(generate(Node, { seed })).success).toBe(true);
    }
  });
});

describe("hints", () => {
  const Product = z.object({
    name: z.string().min(2).max(150).meta({ faker: "commerce.productName" }),
    sku: z
      .string()
      .regex(/^[A-Z0-9][A-Z0-9-]{2,31}$/)
      .meta({ unique: true }),
    slug: z.string().meta({ unique: "slug" }),
    contact: z.email().meta({ unique: true }),
    currency: z.string().meta({ static: "EUR" }),
    city: z.string().meta({ "x-spectarum-faker": "location.city" }),
  });

  it("uses faker, unique values shaped to the field, and static values", () => {
    const unique = (label?: string) => `sp-mf3k9a1b2c-w2-17${label ? `-${label}` : ""}`;
    const value = generate(Product, { seed: 3, faker, unique }) as Record<string, string>;
    expect(Product.safeParse(value).success).toBe(true);
    expect(value.sku).toBe("SP-MF3K9A1B2C-W2-17");
    expect(value.slug).toBe("sp-mf3k9a1b2c-w2-17-slug");
    expect(value.contact).toBe("sp-mf3k9a1b2c-w2-17@example.test");
    expect(value.currency).toBe("EUR");
    expect(generate(Product, { seed: 3, faker, unique })).toEqual(value);
    expect(generate(Product, { seed: 4, faker, unique })).not.toEqual(value);
  });

  it("shapes a unique value for letters and digits so that any run recognizes it", () => {
    const Code = z.object({
      code: z
        .string()
        .regex(/^[a-z0-9]+$/)
        .meta({ unique: "code" }),
    });
    const unique = (label?: string) => `sp-shard2-w2-17${label ? `-${label}` : ""}`;
    const { code } = generate(Code, { seed: 3, unique }) as { code: string };
    expect(code).toMatch(/^spshard2w2n17[a-z0-9]{2}code$/);
    expect(isSpectarumValue(code)).toBe(true);
    expect(isSpectarumValue(code.toUpperCase(), "shard2")).toBe(true);
  });

  it("shapes a unique value into a digit pattern, distinct per counter and worker", () => {
    const Contact = z.object({
      phone: z
        .string()
        .regex(/^\+9647[5789]\d{8}$/)
        .meta({ unique: true }),
      landline: z
        .string()
        .regex(/^0\d{9}$/)
        .meta({ unique: true }),
    });
    const seen = new Set<string>();
    for (const worker of [0, 1, 12]) {
      for (let counter = 1; counter <= 30; counter++) {
        const unique = () => `sp-mf3k9a1b2c-w${worker}-${counter}`;
        const value = generate(Contact, { seed: 3, unique }) as Record<string, string>;
        expect(Contact.safeParse(value).success, JSON.stringify(value)).toBe(true);
        expect(value.phone?.slice(-6)).toBe(
          `${String(worker).padStart(2, "0")}${String(counter).padStart(4, "0")}`,
        );
        seen.add(value.phone as string);
      }
    }
    expect(seen.size).toBe(90);
    // Another run writes other digits where they fit.
    const other = generate(Contact, { seed: 3, unique: () => "sp-mf3k9zzzzz-w0-1" });
    const first = generate(Contact, { seed: 3, unique: () => "sp-mf3k9a1b2c-w0-1" });
    expect((other as { phone: string }).phone).not.toBe((first as { phone: string }).phone);
  });

  it("makes UUIDs of the version a schema asks for, in lower case", () => {
    const Ids = z.object({ v7: z.uuidv7(), v6: z.uuidv6(), any: z.uuid() });
    for (const seed of [1, 2, 3, 4, 5]) {
      const ids = generate(Ids, { seed }) as Record<string, string>;
      expect(Ids.safeParse(ids).success).toBe(true);
      expect(ids.v7).toMatch(/^[0-9a-f-]{14}7/);
      for (const id of Object.values(ids)) expect(id).toBe(id.toLowerCase());
    }
  });

  it("makes small valid files", async () => {
    const Upload = z.object({
      photo: z.string().meta({ file: "image" }),
      manual: z.file().mime("application/pdf"),
    });
    const value = generate(Upload, { seed: 1 }) as { photo: File; manual: File };
    expect(value.photo.type).toBe("image/png");
    expect(value.photo.name).toMatch(/^spectarum-[0-9a-f]{6}\.png$/);
    const png = new Uint8Array(await value.photo.arrayBuffer());
    expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    expect(value.manual.type).toBe("application/pdf");
    expect(await value.manual.text()).toMatch(/^%PDF-1\.4[\s\S]*%%EOF\n$/);
  });

  it("makes a file of a type the field accepts", () => {
    const Upload = z.object({
      either: z.file().mime(["image/jpeg", "image/png"]),
      webp: z.file().mime("image/webp"),
      any: z.file(),
    });
    const value = generate(Upload, { seed: 1 }) as Record<string, File>;
    expect(value.either?.type).toBe("image/png"); // the type it has real bytes for
    expect(value.webp?.type).toBe("image/webp"); // a PNG, sent as the only type allowed
    expect(value.any?.type).toBe("text/plain");
    expect(Upload.safeParse(value).success).toBe(true);
  });
});

describe("what it cannot generate", () => {
  const fails = (schema: z.ZodType, options: Partial<Parameters<typeof generate>[1]> = {}) => {
    try {
      generate(schema, { seed: 1, label: "products", ...options });
    } catch (error) {
      expect(error).toBeInstanceOf(GenerateError);
      return String((error as Error).message);
    }
    throw new Error("expected a GenerateError");
  };

  it("names the field and says what to do", () => {
    expect(fails(z.object({ name: z.string().meta({ faker: "commerce.productName" }) }))).toBe(
      'products.name: the hint faker "commerce.productName" needs a faker, and none was given (faker: false, or generate() without one). Pass faker, or remove the hint.',
    );
    expect(fails(z.object({ name: z.string().meta({ faker: "commerce.nope" }) }), { faker })).toBe(
      'products.name: faker has no generator "commerce.nope" (try "person.firstName").',
    );
    expect(fails(z.object({ code: z.string().max(4).meta({ unique: true }) }))).toMatch(
      /^products\.code: the unique value "sp-[0-9a-f]+-1" cannot be shaped to fit a string of at most 4 characters\. Set it in `sample`, from `unique\(\)`\.$/,
    );
    expect(fails(z.object({ code: z.string().regex(/^(a)\1$/) }))).toBe(
      "products.code: Cannot generate from /^(a)\\1$/: backreferences are not supported. Give it a `faker` hint, or set it in `sample`.",
    );
    expect(fails(z.object({ code: z.string().regex(/^a+$/).max(0) }))).toBe(
      "products.code: could not generate a string of at most 0 characters matching /^a+$/. Set it in `sample`.",
    );
    expect(fails(z.object({ n: z.int().min(5).max(4) }))).toBe(
      "products.n: no integer fits its range.",
    );
    expect(() => generate(undefined, { seed: 1 })).toThrow(
      "data: expected a schema, got undefined.",
    );
  });

  it("never wants more different items than an item can take", () => {
    const Body = z.object({
      platforms: z
        .array(z.enum(["admin", "dispatcher"]))
        .min(1)
        .meta({ uniqueItems: true }),
      flags: z.array(z.boolean()).min(2).meta({ uniqueItems: true }),
    });
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const { platforms, flags } = generate(Body, { seed }) as {
        platforms: string[];
        flags: boolean[];
      };
      expect(new Set(platforms).size).toBe(platforms.length);
      expect(platforms.length).toBeGreaterThanOrEqual(1);
      expect(platforms.length).toBeLessThanOrEqual(2);
      expect(flags).toHaveLength(2);
    }
  });
});
