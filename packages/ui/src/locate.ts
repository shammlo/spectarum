import type { FieldDef, FieldKind } from "./fields.js";
import type { Locate, LocateFn } from "./locator.js";
import type { FormSpec, SuccessDef } from "./spec.js";

/** The attributes a page can add so tests find its parts without depending on labels or classes. */
export const ATTRIBUTES = Object.freeze({
  field: "data-spectarum-field",
  error: "data-spectarum-error",
  submit: "data-spectarum-submit",
  success: "data-spectarum-success",
});

/**
 * One way to find a field: a locate or a function. Runners try them in order and use the first
 * that finds the element; a failure lists every way tried and what each found.
 */
export type FieldStrategy = Locate | LocateFn;

/**
 * One way to read a field's error, always from that field, never from the whole page:
 * - a locate or function: the element given, looked for inside the field's `container` if it
 *   has one, else inside the element around the field.
 * - `"aria"`: the field has `aria-invalid="true"`; its message is the element named by
 *   `aria-errormessage`, else by `aria-describedby`, else a `role="alert"` inside the element
 *   around the field (shadcn/ui's FieldError).
 * - `"native"`: the control's own validity (`validity.valid` false, `validationMessage`).
 */
export type ErrorStrategy = Locate | LocateFn | "aria" | "native";

/** One way to find the submit control; `"form-submit"` is the form's own submit button. */
export type SubmitStrategy = Locate | LocateFn | "form-submit";

/** The roles a field of each kind can have, most likely first. */
const ROLES: Readonly<Partial<Record<FieldKind, readonly string[]>>> = {
  text: ["textbox"],
  email: ["textbox"],
  url: ["textbox"],
  phone: ["textbox"],
  textarea: ["textbox"],
  search: ["searchbox"],
  number: ["spinbutton"],
  select: ["combobox", "listbox"],
  // A fieldset of checkboxes is a group too.
  multiselect: ["listbox", "combobox", "group"],
  // A fieldset with a legend is a group; role="radiogroup" is the ARIA pattern.
  radio: ["radiogroup", "group"],
  checkbox: ["checkbox"],
  switch: ["switch"],
};

/** `firstName` → "First name", `category_id` → "Category id". */
export function humanize(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The accessible name a label must have: the text, whole, ignoring case, spacing and the
 * required marker forms often add (`Email *`, `Email (required)`).
 */
export function namePattern(text: string): RegExp {
  const escaped = text
    .trim()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s+");
  return new RegExp(`^\\s*${escaped}\\s*(?:\\*|\\(required\\))?\\s*$`, "i");
}

/** How to find a field: `data-spectarum-field`, then its label, then its role. `locate` replaces them. */
export function fieldStrategies(key: string, def: FieldDef): readonly FieldStrategy[] {
  if (def.locate !== undefined) return def.locate;
  const label = def.label ?? humanize(key);
  const name = typeof label === "string" ? namePattern(label) : label;
  return [
    { attribute: ATTRIBUTES.field, value: key },
    { label: name },
    ...(ROLES[def.kind] ?? []).map((role) => ({ role, name })),
  ];
}

/** Where to read a field's error: its attribute, then ARIA, then native validity. `error` replaces them. */
export function errorStrategies(key: string, def: FieldDef): readonly ErrorStrategy[] {
  if (def.error !== undefined) return def.error;
  return [{ attribute: ATTRIBUTES.error, value: key }, "aria", "native"];
}

/**
 * How to find the submit control: the spec's `locate`, else a button by its `name`, else
 * `data-spectarum-submit`, then the form's own. Empty when the spec submits by pressing a key.
 */
export function submitStrategies(spec: FormSpec): readonly SubmitStrategy[] {
  const { submit } = spec;
  if (submit?.locate !== undefined) return submit.locate;
  if (submit?.name !== undefined) {
    const name = typeof submit.name === "string" ? namePattern(submit.name) : submit.name;
    return [{ role: "button", name }];
  }
  if (submit?.press !== undefined) return [];
  return [{ attribute: ATTRIBUTES.submit }, "form-submit"];
}

/** How a valid submission shows it was accepted: the spec's signs, else `data-spectarum-success`. */
export function successOf(spec: FormSpec): SuccessDef {
  return spec.success ?? { element: [{ attribute: ATTRIBUTES.success }] };
}
