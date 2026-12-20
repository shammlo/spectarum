import {
  type ConditionValue,
  type FieldDef,
  isChoiceKind,
  isField,
  type OptionRef,
} from "./fields.js";
import { type Locate, toLocates } from "./locator.js";
import { withSchema } from "./spec-schema.js";
import type {
  FormSpec,
  FormSpecInput,
  OpenDef,
  OpenSpec,
  ResponseSpec,
  SubmitDef,
  SubmitSpec,
  SuccessDef,
  SuccessSpec,
} from "./spec-types.js";

/** A spec that cannot work, with every problem found listed by path. */
export class FormSpecError extends Error {
  /** Always `"FormSpecError"`. */
  override readonly name = "FormSpecError";

  constructor(
    form: string,
    /** Every problem found, each naming its path: `fields.email: …`. */
    readonly problems: readonly string[],
  ) {
    super(`${form}: ${problems.length === 1 ? problems[0] : `\n  - ${problems.join("\n  - ")}`}`);
  }
}

/** Parts of a URL that name an action, not the form: `/products/new` → "products form". */
const ACTIONS = new Set(["new", "create", "add", "edit", "update"]);

/**
 * A form: its fields, how it is submitted and how it shows success. Checked as it is made, so a
 * mistake fails when the spec loads, not halfway through a test run.
 *
 * @example
 * export const signupForm = formSpec({
 *   url: "/app/signup",
 *   fields: {
 *     email: email().required(),
 *     plan: radio().options(["Free", "Team"]),
 *     company: text().required().when({ field: "plan", is: "Team" }),
 *   },
 *   submit: { name: "Create account" },
 *   success: { url: /\/app\/welcome$/ },
 * });
 */
export function formSpec(input: FormSpecInput): FormSpec {
  const name = input?.name ?? nameFromUrl(input?.url);
  if (typeof input?.fields !== "object" || input.fields === null || Array.isArray(input.fields)) {
    throw new FormSpecError(name, [
      "fields: expected an object of fields, e.g. { email: email() }.",
    ]);
  }
  const problems: string[] = [];
  const fields: Record<string, FieldDef> = {};
  for (const [key, field] of Object.entries(input.fields)) {
    if (!isField(field)) {
      problems.push(
        `fields.${key}: expected a field such as text() or select(), got ${describe(field)}.`,
      );
      continue;
    }
    fields[key] = field.def;
  }
  if (input.resource !== undefined && input.action !== undefined) {
    problems.push("action: a form sends a resource's create or edit, or an action; give one.");
  }
  const source = input.action ?? input.resource;
  if (source !== undefined) {
    for (const [key, def] of Object.entries(withSchema(fields, source, name, problems))) {
      fields[key] = def;
    }
  }
  if (Object.keys(input.fields).length === 0)
    problems.push("fields: a form needs at least one field.");
  for (const [key, def] of Object.entries(fields)) problems.push(...checkField(key, def, fields));
  const submit = attempt(problems, () => submitDef(input.submit));
  const success = attempt(problems, () => successDef(input.success));
  const open = attempt(problems, () => openDef(input.open));
  const ready = attempt(problems, () =>
    input.ready === undefined ? undefined : toLocates(input.ready, "ready"),
  );
  const frame = attempt(problems, () => frameOf(input.frame));
  if (open?.row !== undefined && input.url !== undefined && /:\w/.test(input.url)) {
    problems.push(
      "open.row: an edit form opened from a row has no :id in its url; give one or the other.",
    );
  }
  problems.push(...checkTimeout("timeout", input.timeout));
  if (problems.length > 0) throw new FormSpecError(name, problems);
  return Object.freeze({
    name,
    fields: Object.freeze(fields),
    ...(input.url !== undefined && { url: input.url }),
    ...(input.resource !== undefined && { resource: input.resource }),
    ...(input.action !== undefined && { action: input.action }),
    ...(submit !== undefined && { submit }),
    ...(success !== undefined && { success }),
    // A dialog is on the page: inside a frame, the frame is the form's whole document.
    ...(input.scope !== undefined
      ? { scope: input.scope }
      : open !== undefined && frame === undefined && { scope: { role: "dialog" } as Locate }),
    ...(frame !== undefined && { frame }),
    ...(open !== undefined && { open }),
    ...(ready !== undefined && { ready }),
    ...(input.readyResponse !== undefined && { readyResponse: responseOf(input.readyResponse) }),
    ...(input.timeout !== undefined && { timeout: input.timeout }),
  });
}

/** The iframe a form is in, as one locate: a CSS selector or a locate. */
function frameOf(frame: string | Locate | undefined): Locate | undefined {
  if (frame === undefined) return undefined;
  if (typeof frame !== "string" && (typeof frame !== "object" || frame === null)) {
    throw new TypeError(
      `frame: expected a selector, "iframe[name=payment]", or a locate such as { title: "Payment" }.`,
    );
  }
  return toLocates(frame, "frame")[0] as Locate;
}

/** Runs a check that throws, collecting its message as a problem. */
function attempt<T>(problems: string[], check: () => T): T | undefined {
  try {
    return check();
  } catch (error) {
    problems.push((error as Error).message);
    return undefined;
  }
}

function nameFromUrl(url: string | undefined): string {
  if (typeof url !== "string") return "form";
  const parts = url
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "")
    .replace(/[?#].*$/, "")
    .split("/")
    .filter((part) => part !== "" && !part.startsWith(":") && !ACTIONS.has(part.toLowerCase()));
  const last = parts.at(-1);
  return last === undefined ? "form" : `${last} form`;
}

function checkField(key: string, def: FieldDef, fields: Readonly<Record<string, FieldDef>>) {
  const problems: string[] = [];
  const at = `fields.${key}`;
  if (def.minLength !== undefined && def.maxLength !== undefined && def.minLength > def.maxLength) {
    problems.push(`${at}: minLength ${def.minLength} is above maxLength ${def.maxLength}.`);
  }
  if (def.min !== undefined && def.max !== undefined && def.min > def.max) {
    problems.push(`${at}: min ${JSON.stringify(def.min)} is above max ${JSON.stringify(def.max)}.`);
  }
  if (def.value !== undefined && (def.faker !== undefined || def.unique !== undefined)) {
    problems.push(`${at}: give a value, or faker or unique to make one, not both.`);
  }
  if (def.when) problems.push(...checkCondition(key, def, fields));
  if (def.matches !== undefined) {
    const other = fields[def.matches];
    if (def.matches === key) problems.push(`${at}.matches: a field cannot match itself.`);
    else if (!other) {
      problems.push(
        `${at}.matches: no field "${def.matches}" (fields: ${Object.keys(fields).join(", ")}).`,
      );
    }
  }
  return problems;
}

function checkCondition(key: string, def: FieldDef, fields: Readonly<Record<string, FieldDef>>) {
  const at = `fields.${key}.when`;
  const condition = def.when;
  if (!condition) return [];
  const other = fields[condition.field];
  if (condition.field === key) return [`${at}: a field cannot depend on itself.`];
  if (!other) {
    return [`${at}: no field "${condition.field}" (fields: ${Object.keys(fields).join(", ")}).`];
  }
  // A chain that leads back to this field could never be shown.
  const seen = new Set([key]);
  for (let next = other.when?.field; next !== undefined; next = fields[next]?.when?.field) {
    if (seen.has(next)) return [`${at}: conditions go round in a circle through "${next}".`];
    seen.add(next);
  }
  const values = conditionValues(condition);
  const toggle = other.kind === "checkbox" || other.kind === "switch";
  if (toggle && values.some((value) => typeof value !== "boolean")) {
    const test = "is" in condition ? "is" : "not" in condition ? "not" : "in";
    return [`${at}: "${condition.field}" is a ${other.kind}, so \`${test}\` is true or false.`];
  }
  if (isChoiceKind(other.kind) && Array.isArray(other.options)) {
    const options = other.options as readonly OptionRef[];
    const known = options.flatMap(optionTexts);
    const unknown = values.find(
      (value) =>
        typeof value === "string" && known.length === options.length && !known.includes(value),
    );
    if (unknown !== undefined) {
      return [
        `${at}: "${condition.field}" has no option ${JSON.stringify(unknown)} (options: ${known.join(", ")}).`,
      ];
    }
  }
  return [];
}

/** The values a condition names: what `is`, `not` or `in` compare with. */
function conditionValues(condition: NonNullable<FieldDef["when"]>): readonly ConditionValue[] {
  if ("is" in condition) return [condition.is];
  if ("not" in condition) return [condition.not];
  if ("in" in condition) return condition.in;
  return [];
}

/** The texts an option can be matched by, where the spec states them. */
function optionTexts(option: OptionRef): string[] {
  if (typeof option === "string") return [option];
  if ("label" in option) return [option.label];
  if ("value" in option) return [option.value];
  return [];
}

function openDef(open: OpenSpec | undefined): OpenDef | undefined {
  if (open === undefined) return undefined;
  if (open.name === undefined && open.locate === undefined) {
    throw new TypeError('open: give the button\'s name ({ name: "Add staff" }) or a locate.');
  }
  if (open.row !== undefined && (typeof open.row !== "string" || open.row === "")) {
    throw new TypeError('open.row: the record field whose value finds its row, e.g. "email".');
  }
  if (open.menu !== undefined && open.menu === "") {
    throw new TypeError('open.menu: the name of the button that opens the menu, e.g. "Actions".');
  }
  return Object.freeze({
    ...open,
    ...(open.locate !== undefined && { locate: toLocates(open.locate, "open.locate") }),
  }) as OpenDef;
}

function submitDef(submit: SubmitSpec | undefined): SubmitDef | undefined {
  if (submit === undefined) return undefined;
  if (submit.name === undefined && submit.locate === undefined && submit.press === undefined) {
    throw new TypeError(
      'submit: give the button\'s name ({ name: "Save" }), a locate, or a key to press.',
    );
  }
  const [problem] = checkTimeout("submit.timeout", submit.timeout);
  if (problem) throw new TypeError(problem);
  return Object.freeze({
    ...submit,
    ...(submit.locate !== undefined && { locate: toLocates(submit.locate, "submit.locate") }),
  }) as SubmitDef;
}

/** A success spec read into its definition: elements into lists, checked. */
export function successDefOf(success: SuccessSpec): SuccessDef {
  return successDef(success) as SuccessDef;
}

function successDef(success: SuccessSpec | undefined): SuccessDef | undefined {
  if (success === undefined) return undefined;
  const { text, url, element, gone, response, check, logic } = success;
  if ([text, url, element, gone, response, check].every((sign) => sign === undefined)) {
    throw new TypeError(
      "success: give at least one of text, url, element, gone, response or check.",
    );
  }
  if (logic !== undefined && logic !== "and" && logic !== "or") {
    throw new TypeError(`success.logic: expected "and" or "or", got ${JSON.stringify(logic)}.`);
  }
  const [problem] = checkTimeout("success.timeout", success.timeout);
  if (problem) throw new TypeError(problem);
  return Object.freeze({
    ...success,
    ...(element !== undefined && { element: toLocates(element, "success.element") }),
    ...(gone !== undefined && { gone: toLocates(gone, "success.gone") }),
  }) as SuccessDef;
}

function checkTimeout(at: string, timeout: number | undefined): string[] {
  if (timeout === undefined || (typeof timeout === "number" && timeout > 0)) return [];
  return [`${at}: milliseconds above 0, got ${String(timeout)}.`];
}

function describe(value: unknown): string {
  if (typeof value === "function") return "a function (call it: text(), not text)";
  return value === null ? "null" : typeof value;
}

export * from "./spec-types.js";

/** A request to wait for: a path alone, or a `ResponseSpec`. */
export function responseOf(spec: string | ResponseSpec): ResponseSpec {
  return Object.freeze(typeof spec === "string" ? { path: spec } : { ...spec });
}
