import type { Locator } from "@playwright/test";
import type { FieldDef, FieldValue, OptionRef } from "@spectarum/ui";
import type { FillContext, Shape } from "./controls.js";
import { FormError, resolve, show, sleep } from "./locate.js";

/** One choosable option as the page shows it. */
interface Choice {
  readonly label: string;
  readonly value: string;
  readonly group: string;
  /** Shown but not choosable: never picked at random. */
  readonly disabled?: boolean;
}

export async function chooseRadio(control: Locator, value: FieldValue, context: FillContext) {
  // A component library's radio is a `role="radio"` element with a hidden native input beside it
  // for the form: the element is what a user clicks, the input is skipped.
  const radios = control.locator('input[type="radio"]:not([aria-hidden="true"]), [role="radio"]');
  if (value === null) {
    // A fresh group has nothing chosen; one that starts with a choice (an edit form) cannot lose it.
    const chosen = await radios.evaluateAll((items) =>
      items.some(
        (item) =>
          (item as HTMLInputElement).checked || item.getAttribute("aria-checked") === "true",
      ),
    );
    if (chosen)
      throw cannotClear(context, "a radio is checked, and a radio group cannot be unchecked");
    return;
  }
  const choices = await readChoices(radios);
  const index = pick(choices, single(value, context), context);
  await radios.nth(index).check();
}

/**
 * A group of checkboxes, filled by a multiselect: the boxes of the options named are ticked and
 * the others cleared. `null` clears them all.
 */
export async function chooseCheckboxes(control: Locator, value: FieldValue, context: FillContext) {
  const boxes = control.locator(CHECKBOXES);
  const wanted = new Set<number>();
  if (value !== null) {
    const choices = await readChoices(boxes);
    for (const ref of many(value, context)) wanted.add(pick(choices, ref, context));
  }
  const count = await boxes.count();
  for (let index = 0; index < count; index++) {
    await boxes.nth(index).setChecked(wanted.has(index));
  }
}

/** A group's checkboxes: native ones, and a kit's `role="checkbox"` (not its hidden input). */
export const CHECKBOXES = 'input[type="checkbox"]:not([aria-hidden="true"]), [role="checkbox"]';

/** The radios or checkboxes of a group, as options: each one's label, value and state. */
function readChoices(items: Locator): Promise<Choice[]> {
  return items.evaluateAll((elements) =>
    elements.map((item) => {
      const input = item as HTMLInputElement;
      const labelledBy = (item.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => (id ? document.getElementById(id) : null))
        .filter((label) => label !== null);
      // A kit's control is often a span or button, which has no `labels`: its <label for>.
      const forLabel = item.id
        ? document.querySelector(`label[for=${JSON.stringify(item.id)}]`)
        : null;
      // The hidden input beside a kit's control holds the value the form sends.
      const proxy =
        item.nextElementSibling instanceof HTMLInputElement &&
        item.nextElementSibling.getAttribute("aria-hidden") === "true"
          ? item.nextElementSibling
          : undefined;
      const label =
        input.labels?.[0]?.textContent ??
        item.getAttribute("aria-label") ??
        (labelledBy.length > 0 ? labelledBy.map((label) => label.textContent).join(" ") : null) ??
        forLabel?.textContent ??
        item.textContent ??
        "";
      return {
        label: label.trim(),
        value:
          input.value ??
          item.getAttribute("data-value") ??
          item.getAttribute("value") ??
          proxy?.value ??
          "",
        group: "",
        disabled: input.disabled === true || item.getAttribute("aria-disabled") === "true",
      };
    }),
  );
}

export async function selectNative(
  control: Locator,
  value: FieldValue,
  multiple: boolean,
  context: FillContext,
) {
  const choices: (Choice & { index: number; placeholder: boolean })[] = await control.evaluate(
    (el) =>
      [...(el as HTMLSelectElement).options].map((option, index) => ({
        label: option.label.trim(),
        value: option.value,
        group:
          option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : "",
        index,
        placeholder: option.disabled || option.value === "",
      })),
  );
  if (value === null) {
    const empty = choices.find((choice) => choice.value === "");
    await control.selectOption(multiple || !empty ? [] : { index: empty.index });
    return;
  }
  const real = choices.filter((choice) => !choice.placeholder);
  const refs = multiple ? many(value, context) : [single(value, context)];
  const indexes = refs.map(
    (ref) => (real[pick(real, ref, context)] as (typeof real)[number]).index,
  );
  await control.selectOption(indexes.map((index) => ({ index })));
}

export async function chooseAria(
  control: Locator,
  value: FieldValue,
  shape: Shape,
  context: FillContext,
) {
  const { def } = context;
  if (value === null) {
    await expectNothingChosen(control, shape, context);
    return;
  }
  const refs = def.kind === "multiselect" ? many(value, context) : [single(value, context)];
  for (const ref of refs) {
    const popup = shape === "listbox" ? control : await openPopup(control, context);
    if (typeof ref === "object" && "path" in ref) {
      await choosePath(popup, ref.path, context);
      continue;
    }
    const options = def.choice?.option
      ? popup.locator(def.choice.option)
      : popup.getByRole("option");
    await searchIfEmpty(control, options, ref, context);
    await waitForOptions(options, context);
    const option = options.nth(await pickOrSearch(control, options, ref, context));
    // A multiselect option already chosen (one the form preselects) is kept: a click removes it.
    if (def.kind === "multiselect" && (await option.getAttribute("aria-selected")) === "true") {
      continue;
    }
    await option.click();
  }
  // A list that stays open after a choice (a multiselect, in most component libraries) is closed
  // as a user closes it, so its overlay does not cover the next field.
  if (shape === "combobox" && (await control.getAttribute("aria-expanded")) === "true") {
    await context.page.keyboard.press("Escape");
  }
}

/**
 * A fresh combobox has nothing chosen. One that starts with a choice (an edit form) has no way back
 * to none, so filling it with null would leave the old choice and test nothing. The check reads the
 * options already in the page, without opening the list.
 */
async function expectNothingChosen(control: Locator, shape: Shape, context: FillContext) {
  const { def } = context;
  const page = context.doc ?? context.page;
  const id =
    (await control.getAttribute("aria-controls")) ?? (await control.getAttribute("aria-owns"));
  const popup =
    shape === "listbox"
      ? control
      : def.choice?.listbox
        ? resolve(page, toLocate(def.choice.listbox))
        : id
          ? page.locator(`[id=${JSON.stringify(id.split(/\s+/)[0])}]`)
          : undefined;
  if (popup === undefined) return;
  const chosen = await popup
    .locator('[aria-selected="true"], [aria-checked="true"]')
    .evaluateAll((items) => items.map((item) => (item.textContent ?? "").trim()));
  if (chosen.length > 0)
    throw cannotClear(
      context,
      `"${chosen.join('", "')}" is chosen and the list has no empty option`,
    );
}

function cannotClear({ key }: FillContext, why: string): FormError {
  return new FormError(
    `${key}: cannot leave it empty: ${why}. A form that opens with a choice (an edit form) cannot test it missing; skip that case.`,
  );
}

/** Opens a combobox and returns the popup that holds its options. */
async function openPopup(control: Locator, context: FillContext): Promise<Locator> {
  const { def } = context;
  const page = context.doc ?? context.page;
  const expanded = await control.getAttribute("aria-expanded");
  if (expanded !== "true") {
    const opener = def.choice?.open ? resolve(page, toLocate(def.choice.open)) : control;
    await opener.click();
  }
  if (def.choice?.listbox) return resolve(page, toLocate(def.choice.listbox));
  const id =
    (await control.getAttribute("aria-controls")) ?? (await control.getAttribute("aria-owns"));
  if (id) return page.locator(`[id=${JSON.stringify(id.split(/\s+/)[0])}]`);
  return page.getByRole("listbox").filter({ visible: true }).last();
}

function toLocate(where: NonNullable<NonNullable<FieldDef["choice"]>["open"]>) {
  const first = Array.isArray(where) ? where[0] : where;
  return typeof first === "string" ? { selector: first } : first;
}

/**
 * A combobox that searches as you type (often on the server) opens with no options. When none
 * show in a moment and the option is named by its label, the label is typed into it.
 */
async function searchIfEmpty(
  control: Locator,
  options: Locator,
  ref: OptionRef,
  { key, timeout }: FillContext,
) {
  const deadline = Date.now() + Math.min(timeout, 1000);
  while ((await options.count()) === 0) {
    if (Date.now() >= deadline) break;
    await sleep(100);
  }
  if ((await options.count()) > 0 || !(await takesText(control))) return;
  const label = labelOf(ref);
  if (label === undefined) {
    throw new FormError(
      `${key}: the list opened with no options. If it searches as you type, name the option by its label (${show(ref)} cannot be typed).`,
    );
  }
  await control.fill(label);
}

/** The options a combobox's popup shows. */
function readOptions(options: Locator): Promise<Choice[]> {
  return options.evaluateAll((items) =>
    items.map((item) => ({
      label: (item.textContent ?? "").trim(),
      value: item.getAttribute("data-value") ?? item.getAttribute("value") ?? item.id,
      group: "",
      disabled: item.getAttribute("aria-disabled") === "true",
    })),
  );
}

/**
 * The option's index. A combobox that searches as you type may still show an earlier search's
 * results: when the option named by its label is not among them, the label is typed and the
 * results read again until it shows.
 */
async function pickOrSearch(
  control: Locator,
  options: Locator,
  ref: OptionRef,
  context: FillContext,
): Promise<number> {
  const label = labelOf(ref);
  try {
    return pick(await readOptions(options), ref, context);
  } catch (error) {
    if (label === undefined || !(await takesText(control))) throw error;
  }
  await control.fill(label);
  const deadline = Date.now() + context.timeout;
  for (;;) {
    try {
      return pick(await readOptions(options), ref, context);
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await sleep(100);
    }
  }
}

/**
 * Whether a combobox takes typed text: an input, a textarea or editable content, not a button.
 * Playwright's `isEditable` is true for any enabled element, a `<button>` too.
 */
async function takesText(control: Locator): Promise<boolean> {
  const typed = await control.evaluate(
    (el) =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      (el as HTMLElement).isContentEditable,
  );
  return typed && (await control.isEditable());
}

/** The text that names an option by its label, when the reference does. */
function labelOf(ref: OptionRef): string | undefined {
  return typeof ref === "string" ? ref : "label" in ref ? ref.label : undefined;
}

/** Options loaded from an API arrive after the popup opens. */
async function waitForOptions(options: Locator, { key, timeout }: FillContext) {
  const deadline = Date.now() + timeout;
  while ((await options.count()) === 0) {
    if (Date.now() >= deadline)
      throw new FormError(`${key}: the list opened but showed no options within ${timeout} ms.`);
    await sleep(100);
  }
}

/** Nested options: each level is a group to look inside, or an item to open, until the last. */
async function choosePath(
  popup: Locator,
  path: readonly (string | RegExp)[],
  context: FillContext,
) {
  const { key, timeout } = context;
  const page = context.doc ?? context.page;
  let scope: Locator = popup;
  for (const [i, segment] of path.entries()) {
    const last = i === path.length - 1;
    const roles = last
      ? (["option", "treeitem", "menuitem"] as const)
      : (["group", "treeitem", "menuitem", "option"] as const);
    const candidates = roles.map((role) => ({
      role,
      located: scope.getByRole(role, { name: segment }),
    }));
    const deadline = Date.now() + timeout;
    let found: (typeof candidates)[number] | undefined;
    while (!found) {
      for (const candidate of candidates) {
        if ((await candidate.located.filter({ visible: true }).count()) > 0) {
          found = candidate;
          break;
        }
      }
      if (found) break;
      if (Date.now() >= deadline) {
        throw new FormError(
          `${key}: no option ${String(segment)} at level ${i + 1} of ${path.map(String).join(" › ")}.`,
        );
      }
      await sleep(100);
    }
    const item = found.located.filter({ visible: true }).first();
    if (found.role === "group") {
      scope = item;
      continue;
    }
    await item.click();
    // A submenu may open elsewhere on the page; a tree opens in place.
    if (!last) scope = found.role === "menuitem" ? page.locator("body") : popup;
  }
}

/** The option the reference names, as an index into `choices`. */
function pick(choices: readonly Choice[], ref: OptionRef, { key, def }: FillContext): number {
  const allowed = choices
    .map((choice, index) => ({ choice, index }))
    .filter(
      ({ choice }) =>
        !choice.disabled &&
        !(def.exclude ?? []).some((rule) =>
          typeof rule === "string" ? rule === choice.label : rule.test(choice.label),
        ),
    );
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  let index: number | undefined;
  if (typeof ref === "string" || "label" in ref) {
    const label = typeof ref === "string" ? ref : ref.label;
    index = choices.findIndex((choice) => choice.label === label);
    if (index < 0) index = choices.findIndex((choice) => same(choice.label, label));
    // A plain string can be the option's value, as an API sends it: "active" for "Active".
    if (index < 0 && typeof ref === "string") {
      index = choices.findIndex((choice) => choice.value === label);
    }
    // An option that shows more after its label (a customer's email after the name): the one
    // option whose text starts with it.
    if (index < 0) {
      const start = label.trim().toLowerCase();
      const starting = choices.flatMap((choice, at) =>
        choice.label.toLowerCase().startsWith(start) ? [at] : [],
      );
      if (starting.length === 1) index = starting[0] as number;
    }
  } else if ("value" in ref) {
    index = choices.findIndex((choice) => choice.value === ref.value);
    // Options of a custom listbox often carry no value, only their label: "active" for "Active".
    if (index < 0) index = choices.findIndex((choice) => same(choice.label, String(ref.value)));
  } else if ("index" in ref) index = ref.index < choices.length ? ref.index : -1;
  else if ("match" in ref) index = choices.findIndex((choice) => ref.match.test(choice.label));
  else if ("any" in ref) {
    const chosen = allowed[Math.floor(ref.any * allowed.length)];
    index = chosen ? chosen.index : -1;
  } else {
    const [group, label] = ref.path.map(String);
    index = choices.findIndex(
      (choice) => same(choice.group, group ?? "") && same(choice.label, label ?? ""),
    );
  }
  if (index === undefined || index < 0) {
    const shown = choices.map((choice) => choice.label).join(", ") || "none";
    throw new FormError(`${key}: no option ${show(ref)} (options: ${shown}).`);
  }
  return index;
}

function single(value: FieldValue, { key }: FillContext): OptionRef {
  if (Array.isArray(value)) {
    if (value.length !== 1) throw new FormError(`${key}: takes one option, got ${value.length}.`);
    return value[0] as OptionRef;
  }
  if (typeof value === "number") return String(value);
  if (
    typeof value === "boolean" ||
    value instanceof File ||
    value instanceof URL ||
    value === null
  ) {
    throw new FormError(`${key}: expected an option, got ${show(value)}.`);
  }
  return value as OptionRef;
}

function many(value: FieldValue, context: FillContext): OptionRef[] {
  return Array.isArray(value)
    ? value.map((item) => single(item as FieldValue, context))
    : [single(value, context)];
}
