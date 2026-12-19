import type { FakerPath } from "@spectarum/data";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { GeneratedOptions } from "../src/index.js";
import {
  checkbox,
  date,
  email,
  field,
  file,
  multiselect,
  number,
  phone,
  radio,
  select,
  text,
  time,
  toggle,
} from "../src/index.js";

describe("field builders", () => {
  it("are also grouped under field, the same builders", () => {
    expect(field.text).toBe(text);
    expect(field.email).toBe(email);
    expect(field.select).toBe(select);
    const first = field.text({ faker: "person.firstName" }).required().maxLength(50);
    expect(first.def).toMatchObject({ kind: "text", required: true, maxLength: 50 });
    expect(field.email({ unique: true }).required().maxLength(254).def).toMatchObject({
      kind: "email",
      unique: true,
      maxLength: 254,
    });
  });

  it("start optional, cleared before filling, with every case on", () => {
    const { def } = text();
    expect(def).toMatchObject({
      kind: "text",
      required: false,
      clear: true,
      cases: true,
      messages: {},
    });
    expect(def).not.toHaveProperty("minLength");
  });

  it("never change the builder they are called on", () => {
    const base = text();
    const required = base.required().maxLength(150);
    expect(base.def.required).toBe(false);
    expect(base.def).not.toHaveProperty("maxLength");
    expect(required.def).toMatchObject({ required: true, maxLength: 150 });
    expect(Object.isFrozen(required.def)).toBe(true);
  });

  it("make phone fields, and switches with toggle()", () => {
    expect(phone().def.kind).toBe("phone");
    expect(toggle().def.kind).toBe("switch");
  });

  it("keep every option for finding, filling and checking a field", () => {
    const fill = () => {};
    const hook = () => {};
    const { def } = text({
      label: "First Name *",
      locate: { role: "textbox", name: "First Name *", exact: true },
      container: ".v-input",
      error: ".error--text .v-messages__message",
      message: /Field is required!|validation\./i,
      faker: "person.firstName",
      fill,
      input: "type",
      clear: false,
      beforeFill: hook,
      afterFill: hook,
      timeout: 8000,
    });
    expect(def).toMatchObject({
      label: "First Name *",
      locate: [{ role: "textbox", name: "First Name *", exact: true }],
      container: ".v-input",
      error: [{ selector: ".error--text .v-messages__message" }],
      message: /Field is required!|validation\./i,
      faker: "person.firstName",
      fill,
      input: "type",
      clear: false,
      beforeFill: hook,
      afterFill: hook,
      timeout: 8000,
    });
  });

  it("change options later with with()", () => {
    const base = email().required();
    const slow = base.with({ timeout: 10_000, locate: "#email" });
    expect(slow.def).toMatchObject({
      required: true,
      timeout: 10_000,
      locate: [{ selector: "#email" }],
    });
    expect(base.def).not.toHaveProperty("timeout");
  });

  it("keep a choice field's other locators when with() changes one", () => {
    const menu = select({ open: ".menu", option: ".item" }).with({ listbox: ".popup" });
    expect(menu.def.choice).toEqual({ open: ".menu", option: ".item", listbox: ".popup" });
    expect(select({ open: ".menu" }).with({ open: ".other" }).def.choice).toEqual({
      open: ".other",
    });
  });

  it("reject options a kind does not have, and bad values", () => {
    expect(() => text({ selector: "#a" } as never)).toThrow(
      'A text field has no option "selector". Use locate: "<css>".',
    );
    expect(() => date({ faker: "date.past" } as never)).toThrow(
      'A date field has no option "faker".',
    );
    expect(() => text({ open: ".menu" } as never)).toThrow('A text field has no option "open".');
    expect(() => text({ timeout: 0 })).toThrow(RangeError);
    expect(() => text({ input: "paste" as "type" })).toThrow('input is "fill" or "type"');
    expect(() => text({ locate: [] })).toThrow("locate: give at least one way to find it.");
  });

  it("record the message a constraint should show", () => {
    const { def } = email()
      .required("Enter your email")
      .formatMessage(/valid email/);
    expect(def.messages).toEqual({ required: "Enter your email", format: /valid email/ });
  });

  it("drop the g and y flags, so testing a pattern does not move it", () => {
    const { def } = text().pattern(/^[A-Z]+$/giy);
    expect(def.pattern?.flags).toBe("i");
    expect([def.pattern?.test("AB"), def.pattern?.test("AB")]).toEqual([true, true]);
  });

  it("turn cases off for the whole field or some constraints", () => {
    expect(text().noCases().def.cases).toBe(false);
    expect(text().noCases(["maxLength"]).noCases(["pattern"]).def.cases).toEqual({
      except: ["maxLength", "pattern"],
    });
    expect(text({ cases: { only: ["required"] } }).def.cases).toEqual({ only: ["required"] });
    // noCases only ever takes cases away.
    expect(text({ cases: false }).noCases(["required"]).def.cases).toBe(false);
    expect(
      text({ cases: { only: ["required", "maxLength"] } }).noCases(["maxLength"]).def.cases,
    ).toEqual({ only: ["required"] });
  });

  it("take bounds of the field's own kind", () => {
    expect(number().min(0).max(100).step(0.01).def).toMatchObject({ min: 0, max: 100, step: 0.01 });
    expect(date().min("2024-01-01").def.min).toBe("2024-01-01");
    expect(time().max("18:00").def.max).toBe("18:00");
    expect(() => date().min("01/02/2024")).toThrow('min() on a date field takes "2024-01-31"');
    expect(() => number().max("10" as unknown as number)).toThrow("takes a number");
    expect(() => text().minLength(-1)).toThrow(RangeError);
    expect(() => number().step(0)).toThrow(RangeError);
  });

  it("keep each method to the kinds it fits, for plain JavaScript", () => {
    const loose = checkbox() as unknown as {
      minLength(n: number): unknown;
      options(o: string[]): unknown;
    };
    expect(() => loose.minLength(3)).toThrow("minLength() is for text, email");
    expect(() => loose.options(["A"])).toThrow(
      "options() is for select, multiselect, radio fields, not checkbox",
    );
    expect(() =>
      (text() as unknown as { accept(t: string[]): unknown }).accept(["image/png"]),
    ).toThrow("accept() is for file fields");
  });

  it("take options as a list of any kind of reference, or a function", () => {
    const loader = async () => ["A"];
    expect(
      select().options([
        "Free",
        { label: "Team" },
        { value: "pro" },
        { index: 2 },
        { match: /enter/i },
        { path: ["Europe", "Germany"] },
      ]).def.options,
    ).toHaveLength(6);
    expect(multiselect().options(loader).def.options).toBe(loader);
    expect(() => select().options([])).toThrow("at least one option");
    expect(() => select().options([{ path: [] }])).toThrow("path lists each level");
    expect(() => select().options([{ name: "x" } as never])).toThrow(
      "options[0]: expected a label",
    );
    expect(radio().exclude(["Admin", /arch/i]).def.exclude).toEqual(["Admin", /arch/i]);
  });

  it("say where a choice field's options are, for kits without ARIA", () => {
    const { def } = select({
      open: ".v-select__slot",
      listbox: ".v-menu__content",
      option: ".v-list-item",
    });
    expect(def.choice).toEqual({
      open: ".v-select__slot",
      listbox: ".v-menu__content",
      option: ".v-list-item",
    });
  });

  it("give file fields types, sizes and counts", () => {
    expect(
      file()
        .accept(["application/pdf"], "PDF only")
        .maxSize(5 * 1024 ** 2)
        .maxFiles(3).def,
    ).toMatchObject({
      accept: ["application/pdf"],
      maxSize: 5242880,
      maxFiles: 3,
      multiple: true,
      messages: { accept: "PDF only" },
    });
    expect(() => file().accept([])).toThrow("media types");
    expect(() => file().maxSize(0)).toThrow(RangeError);
  });

  it("check conditions name a field", () => {
    expect(text().when({ field: "plan", is: "Team" }).def.when).toEqual({
      field: "plan",
      is: "Team",
    });
    expect(() => text().when({ field: "", is: true })).toThrow("when() needs the field");
  });
});

describe("the faker hint", () => {
  it("is typed with faker's generator names", () => {
    expectTypeOf<GeneratedOptions["faker"]>().toEqualTypeOf<FakerPath | undefined>();
    expect(text({ faker: "person.firstName" }).def.faker).toBe("person.firstName");
    expect(number({ faker: "number.int" }).def.faker).toBe("number.int");
    // @ts-expect-error: a misspelled generator does not compile.
    text({ faker: "person.firstNam" });
    // @ts-expect-error: a generator that needs arguments is not a hint.
    text({ faker: "helpers.arrayElement" });
  });
});
