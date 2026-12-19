import { describe, expect, it } from "vitest";
import {
  createClient,
  defineResource,
  env,
  REDACTED,
  resolveConfig,
  type Transport,
  type TransportRequest,
  toCurl,
} from "../../src/index.js";
import { hasFile, toFormData } from "../../src/internal.js";

const png = () => new File([new Uint8Array([137, 80, 78, 71])], "photo.png", { type: "image/png" });

describe("toFormData", () => {
  const body = {
    name: "Lamp",
    blank: "",
    price: 9.5,
    active: true,
    note: null,
    skipped: undefined,
    releasedAt: new Date("2026-01-02T03:04:05Z"),
    address: { city: "Erbil", zip: "44001" },
    items: [{ sku: "A-1", quantity: 2 }],
    tags: ["new", "sale"],
    photo: png(),
  };

  it("flattens nested fields with dots, lists as repeated keys, files as files", () => {
    const form = toFormData(body);
    expect([...form.keys()]).toEqual([
      "name",
      "blank",
      "price",
      "active",
      "releasedAt",
      "address.city",
      "address.zip",
      "items.0.sku",
      "items.0.quantity",
      "tags",
      "tags",
      "photo",
    ]);
    expect(form.get("blank")).toBe("");
    expect(form.getAll("tags")).toEqual(["new", "sale"]);
    expect(form.get("active")).toBe("true");
    expect(form.get("releasedAt")).toBe("2026-01-02T03:04:05.000Z");
    expect((form.get("photo") as File).name).toBe("photo.png");
  });

  it("flattens with brackets, for Rails and Laravel", () => {
    const keys = [...toFormData(body, "brackets").keys()];
    expect(keys).toContain("address[city]");
    expect(keys).toContain("items[0][sku]");
    expect(keys.filter((key) => key === "tags[]")).toHaveLength(2);
  });

  it("finds a file anywhere in a body", () => {
    expect(hasFile({ a: [{ b: png() }] })).toBe(true);
    expect(hasFile({ a: [{ b: "x" }] })).toBe(false);
  });
});

describe("sending bodies with files", () => {
  const sent: TransportRequest[] = [];
  const transport: Transport = {
    async send(request) {
      sent.push(request);
      return { status: 201, headers: { "content-type": "application/json" }, body: "{}" };
    },
  };
  const config = (notation?: "dot" | "brackets") =>
    resolveConfig(
      {
        platforms: {
          admin: {
            baseUrl: "https://api.test",
            headers: { "x-token": env.secret("TOKEN") },
            requestKeys: "snake",
            ...(notation && { multipart: { notation } }),
          },
        },
      },
      { env: { TOKEN: "s3cret-value" } },
    );
  const products = defineResource({ platform: "admin", path: "/products", create: true });

  it("sends multipart when the body holds a file, keys re-cased, and reports it", async () => {
    sent.length = 0;
    const api = createClient(config(), { products }, { transport });
    const response = await api.products.create({
      displayName: "Lamp s3cret-value",
      mainPhoto: png(),
      meta: { shelfCode: "B2" },
    });
    const request = sent[0] as TransportRequest;
    expect(request.body).toBeInstanceOf(FormData);
    expect(request.headers["content-type"]).toBeUndefined();
    expect([...(request.body as FormData).keys()]).toEqual([
      "display_name",
      "main_photo",
      "meta.shelf_code",
    ]);
    expect(response.request.body).toBe(
      `multipart: display_name="Lamp ${REDACTED}", main_photo=@photo.png (image/png, 4 bytes), meta.shelf_code="B2"`,
    );
    expect(toCurl(response.request)).toBe(
      [
        "curl -X POST 'https://api.test/products'",
        "-H 'accept: application/json'",
        `-H 'x-token: ${REDACTED}'`,
        `--form-string 'display_name=Lamp ${REDACTED}'`,
        "-F 'main_photo=@photo.png;type=image/png'",
        "--form-string 'meta.shelf_code=B2'",
      ].join(" \\\n  "),
    );
  });

  it("uses the platform's notation, and multipart for resources that need it", async () => {
    sent.length = 0;
    const forms = defineResource({
      platform: "admin",
      path: "/forms",
      create: true,
      multipart: true,
    });
    const api = createClient(config("brackets"), { forms }, { transport });
    await api.forms.create({ meta: { code: "B2" } });
    await api.forms.create({ meta: { code: "B2" } }, { multipart: false });
    expect([...((sent[0] as TransportRequest).body as FormData)].map(([key]) => key)).toEqual([
      "meta[code]",
    ]);
    expect(sent[1]?.body).toBe('{"meta":{"code":"B2"}}');
  });

  it("checks the notation in the config", () => {
    expect(() =>
      resolveConfig(
        {
          platforms: {
            admin: { baseUrl: "https://api.test", multipart: { notation: "slashes" as "dot" } },
          },
        },
        { env: {} },
      ),
    ).toThrow("platforms.admin.multipart.notation: must be one of: dot, brackets");
  });
});
