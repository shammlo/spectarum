import { describe, expect, it } from "vitest";
import {
  ATTRIBUTES,
  errorStrategies,
  fieldStrategies,
  formSpec,
  type Locate,
  password,
  radio,
  select,
  submitStrategies,
  text,
} from "../src/index.js";
import { humanize, namePattern, successOf } from "../src/internal.js";

describe("humanize", () => {
  it("turns keys into label text", () => {
    expect(humanize("firstName")).toBe("First name");
    expect(humanize("category_id")).toBe("Category id");
    expect(humanize("SKUCode")).toBe("Sku code");
    expect(humanize("email")).toBe("Email");
  });
});

describe("namePattern", () => {
  it("matches the whole name, with or without a required marker", () => {
    const name = namePattern("First name");
    for (const label of ["First name", "first  name", " First name *", "First name (required)"]) {
      expect(name.test(label)).toBe(true);
    }
    expect(name.test("First name of your partner")).toBe(false);
    expect(namePattern("Price ($)").test("Price ($)")).toBe(true);
  });
});

describe("fieldStrategies", () => {
  it("tries the attribute, then the label, then each role the kind can have", () => {
    const strategies = fieldStrategies("categoryId", select({ label: "Category" }).def) as Locate[];
    expect(strategies[0]).toEqual({ attribute: ATTRIBUTES.field, value: "categoryId" });
    const label = strategies[1];
    expect(label && "label" in label && (label.label as RegExp).test("Category *")).toBe(true);
    expect(strategies.slice(2).map((s) => ("role" in s ? s.role : ""))).toEqual([
      "combobox",
      "listbox",
    ]);
  });

  it("uses a label pattern as given", () => {
    const [, label] = fieldStrategies("x", text({ label: /^e-?mail/i }).def) as Locate[];
    expect(label).toEqual({ label: /^e-?mail/i });
  });

  it("finds radio groups by their legend", () => {
    const roles = (fieldStrategies("plan", radio().def) as Locate[]).flatMap((s) =>
      "role" in s ? [s.role] : [],
    );
    expect(roles).toEqual(["radiogroup", "group"]);
  });

  it("has no role for controls that have none", () => {
    expect(fieldStrategies("password", password().def)).toHaveLength(2);
  });

  it("uses only what locate gives", () => {
    expect(fieldStrategies("sku", text({ locate: "#sku" }).def)).toEqual([{ selector: "#sku" }]);
    expect(
      fieldStrategies("first", text({ locate: { role: "textbox", name: "First Name *" } }).def),
    ).toEqual([{ role: "textbox", name: "First Name *" }]);
  });
});

describe("errorStrategies", () => {
  it("reads the field's own error: attribute, then ARIA, then native validity", () => {
    expect(errorStrategies("name", text().def)).toEqual([
      { attribute: "data-spectarum-error", value: "name" },
      "aria",
      "native",
    ]);
    expect(errorStrategies("name", text({ error: ".name-error" }).def)).toEqual([
      { selector: ".name-error" },
    ]);
  });
});

describe("submit and success", () => {
  const fields = { name: text() };

  it("submits with locate, else the button's name, else the attribute, then the form's own", () => {
    expect(submitStrategies(formSpec({ fields }))).toEqual([
      { attribute: "data-spectarum-submit" },
      "form-submit",
    ]);
    const [byName] = submitStrategies(formSpec({ fields, submit: { name: "Add" } })) as Locate[];
    expect(
      byName && "role" in byName && byName.role === "button" && (byName.name as RegExp).test("Add"),
    ).toBe(true);
    expect(
      submitStrategies(
        formSpec({ fields, submit: { name: /add/i, locate: "#go", timeout: 3000 } }),
      ),
    ).toEqual([{ selector: "#go" }]);
    expect(submitStrategies(formSpec({ fields, submit: { press: "Enter" } }))).toEqual([]);
  });

  it("waits for data-spectarum-success unless the spec says otherwise", () => {
    expect(successOf(formSpec({ fields }))).toEqual({
      element: [{ attribute: "data-spectarum-success" }],
    });
    const success = successOf(
      formSpec({
        fields,
        success: {
          text: "Added Successfully",
          element: ".v-snack__content, .toast-success, .alert-success",
          url: /\/staff(\?.*)?$/,
          logic: "and",
          timeout: 3000,
        },
      }),
    );
    expect(success).toEqual({
      text: "Added Successfully",
      element: [{ selector: ".v-snack__content, .toast-success, .alert-success" }],
      url: /\/staff(\?.*)?$/,
      logic: "and",
      timeout: 3000,
    });
  });
});
