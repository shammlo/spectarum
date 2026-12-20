import type { FrameLocator, Locator, Page } from "@playwright/test";
import type { FieldDef, FieldKind, FieldValue } from "@spectarum/ui";
import { CHECKBOXES, chooseAria, chooseCheckboxes, chooseRadio, selectNative } from "./choices.js";
import { setFiles } from "./files.js";
import { FormError, show } from "./locate.js";

/** What the page says a control is, read from the element: decision 2 of the phase 4 plan. */
export type Shape =
  | "textbox"
  | "date"
  | "color"
  | "file"
  | "checkbox"
  | "radio-group"
  | "checkbox-group"
  | "native-select"
  | "combobox"
  | "listbox"
  | "other";

interface Element {
  readonly shape: Shape;
  readonly multiple: boolean;
  readonly describe: string;
}

/** Reads the tag, type and role of a control. */
export async function inspect(control: Locator): Promise<Element> {
  return control.evaluate((el, checkboxes) => {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") ?? "").toLowerCase();
    const role = el.getAttribute("role") ?? "";
    const describe = `<${tag}${type ? ` type="${type}"` : ""}${role ? ` role="${role}"` : ""}>`;
    const multiple =
      (el as HTMLSelectElement).multiple === true ||
      (el as HTMLInputElement).multiple === true ||
      el.getAttribute("aria-multiselectable") === "true";
    const shape = (() => {
      if (tag === "select") return "native-select";
      if (tag === "textarea") return "textbox";
      if (tag === "input") {
        if (["date", "time", "datetime-local", "month", "week"].includes(type)) return "date";
        if (type === "color") return "color";
        if (type === "file") return "file";
        if (type === "checkbox" || role === "switch") return "checkbox";
        if (type === "radio") return "radio-group";
        if (role === "combobox") return "combobox";
        return "textbox";
      }
      if (role === "combobox") return "combobox";
      if (role === "listbox") return "listbox";
      if (role === "checkbox" || role === "switch") return "checkbox";
      if (role === "radiogroup" || tag === "fieldset" || role === "group") {
        if (el.querySelector('input[type="radio"], [role="radio"]')) return "radio-group";
        return el.querySelector(checkboxes) ? "checkbox-group" : "other";
      }
      if (["textbox", "searchbox", "spinbutton"].includes(role)) return "textbox";
      if ((el as HTMLElement).isContentEditable) return "textbox";
      return "other";
    })();
    return { shape, multiple, describe };
  }, CHECKBOXES);
}

/** The shapes each builder kind can fill. */
const FITS: Readonly<Record<FieldKind, readonly Shape[]>> = {
  text: ["textbox"],
  email: ["textbox"],
  password: ["textbox"],
  url: ["textbox"],
  phone: ["textbox"],
  search: ["textbox", "combobox"],
  textarea: ["textbox"],
  number: ["textbox"],
  date: ["date", "textbox"],
  time: ["date", "textbox"],
  datetime: ["date", "textbox"],
  select: ["native-select", "combobox", "listbox"],
  multiselect: ["native-select", "combobox", "listbox", "checkbox-group"],
  radio: ["radio-group"],
  checkbox: ["checkbox"],
  switch: ["checkbox"],
  color: ["color", "textbox"],
  // A custom upload button opens the file chooser when clicked.
  file: ["file", "other"],
};

export interface FillContext {
  readonly key: string;
  readonly def: FieldDef;
  readonly page: Page;
  /** Where lists of choices open: the page, or the form's iframe. Defaults to the page. */
  readonly doc?: Page | FrameLocator;
  readonly timeout: number;
  /** Every field's value in this fill, for custom fills that set several. */
  readonly values?: Readonly<Record<string, FieldValue>>;
  /** The API client of the run, for custom fills. */
  readonly api?: unknown;
}

/** Fills one control with a value, the way its element needs. */
export async function fill(
  control: Locator,
  value: FieldValue,
  context: FillContext,
): Promise<void> {
  const { def, key } = context;
  if (def.fill) {
    const { page, values = {}, api } = context;
    await def.fill(control, value, { key, values, page, api } as never);
    return;
  }
  const element = await inspect(control);
  if (!FITS[def.kind].includes(element.shape)) {
    throw new FormError(
      `${key}: the spec says ${def.kind}(), but the page has ${element.describe}. Use the builder for what the page shows, or a custom fill.`,
    );
  }
  switch (element.shape) {
    case "textbox":
    case "date":
    case "color":
      return fillText(control, value, context);
    case "checkbox":
      return setChecked(control, value, context);
    case "radio-group":
      return chooseRadio(control, value, context);
    case "checkbox-group":
      return chooseCheckboxes(control, value, context);
    case "native-select":
      return selectNative(control, value, element.multiple, context);
    case "combobox":
    case "listbox":
      return chooseAria(control, value, element.shape, context);
    case "file":
    case "other":
      return setFiles(control, value, element.shape === "file", context);
  }
}

async function fillText(control: Locator, value: FieldValue, { def, key }: FillContext) {
  if (value !== null && typeof value !== "string" && typeof value !== "number") {
    throw new FormError(`${key}: a ${def.kind} field takes text or a number, got ${show(value)}.`);
  }
  const text = value === null ? "" : String(value);
  if (def.input === "type") {
    if (def.clear) await control.clear();
    else await caretToEnd(control);
    await control.pressSequentially(text);
  } else if (def.clear) {
    await control.fill(text);
  } else {
    await caretToEnd(control);
    await control.pressSequentially(text);
  }
}

/** Keeps what the field holds: puts the caret after it, without a key press the page would see. */
async function caretToEnd(control: Locator) {
  await control.focus();
  await control.evaluate((el) => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const end = el.value.length;
      try {
        el.setSelectionRange(end, end);
      } catch {
        // number, date and similar inputs have no caret
      }
    }
  });
}

async function setChecked(control: Locator, value: FieldValue, { key }: FillContext) {
  if (value !== null && typeof value !== "boolean") {
    throw new FormError(
      `${key}: a checkbox or switch takes true, false or null, got ${show(value)}.`,
    );
  }
  const wanted = value === true;
  // Native checkboxes and role=checkbox/switch with aria-checked: check() clicks only if needed.
  await control.setChecked(wanted);
}

/** What a control holds now, for `when` conditions: checked, or the chosen option's label and value. */
export async function currentValue(
  control: Locator,
): Promise<{ readonly checked?: boolean; readonly texts: readonly string[] }> {
  return control.evaluate((el) => {
    const input = el as HTMLInputElement;
    if (el instanceof HTMLSelectElement) {
      const options = [...el.selectedOptions];
      return { texts: options.flatMap((option) => [option.label.trim(), option.value]) };
    }
    if (el instanceof HTMLInputElement && (input.type === "checkbox" || input.type === "radio")) {
      return { checked: input.checked, texts: [] };
    }
    if (el.getAttribute("role") === "checkbox" || el.getAttribute("role") === "switch") {
      return { checked: el.getAttribute("aria-checked") === "true", texts: [] };
    }
    const radio = el.querySelector<HTMLInputElement>('input[type="radio"]:checked');
    if (radio) return { texts: [radio.labels?.[0]?.textContent?.trim() ?? "", radio.value] };
    const ariaRadio = el.querySelector('[role="radio"][aria-checked="true"]');
    if (ariaRadio) return { texts: [(ariaRadio.textContent ?? "").trim()] };
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
      return { texts: [el.value] };
    return { texts: [(el.textContent ?? "").trim()] };
  });
}

/** The options a choice control shows as chosen, by their labels: for reports. */
export async function chosen(control: Locator): Promise<readonly string[]> {
  return control.evaluate((el) => {
    const text = (item: { textContent: string | null } | null | undefined) =>
      (item?.textContent ?? "").trim();
    if (el instanceof HTMLSelectElement) {
      return [...el.selectedOptions].map((option) => option.label.trim());
    }
    const radio = el.querySelector<HTMLInputElement>('input[type="radio"]:checked');
    if (radio) return [radio.labels?.[0] ? text(radio.labels[0]) : radio.value];
    const ticked = [...el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked')];
    if (ticked.length > 0 && !ticked.every((box) => box.getAttribute("aria-hidden") === "true")) {
      return ticked
        .filter((box) => box.getAttribute("aria-hidden") !== "true")
        .map((box) => (box.labels?.[0] ? text(box.labels[0]) : box.value));
    }
    const selected = el.querySelectorAll('[aria-checked="true"], [aria-selected="true"]');
    if (selected.length > 0) return [...selected].map(text);
    if (el instanceof HTMLInputElement) return el.value === "" ? [] : [el.value];
    return [text(el)].filter(Boolean);
  });
}

/** Fields that pick an option: given `{ value }`, they pick it by its value. */
export const CHOICES: ReadonlySet<string> = new Set(["select", "multiselect", "radio"]);

/**
 * The value to report for a field: for an option picked by index, pattern or at random, the
 * label of what was chosen, so a failure says what the page held.
 */
export async function reported(
  control: Locator,
  kind: string,
  value: FieldValue,
): Promise<FieldValue> {
  const named = (item: unknown) => typeof item === "string";
  if (!CHOICES.has(kind) || value === null || named(value)) return value;
  if (Array.isArray(value) && value.every(named)) return value;
  try {
    const labels = await chosen(control);
    return kind === "multiselect" ? labels : (labels[0] ?? value);
  } catch {
    return value;
  }
}
