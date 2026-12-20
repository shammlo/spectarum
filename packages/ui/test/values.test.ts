import { faker } from "@faker-js/faker";
import { phone as dataPhone } from "@spectarum/data";
import { describe, expect, it } from "vitest";
import {
  checkbox,
  color,
  date,
  datetime,
  email,
  file,
  formSpec,
  multiselect,
  number,
  password,
  phone,
  radio,
  select,
  text,
  time,
  url,
} from "../src/index.js";
import { DIFFERENT, formValues, matched } from "../src/internal.js";

const spec = formSpec({
  name: "everything",
  fields: {
    name: text().required().minLength(3).maxLength(10),
    sku: text().pattern(/^[A-Z]{3}-\d{3}$/),
    email: email().required(),
    site: url(),
    phone: phone(),
    secret: password(),
    price: number().min(1).max(100).step(0.01),
    stock: number().min(0).max(5),
    start: date().min("2024-02-27").max("2024-03-02"),
    opens: time().min("09:00").max("09:05"),
    at: datetime().min("2024-12-31T23:58").max("2025-01-01T00:01"),
    plan: radio().options(["Free", "Team"]),
    city: select(),
    tags: multiselect().options(["a", "b", "c", "d"]),
    terms: checkbox().required(),
    tint: color(),
    avatar: file().accept(["image/png"]),
  },
});

describe("formValues", () => {
  it("makes values that meet every constraint", async () => {
    for (const seed of [1, 2, 3, "x", "y"]) {
      const v = await formValues(spec, { seed });
      expect(v.name).toMatch(/^.{3,10}$/);
      expect(v.sku).toMatch(/^[A-Z]{3}-\d{3}$/);
      expect(v.email).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]+$/);
      expect(() => new URL(v.site as string)).not.toThrow();
      expect(v.phone).toMatch(/^\d{10}$/);
      expect((v.secret as string).length).toBeGreaterThanOrEqual(16);
      expect(v.price).toBeGreaterThanOrEqual(1);
      expect(v.price).toBeLessThanOrEqual(100);
      expect(Math.round((v.price as number) * 100) / 100).toBe(v.price);
      expect(Number.isInteger(v.stock)).toBe(true);
      expect(["2024-02-27", "2024-02-28", "2024-02-29", "2024-03-01", "2024-03-02"]).toContain(
        v.start,
      );
      expect(v.opens).toMatch(/^09:0[0-5]$/);
      expect([
        "2024-12-31T23:58",
        "2024-12-31T23:59",
        "2025-01-01T00:00",
        "2025-01-01T00:01",
      ]).toContain(v.at);
      expect(["Free", "Team"]).toContain(v.plan);
      expect(v.city).toEqual({ any: expect.any(Number) });
      expect((v.tags as string[]).length).toBeGreaterThanOrEqual(1);
      expect(new Set(v.tags as string[]).size).toBe((v.tags as string[]).length);
      expect(v.terms).toBe(true);
      expect(v.tint).toMatch(/^#[0-9a-f]{6}$/);
      expect(v.avatar).toBeInstanceOf(File);
      expect((v.avatar as File).type).toBe("image/png");
    }
  });

  it("keeps a time with one bound inside that day", async () => {
    const times = formSpec({
      url: "/t",
      fields: { opens: time().min("22:00"), closes: time().max("02:00") },
    });
    for (let seed = 0; seed < 40; seed++) {
      const v = await formValues(times, { seed });
      expect((v.opens as string) >= "22:00", String(v.opens)).toBe(true);
      expect((v.closes as string) <= "02:00", String(v.closes)).toBe(true);
    }
  });

  it("gives the same values for the same seed, and others for another", async () => {
    const strip = (v: Record<string, unknown>) => ({ ...v, avatar: (v.avatar as File).name });
    expect(strip(await formValues(spec, { seed: 7 }))).toEqual(
      strip(await formValues(spec, { seed: 7 })),
    );
    expect((await formValues(spec, { seed: 7 })).name).not.toEqual(
      (await formValues(spec, { seed: 8 })).name,
    );
  });

  it("keeps a field's value when another field is added", async () => {
    const one = formSpec({ fields: { name: text(), email: email() } });
    const two = formSpec({ fields: { title: text(), name: text(), email: email() } });
    const [a, b] = [await formValues(one, { seed: 3 }), await formValues(two, { seed: 3 })];
    expect([b.name, b.email]).toEqual([a.name, a.email]);
  });

  it("uses a given value, or calls it with a seeded random and unique", async () => {
    const form = formSpec({
      fields: {
        code: text({ value: "FIXED" }),
        handle: text().value(({ unique }) => unique("handle")),
        roll: number().value(({ random }) => random.int(1, 6)),
        empty: text({ value: null }),
      },
    });
    const v = await formValues(form, { seed: 1, unique: (label) => `run-1-${label}` });
    expect(v).toMatchObject({ code: "FIXED", handle: "run-1-handle", empty: null });
    const again = await formValues(form, { seed: 1 });
    expect(v.roll).toBe(again.roll);
    expect(again.handle).toMatch(/^sp-[0-9a-f]+-1-handle$/);
  });

  it("awaits value functions and gives each the values before it", async () => {
    const cities: Record<string, string[]> = { Iraq: ["Baghdad", "Erbil"], Germany: ["Berlin"] };
    const form = formSpec({
      fields: {
        country: select().options(["Iraq", "Germany"]),
        city: select().value(async ({ values, random }) =>
          random.pick(cities[values.country as string] ?? []),
        ),
      },
    });
    for (const seed of [1, 2, 3, 4]) {
      const v = await formValues(form, { seed });
      expect(cities[v.country as string]).toContain(v.city);
    }
  });

  it("loads options from a function, such as an API call, with the runner's context", async () => {
    const form = formSpec({
      fields: {
        role: select().options(async (context) => {
          const { roles } = context as unknown as { roles: () => Promise<string[]> };
          return roles();
        }),
      },
    });
    const v = await formValues(form, {
      seed: 1,
      context: { roles: async () => ["Editor"] } as never,
    });
    expect(v.role).toBe("Editor");
  });

  it("never picks excluded options", async () => {
    const form = formSpec({
      fields: {
        role: select()
          .options(["Admin", "Editor", "Viewer", "Archived"])
          .exclude(["Admin", /arch/i]),
      },
    });
    const picked = new Set<unknown>();
    for (let seed = 0; seed < 20; seed++) picked.add((await formValues(form, { seed })).role);
    expect(picked).toEqual(new Set(["Editor", "Viewer"]));
    const none = formSpec({ fields: { role: select().options(["Admin"]).exclude(["Admin"]) } });
    await expect(formValues(none, { seed: 1 })).rejects.toThrow(
      "role: no option left to pick after exclude().",
    );
  });

  it("uses faker generators, seeded and within the constraints", async () => {
    const form = formSpec({
      fields: { firstName: text({ faker: "person.firstName" }).maxLength(30) },
    });
    const a = await formValues(form, { seed: 5, faker });
    expect(a.firstName).toMatch(/^[A-Z][\w' -]+$/);
    expect(await formValues(form, { seed: 5, faker })).toEqual(a);
    // Without one, the installed @faker-js/faker is loaded: the same values.
    expect(await formValues(form, { seed: 5 })).toEqual(a);
    await expect(formValues(form, { seed: 5, faker: false })).rejects.toThrow("needs a faker");
  });

  it("gives a phone field with a faker generator the faker's number, with no default pattern", async () => {
    const form = formSpec({ fields: { phone: phone({ faker: "phone.number" }) } });
    expect((await formValues(form, { seed: 3 })).phone).toEqual(expect.any(String));
  });

  it("shapes a phone field's numbers with the phone() a schema takes, or its shape", async () => {
    const form = formSpec({
      fields: {
        mobile: phone({ phone: dataPhone().prefix("75").length(10).unique() }),
        landline: phone({ phone: { prefix: "066", length: 11 } }),
      },
    });
    const a = await formValues(form, { seed: 2, unique: (label) => `run-${label}` });
    expect(a.mobile).toMatch(/^75\d{8}$/);
    expect(a.landline).toMatch(/^066\d{8}$/);
    const b = await formValues(form, { seed: 3, unique: (label) => `run-${label}` });
    expect(b.mobile).not.toBe(a.mobile);
    expect(() => text({ phone: { prefix: "7" } } as never)).toThrow(
      'A text field has no option "phone".',
    );
  });

  it("makes unique values with the run's unique", async () => {
    const form = formSpec({
      fields: { email: email({ unique: true }), code: text({ unique: "code" }) },
    });
    const v = await formValues(form, {
      seed: 1,
      unique: (label) => `run7${label ? `-${label}` : ""}`,
    });
    expect(v.email).toMatch(/run7/);
    expect(v.code).toMatch(/run7-code/);
  });

  it("makes one or more files for a multiple file field", async () => {
    const form = formSpec({ fields: { docs: file().accept(["application/pdf"]).maxFiles(3) } });
    for (const seed of [1, 2, 3]) {
      const docs = (await formValues(form, { seed })).docs as File[];
      expect(docs.length).toBeGreaterThanOrEqual(1);
      expect(docs.length).toBeLessThanOrEqual(2);
      expect(docs.every((doc) => doc.type === "application/pdf")).toBe(true);
    }
  });

  it("bounds dates on one side to a year beside it", async () => {
    const form = formSpec({
      fields: { from: date().min("2024-01-01"), to: date().max("2024-01-01") },
    });
    for (const seed of [1, 2, 3, 4]) {
      const { from = "", to = "" } = (await formValues(form, { seed })) as Record<string, string>;
      expect(from >= "2024-01-01" && from <= "2024-12-31").toBe(true);
      expect(to >= "2023-01-01" && to <= "2024-01-01").toBe(true);
    }
  });

  it("fills an optional checkbox either way", async () => {
    const form = formSpec({ fields: { news: checkbox() } });
    const seen = new Set<unknown>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) seen.add((await formValues(form, { seed })).news);
    expect(seen).toEqual(new Set([true, false]));
  });

  it("copies a field into the one that must match it, and makes a different one on demand", async () => {
    const spec = formSpec({
      fields: { password: password().minLength(8), confirm: password().matches("password") },
    });
    const values = await formValues(spec, { seed: 3 });
    expect(values.confirm).toBe(values.password);
    const wrong = matched(spec, { ...values, confirm: DIFFERENT }, new Set(["confirm"]));
    expect(wrong.confirm).not.toBe(values.password);
    expect(String(wrong.confirm)).toHaveLength(String(values.password).length);
    // Given its own value, it keeps it.
    expect(matched(spec, { password: "a", confirm: "b" }, new Set(["confirm"])).confirm).toBe("b");
  });
});
