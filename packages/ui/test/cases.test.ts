import { defineResource } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  checkbox,
  date,
  email,
  file,
  formCases,
  formSpec,
  number,
  password,
  radio,
  select,
  text,
  textarea,
  time,
  toggle,
  url,
} from "../src/index.js";
import { DIFFERENT } from "../src/internal.js";

const titles = (spec: Parameters<typeof formCases>[0]) => formCases(spec).map((c) => c.title);

describe("formCases", () => {
  it("starts with a valid submission", () => {
    const [valid] = formCases(formSpec({ fields: { note: textarea() } }));
    expect(valid).toEqual({
      id: "submits-a-valid-form",
      title: "submits a valid form",
      kind: "valid",
      set: {},
      expect: { accepted: true },
    });
  });

  it("gives no case for a field with no constraint", () => {
    expect(
      titles(formSpec({ fields: { note: textarea(), city: select(), avatar: file() } })),
    ).toEqual(["submits a valid form"]);
  });

  it("tries each limit with `boundaries`, as a valid case before the invalid ones", () => {
    const spec = formSpec({
      fields: {
        name: text().required().minLength(1).maxLength(5),
        code: text().minLength(4).maxLength(4),
        amount: number().min(0).max(99.5),
        day: date().min("2026-01-31"),
        vat: text().when({ field: "amount", is: 0 }).maxLength(3),
        // No value of ours is sure to fit these.
        sku: text()
          .pattern(/^[A-Z]+$/)
          .maxLength(9),
        login: text({ unique: true }).minLength(3).maxLength(60),
        secret: password().minLength(8),
        mail: email().maxLength(20),
        nick: text().maxLength(8).noCases(),
      },
    });
    const limits = (options: object) =>
      formCases(spec, options).filter((c) => c.title.startsWith("accepts"));
    expect(limits({})).toEqual([]);
    expect(limits({ boundaries: true }).map((c) => c.title)).toEqual([
      "accepts name of 1 character",
      "accepts name of 5 characters",
      "accepts code of 4 characters",
      "accepts amount of 0",
      "accepts amount of 99.5",
      'accepts day of "2026-01-31"',
      "accepts vat of 3 characters",
      // At 3 characters it could not differ from another test's.
      "accepts login of 60 characters",
    ]);
    expect(limits({ boundaries: true })[1]).toEqual({
      id: "accepts-name-of-5-characters",
      title: "accepts name of 5 characters",
      kind: "valid",
      field: "name",
      set: { name: "xxxxx" },
      expect: { accepted: true },
    });
    expect(limits({ boundaries: true, fields: ["vat"] })[0]?.set).toEqual({
      amount: 0,
      vat: "xxx",
    });
    expect(limits({ boundaries: true, except: ["name"] })).toHaveLength(6);
    // The resource knows a field is unique when the form does not say so.
    const resource = defineResource({
      platform: "api",
      path: "/tags",
      create: {
        body: z.object({
          name: z.string().min(2).max(50).meta({ unique: true }),
          note: z.string().max(9),
        }),
      },
    });
    const bound = formSpec({ resource, fields: { name: text(), note: textarea() } });
    expect(formCases(bound, { boundaries: true, valid: false }).map((c) => c.title)).toEqual(
      expect.arrayContaining(["accepts name of 50 characters", "accepts note of 9 characters"]),
    );
    expect(formCases(bound, { boundaries: true }).map((c) => c.title)).not.toContain(
      "accepts name of 2 characters",
    );
  });

  it("gives one case per constraint, titled like the API's", () => {
    const spec = formSpec({
      name: "product form",
      fields: {
        name: text().required().maxLength(150),
        sku: text().pattern(/^[A-Z0-9-]+$/),
        price: number().required().min(0).max(1000).step(0.01),
        stock: number().min(0),
      },
    });
    expect(titles(spec)).toEqual([
      "submits a valid form",
      "rejects missing name",
      "rejects name of 151 characters",
      'rejects sku of "!!!"',
      "rejects missing price",
      "rejects price of -0.01",
      "rejects price of 1000.01",
      "rejects stock of -1",
    ]);
  });

  it("sets the invalid value and expects the field's own error", () => {
    const cases = formCases(
      formSpec({
        fields: {
          password: password()
            .required("Enter a password")
            .minLength(8, /at least 8/),
        },
      }),
    );
    expect(cases[1]).toEqual({
      id: "rejects-missing-password",
      title: "rejects missing password",
      kind: "invalid",
      field: "password",
      constraint: "required",
      set: { password: null },
      expect: { accepted: false, field: "password", message: "Enter a password" },
    });
    expect(cases[2]).toMatchObject({
      title: "rejects password of 7 characters",
      constraint: "minLength",
      set: { password: "xxxxxxx" },
      expect: { accepted: false, field: "password", message: /at least 8/ },
    });
  });

  it("leaves the empty value to the required case", () => {
    expect(
      titles(formSpec({ fields: { nick: text().minLength(1), code: text().minLength(2) } })),
    ).toEqual(["submits a valid form", "rejects code of 1 characters"]);
  });

  it("tries a malformed email and URL, keeping the message out when none is given", () => {
    const cases = formCases(
      formSpec({ fields: { email: email().formatMessage("Bad email"), site: url() } }),
    );
    expect(cases.slice(1).map((c) => [c.title, c.set, c.expect])).toEqual([
      [
        'rejects email of "not-an-email"',
        { email: "not-an-email" },
        { accepted: false, field: "email", message: "Bad email" },
      ],
      ['rejects site of "not-a-url"', { site: "not-a-url" }, { accepted: false, field: "site" }],
    ]);
  });

  it("tries a pattern with a value of valid length that the pattern rejects", () => {
    const spec = formSpec({
      fields: {
        code: text()
          .minLength(5)
          .maxLength(8)
          .pattern(/^[!x]+$/),
      },
    });
    expect(formCases(spec).find((c) => c.constraint === "pattern")?.set).toEqual({ code: "-----" });
    // Every candidate matches: no case rather than a wrong one.
    expect(titles(formSpec({ fields: { any: text().pattern(/.*/) } }))).toEqual([
      "submits a valid form",
    ]);
  });

  it("steps dates and times past their bounds", () => {
    const spec = formSpec({
      fields: {
        start: date().min("2024-03-01").max("2024-12-31"),
        opens: time().min("00:00").max("17:59"),
      },
    });
    expect(titles(spec)).toEqual([
      "submits a valid form",
      'rejects start of "2024-02-29"',
      'rejects start of "2025-01-01"',
      'rejects opens of "18:00"',
    ]);
  });

  it("expects checkboxes and switches to be checked", () => {
    const spec = formSpec({
      fields: {
        terms: checkbox().required(),
        notify: toggle().required(),
        plan: radio().required(),
      },
    });
    expect(
      formCases(spec)
        .slice(1)
        .map((c) => [c.title, c.set]),
    ).toEqual([
      ["rejects unchecked terms", { terms: false }],
      ["rejects unchecked notify", { notify: false }],
      ["rejects missing plan", { plan: null }],
    ]);
  });

  it("shows a conditional field before testing it, through the whole chain", () => {
    const spec = formSpec({
      fields: {
        plan: radio().options(["Free", "Team"]),
        invoice: checkbox().when({ field: "plan", is: "Team" }),
        company: text().required().when({ field: "invoice", is: true }),
      },
    });
    expect(formCases(spec).at(-1)).toMatchObject({
      title: "rejects missing company",
      set: { invoice: true, plan: "Team", company: null },
    });
  });

  it("skips what noCases turns off", () => {
    const spec = formSpec({
      fields: {
        name: text().required().maxLength(10).noCases(["maxLength"]),
        bio: text().required().noCases(),
      },
    });
    expect(titles(spec)).toEqual(["submits a valid form", "rejects missing name"]);
  });

  it("picks fields with fields and except, and checks their names", () => {
    const spec = formSpec({ fields: { a: text().required(), b: text().required() } });
    expect(formCases(spec, { fields: ["b"] }).map((c) => c.title)).toEqual([
      "submits a valid form",
      "rejects missing b",
    ]);
    expect(formCases(spec, { except: ["b"] }).map((c) => c.title)).toEqual([
      "submits a valid form",
      "rejects missing a",
    ]);
    expect(() => formCases(spec, { except: ["c"] })).toThrow(
      'formCases(form): no field "c" (fields: a, b).',
    );
  });

  it("gives every case a unique id", () => {
    const spec = formSpec({ fields: { x: number().min(-1).max(1), y: number().min(-1) } });
    const ids = formCases(spec).map((c) => c.id);
    expect(ids).toEqual([
      "submits-a-valid-form",
      "rejects-x-of-minus-2",
      "rejects-x-of-2",
      "rejects-y-of-minus-2",
    ]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("uses the field's message for every constraint without its own", () => {
    const spec = formSpec({
      fields: {
        name: text({ message: /Field is required!|validation\./i })
          .required()
          .maxLength(5, "Too long"),
      },
    });
    expect(
      formCases(spec)
        .slice(1)
        .map((c) => c.expect),
    ).toEqual([
      { accepted: false, field: "name", message: /Field is required!|validation\./i },
      { accepted: false, field: "name", message: "Too long" },
    ]);
  });

  it("keeps only the cases cases: { only } asks for", () => {
    const spec = formSpec({
      fields: {
        name: text({ cases: { only: ["required"] } })
          .required()
          .maxLength(5),
      },
    });
    expect(formCases(spec).map((c) => c.title)).toEqual([
      "submits a valid form",
      "rejects missing name",
    ]);
  });

  it("tries files of the wrong type, too large and too many", () => {
    const spec = formSpec({
      fields: {
        contract: file()
          .required()
          .accept(["application/pdf", ".pdf"])
          .maxSize(1024 * 1024),
        photos: file().accept(["image/*"]).maxFiles(2),
      },
    });
    const cases = formCases(spec);
    expect(cases.map((c) => c.title)).toEqual([
      "submits a valid form",
      "rejects missing contract",
      "rejects contract of type text/plain",
      "rejects contract over 1 MB",
      "rejects photos of type text/plain",
      "rejects 3 files in photos",
    ]);
    const [wrongType = {}, tooLarge = {}, tooMany = {}] = [cases[2], cases[3], cases[5]].map(
      (c) => c?.set ?? {},
    );
    expect((wrongType.contract as File).type).toBe("text/plain");
    expect((tooLarge.contract as File).size).toBe(1024 * 1024 + 1);
    expect((tooLarge.contract as File).type).toBe("application/pdf");
    const files = tooMany.photos as File[];
    expect(files.map((f) => f.type)).toEqual(["image/png", "image/png", "image/png"]);
    expect(new Set(files.map((f) => f.name)).size).toBe(3);
  });

  it("gives no type case when every kind of file is accepted", () => {
    const spec = formSpec({
      fields: { any: file().accept(["text/plain", "application/pdf", "image/png"]) },
    });
    expect(formCases(spec).map((c) => c.title)).toEqual(["submits a valid form"]);
  });

  it("adds cases written by hand, after the derived ones", () => {
    const spec = formSpec({
      fields: {
        plan: radio().options(["Free", "Team"]),
        company: text().required().when({ field: "plan", is: "Team" }),
        sku: text(),
      },
    });
    const cases = formCases(spec, {
      valid: false,
      cases: [
        {
          title: "rejects a taken SKU",
          set: { sku: "TAKEN-1" },
          error: { field: "sku", message: /taken/ },
        },
        { title: "accepts a long company", set: { company: "x".repeat(200) } },
        { title: "needs a company", error: "company" },
      ],
    });
    expect(cases.map((c) => c.title)).toEqual([
      "rejects missing company",
      "rejects a taken SKU",
      "accepts a long company",
      "needs a company",
    ]);
    expect(cases.slice(1)).toEqual([
      {
        id: "rejects-a-taken-sku",
        title: "rejects a taken SKU",
        kind: "invalid",
        custom: true,
        field: "sku",
        set: { sku: "TAKEN-1" },
        expect: { accepted: false, field: "sku", message: /taken/ },
      },
      {
        id: "accepts-a-long-company",
        title: "accepts a long company",
        kind: "valid",
        custom: true,
        set: { plan: "Team", company: "x".repeat(200) },
        expect: { accepted: true },
      },
      {
        id: "needs-a-company",
        title: "needs a company",
        kind: "invalid",
        custom: true,
        field: "company",
        set: { plan: "Team" },
        expect: { accepted: false, field: "company" },
      },
    ]);
  });

  it("checks hand-written cases' fields and titles", () => {
    const spec = formSpec({ fields: { name: text().required() } });
    expect(() => formCases(spec, { cases: [{ title: "x", set: { nam: "a" } }] })).toThrow(
      'formCases(form): cases[0].set: no field "nam" (fields: name).',
    );
    expect(() => formCases(spec, { cases: [{ title: "x", error: "nme" }] })).toThrow(
      'formCases(form): cases[0].error: no field "nme" (fields: name).',
    );
    expect(() => formCases(spec, { cases: [{ title: "Rejects missing name" }] })).toThrow(
      'formCases(form): cases[0] "Rejects missing name" has the title of another case; give it its own.',
    );
    expect(() => formCases(spec, { cases: [{ title: " -- " }] })).toThrow(
      "formCases(form): cases[0]: a case needs a title with letters or digits.",
    );
  });

  it("tries spaces only for a field that must not be blank, within its length", () => {
    const spec = formSpec({
      fields: {
        name: text().required().notBlank("Enter a name."),
        code: text().notBlank().minLength(5).maxLength(8),
      },
    });
    expect(formCases(spec).filter((c) => c.constraint === "blank")).toEqual([
      expect.objectContaining({
        title: "rejects blank name",
        set: { name: "   " },
        expect: { accepted: false, field: "name", message: "Enter a name." },
      }),
      expect.objectContaining({ title: "rejects blank code", set: { code: "     " } }),
    ]);
    expect(() => (number() as never as ReturnType<typeof text>).notBlank()).toThrow(
      "notBlank() is for",
    );
  });

  it("tries a confirmation that differs from the field it must match", () => {
    const spec = formSpec({
      fields: {
        password: password().required(),
        confirm: password({ label: "Confirm password" }).matches("password", /do not match/),
      },
    });
    expect(formCases(spec).at(-1)).toMatchObject({
      title: "rejects confirm that does not match password",
      constraint: "matches",
      set: { confirm: DIFFERENT },
      expect: { accepted: false, field: "confirm", message: /do not match/ },
    });
    expect(() => formSpec({ fields: { confirm: password().matches("passwrd") } })).toThrow(
      'fields.confirm.matches: no field "passwrd" (fields: confirm).',
    );
    expect(() => formSpec({ fields: { confirm: password().matches("confirm") } })).toThrow(
      "fields.confirm.matches: a field cannot match itself.",
    );
  });

  it("shows a field for each kind of condition", () => {
    const spec = formSpec({
      fields: {
        plan: select().options(["Free", "Team", "Business"]),
        newsletter: checkbox(),
        nickname: text(),
        seats: number().required().when({ field: "plan", not: "Free" }),
        invoice: text()
          .required()
          .when({ field: "plan", in: ["Team", "Business"] }),
        topics: text().required().when({ field: "newsletter", not: false }),
        alias: text().required().when({ field: "nickname", empty: true }),
        greeting: text().required().when({ field: "newsletter", filled: true }),
        motto: text().required().when({ field: "nickname", filled: true }),
      },
    });
    const sets = Object.fromEntries(
      formCases(spec)
        .filter((c) => c.constraint === "required")
        .map((c) => [c.field, c.set]),
    );
    expect(sets).toEqual({
      seats: { plan: "Team", seats: null },
      invoice: { plan: "Team", invoice: null },
      topics: { newsletter: true, topics: null },
      alias: { nickname: null, alias: null },
      greeting: { newsletter: true, greeting: null },
      // Its own valid value fills it: nothing to set.
      motto: { motto: null },
    });
  });

  it("names a condition that tests nothing, or two things", () => {
    expect(() => text().when({ field: "plan" } as never)).toThrow(
      "when() takes one of is, not, in, filled, empty besides the field; got none.",
    );
    expect(() => text().when({ field: "plan", is: "A", not: "B" } as never)).toThrow(
      "got is and not.",
    );
    expect(() => text().when({ field: "plan", in: [] })).toThrow("`in` is a list of values");
    expect(() =>
      formSpec({
        fields: {
          plan: select().options(["Free", "Team"]),
          seats: number().when({ field: "plan", in: ["Team", "Enterprise"] }),
        },
      }),
    ).toThrow('fields.seats.when: "plan" has no option "Enterprise" (options: Free, Team).');
  });
});
