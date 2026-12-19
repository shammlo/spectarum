import { describe, expect, it } from "vitest";
import {
  checkbox,
  email,
  FormSpecError,
  formSpec,
  number,
  password,
  radio,
  select,
  text,
  toggle,
} from "../src/index.js";

describe("formSpec", () => {
  it("keeps the fields as data, in order", () => {
    const spec = formSpec({
      url: "/app/signup",
      fields: { email: email().required(), password: password().minLength(8) },
      submit: { name: "Create account" },
      success: { url: /\/app\/welcome$/ },
    });
    expect(Object.keys(spec.fields)).toEqual(["email", "password"]);
    expect(spec.fields.email).toMatchObject({ kind: "email", required: true });
    expect(spec).toMatchObject({
      name: "signup form",
      url: "/app/signup",
      submit: { name: "Create account" },
    });
    expect(Object.isFrozen(spec.fields)).toBe(true);
  });

  it("names the form from its URL, leaving out actions and parameters", () => {
    const fields = { name: text() };
    expect(formSpec({ url: "/app/products/new", fields }).name).toBe("products form");
    expect(formSpec({ url: "/app/products/:id/edit?tab=1", fields }).name).toBe("products form");
    expect(formSpec({ fields }).name).toBe("form");
    expect(formSpec({ url: "https://shop.test/app/signup", fields }).name).toBe("signup form");
    expect(formSpec({ url: "https://shop.test/new", fields }).name).toBe("form");
    expect(formSpec({ name: "product form", url: "/x", fields }).name).toBe("product form");
  });

  it("lists every problem at once, by path", () => {
    let error: unknown;
    try {
      formSpec({
        name: "signup",
        fields: {
          password: password().minLength(12).maxLength(8),
          age: number().min(10).max(1),
          company: text().when({ field: "plann", is: "Team" }),
          plan: radio().options(["Free", "Team"]),
          note: text as unknown as ReturnType<typeof text>,
        },
        success: {},
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(FormSpecError);
    expect((error as FormSpecError).problems).toEqual([
      "fields.note: expected a field such as text() or select(), got a function (call it: text(), not text).",
      "fields.password: minLength 12 is above maxLength 8.",
      "fields.age: min 10 is above max 1.",
      'fields.company.when: no field "plann" (fields: password, age, company, plan).',
      "success: give at least one of text, url, element, gone, response or check.",
    ]);
    expect((error as Error).message).toMatch(/^signup: \n {2}- fields\.note/);
  });

  it("checks what a condition waits for can happen", () => {
    const check = (fields: Parameters<typeof formSpec>[0]["fields"]) => () =>
      formSpec({ name: "f", fields });
    expect(
      check({
        plan: radio().options(["Free", "Team"]),
        company: text().when({ field: "plan", is: "Pro" }),
      }),
    ).toThrow('fields.company.when: "plan" has no option "Pro" (options: Free, Team).');
    expect(check({ terms: checkbox(), note: text().when({ field: "terms", is: "yes" }) })).toThrow(
      '"terms" is a checkbox, so `is` is true or false.',
    );
    expect(check({ a: text().when({ field: "a", is: "x" }) })).toThrow("cannot depend on itself");
    expect(
      check({ a: text().when({ field: "b", is: "x" }), b: text().when({ field: "a", is: "y" }) }),
    ).toThrow('conditions go round in a circle through "a"');
    // Options picked by index or `any` cannot be checked until the page shows them.
    expect(
      check({
        plan: select().options([{ index: 0 }]),
        company: text().when({ field: "plan", is: "Pro" }),
      }),
    ).not.toThrow();
    expect(
      check({ notify: toggle(), email: email().when({ field: "notify", is: true }) }),
    ).not.toThrow();
  });

  it("needs submit and success to say how", () => {
    expect(() => formSpec({ fields: { a: text() }, submit: {} })).toThrow(
      "submit: give the button's name",
    );
    expect(() =>
      formSpec({ fields: { a: text() }, success: { text: "Saved", logic: "xor" as "or" } }),
    ).toThrow('success.logic: expected "and" or "or", got "xor".');
  });

  it("keeps a menu the open button is in, and needs its name", () => {
    const spec = formSpec({
      fields: { a: text() },
      open: { row: "email", menu: "Actions", name: "Edit" },
    });
    expect(spec.open).toEqual({ row: "email", menu: "Actions", name: "Edit" });
    expect(() => formSpec({ fields: { a: text() }, open: { menu: "", name: "Edit" } })).toThrow(
      'open.menu: the name of the button that opens the menu, e.g. "Actions".',
    );
  });

  it("keeps what shows once the page is ready, as a list of locates", () => {
    const spec = formSpec({
      fields: { a: text() },
      ready: ["table tbody tr", { role: "heading" }],
    });
    expect(spec.ready).toHaveLength(2);
    expect(formSpec({ fields: { a: text() } }).ready).toBeUndefined();
  });

  it("rejects a form with no fields", () => {
    expect(() => formSpec({ name: "empty", fields: {} })).toThrow(
      "empty: fields: a form needs at least one field.",
    );
    expect(() => formSpec({ name: "none" } as never)).toThrow("fields: expected an object");
  });

  it("keeps timeouts and checks them", () => {
    const spec = formSpec({ fields: { a: text() }, timeout: 8000 });
    expect(spec.timeout).toBe(8000);
    expect(() => formSpec({ name: "f", fields: { a: text() }, timeout: -1 })).toThrow(
      "timeout: milliseconds above 0",
    );
    expect(() =>
      formSpec({ name: "f", fields: { a: text() }, submit: { name: "Add", timeout: 0 } }),
    ).toThrow("submit.timeout");
  });

  it("reads where submit and success are into lists", () => {
    const check = async () => {};
    const spec = formSpec({
      fields: { a: text() },
      scope: { role: "dialog", name: "New user" },
      submit: { locate: [{ role: "button", name: "Add" }, "button.primary"] },
      success: { gone: { role: "dialog" }, check, logic: "or" },
    });
    expect(spec.submit?.locate).toEqual([
      { role: "button", name: "Add" },
      { selector: "button.primary" },
    ]);
    expect(spec.success).toEqual({ gone: [{ role: "dialog" }], check, logic: "or" });
    expect(spec.scope).toEqual({ role: "dialog", name: "New user" });
    expect(() =>
      formSpec({ name: "f", fields: { a: text() }, success: { element: { css: "x" } as never } }),
    ).toThrow("success.element: a locate has exactly one of");
  });

  it("does not take a value together with faker or unique", () => {
    expect(() =>
      formSpec({ name: "f", fields: { a: text({ faker: "person.firstName", value: "Ann" }) } }),
    ).toThrow("fields.a: give a value, or faker or unique to make one, not both.");
  });
});
