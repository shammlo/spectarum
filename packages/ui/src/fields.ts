import type {
  ChoiceField,
  ChoiceLocators,
  ChoiceOptions,
  Condition,
  Constraint,
  DateField,
  Field,
  FieldDef,
  FieldKind,
  FieldOptions,
  FileField,
  GeneratedOptions,
  NumberField,
  OptionRef,
  OptionsInput,
  PhoneOptions,
  TextField,
  ToggleField,
  ValueInput,
} from "./field-types.js";
import { toLocates } from "./locator.js";

/** What a condition can test, besides the field it watches. */
const CONDITION_TESTS = ["is", "not", "in", "filled", "empty"] as const;

const TEXT_KINDS: ReadonlySet<FieldKind> = new Set([
  "text",
  "email",
  "password",
  "url",
  "phone",
  "search",
  "textarea",
]);

const DATE_KINDS: ReadonlySet<FieldKind> = new Set(["date", "time", "datetime"]);

const NUMBER_KINDS: ReadonlySet<FieldKind> = new Set(["number"]);

const BOUND_KINDS: ReadonlySet<FieldKind> = new Set([...NUMBER_KINDS, ...DATE_KINDS]);

const CHOICE_KINDS: ReadonlySet<FieldKind> = new Set(["select", "multiselect", "radio"]);

const FORMAT_KINDS: ReadonlySet<FieldKind> = new Set(["email", "url"]);

const FILE_KINDS: ReadonlySet<FieldKind> = new Set(["file"]);

const GENERATED_KINDS: ReadonlySet<FieldKind> = new Set([...TEXT_KINDS, ...NUMBER_KINDS]);

const DATE_EXAMPLES: Readonly<Record<string, string>> = {
  date: "2024-01-31",
  time: "09:00",
  datetime: "2024-01-31T09:00",
};

const DATE_FORMATS: Readonly<Record<string, RegExp>> = {
  date: /^\d{4}-\d{2}-\d{2}$/,
  time: /^\d{2}:\d{2}$/,
  datetime: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
};

export function isTextKind(kind: FieldKind): boolean {
  return TEXT_KINDS.has(kind);
}

export function isDateKind(kind: FieldKind): boolean {
  return DATE_KINDS.has(kind);
}

export function isChoiceKind(kind: FieldKind): boolean {
  return CHOICE_KINDS.has(kind);
}

/** Whether a constraint of this field gives an invalid case. */
export function wantsCase(def: FieldDef, constraint: Constraint): boolean {
  const { cases } = def;
  if (typeof cases === "boolean") return cases;
  return "only" in cases ? cases.only.includes(constraint) : !cases.except.includes(constraint);
}

/** One class behind every builder; the exported types show each kind only its own methods. */
class FieldBuilder {
  constructor(readonly def: FieldDef) {}

  private next(changes: Partial<FieldDef>): FieldBuilder {
    return new FieldBuilder(Object.freeze({ ...this.def, ...changes }));
  }

  private message(constraint: Constraint, message: string | RegExp | undefined) {
    return message === undefined
      ? this.def.messages
      : { ...this.def.messages, [constraint]: message };
  }

  required(message?: string | RegExp) {
    return this.next({
      required: true,
      optional: false,
      messages: this.message("required", message),
    });
  }

  optional() {
    return this.next({ required: false, optional: true });
  }

  when(condition: Condition) {
    if (typeof condition?.field !== "string" || condition.field === "") {
      throw new TypeError(`when() needs the field to watch: when({ field: "plan", is: "Team" }).`);
    }
    const tests = CONDITION_TESTS.filter((test) => test in condition);
    if (tests.length !== 1) {
      throw new TypeError(
        `when() takes one of ${CONDITION_TESTS.join(", ")} besides the field; got ${tests.length === 0 ? "none" : tests.join(" and ")}.`,
      );
    }
    if ("in" in condition && (!Array.isArray(condition.in) || condition.in.length === 0)) {
      throw new TypeError(`when(): \`in\` is a list of values: { field: "plan", in: ["Team"] }.`);
    }
    if (
      ("filled" in condition && condition.filled !== true) ||
      ("empty" in condition && condition.empty !== true)
    ) {
      throw new TypeError(
        `when(): \`filled\` and \`empty\` are true: { field: "company", filled: true }.`,
      );
    }
    return this.next({
      when: Object.freeze({
        ...condition,
        ...("in" in condition && { in: Object.freeze([...condition.in]) }),
      }) as Condition,
    });
  }

  /**
   * The field must hold more than spaces. A value of spaces only (`"   "`) is an invalid case:
   * browsers let it through `required`, so the app must check it.
   */
  notBlank(message?: string | RegExp) {
    this.only("notBlank", TEXT_KINDS);
    return this.next({ notBlank: true, messages: this.message("blank", message) });
  }

  /**
   * The field must equal another one, by key: a password's confirmation. A valid fill copies
   * that field's value; a different value is an invalid case.
   */
  matches(field: string, message?: string | RegExp) {
    this.only("matches", TEXT_KINDS);
    if (typeof field !== "string" || field === "") {
      throw new TypeError(`matches() needs the field to equal: matches("password").`);
    }
    return this.next({ matches: field, messages: this.message("matches", message) });
  }

  value(value: ValueInput) {
    return this.next({ value });
  }

  noCases(constraints?: readonly Constraint[]) {
    if (!constraints) return this.next({ cases: false });
    const { cases } = this.def;
    // Narrows what the field already gives: no case comes back that `cases` left out.
    if (cases === false) return this;
    if (typeof cases === "object" && "only" in cases) {
      const only = cases.only.filter((constraint) => !constraints.includes(constraint));
      return this.next({ cases: Object.freeze({ only: Object.freeze(only) }) });
    }
    const except = typeof cases === "object" ? [...cases.except, ...constraints] : [...constraints];
    return this.next({ cases: Object.freeze({ except: Object.freeze(except) }) });
  }

  with(options: GeneratedOptions & ChoiceOptions) {
    const changes = fromOptions(this.def.kind, options);
    // `open`, `listbox` and `option` change one at a time, as the other options do.
    const choice =
      changes.choice && this.def.choice
        ? Object.freeze({ ...this.def.choice, ...changes.choice })
        : changes.choice;
    return this.next({ ...changes, ...(choice && { choice }) });
  }

  minLength(length: number, message?: string | RegExp) {
    this.only("minLength", TEXT_KINDS);
    expectCount("minLength", length);
    return this.next({ minLength: length, messages: this.message("minLength", message) });
  }

  maxLength(length: number, message?: string | RegExp) {
    this.only("maxLength", TEXT_KINDS);
    expectCount("maxLength", length);
    return this.next({ maxLength: length, messages: this.message("maxLength", message) });
  }

  pattern(pattern: RegExp, message?: string | RegExp) {
    this.only("pattern", TEXT_KINDS);
    if (!(pattern instanceof RegExp)) throw new TypeError("pattern() takes a RegExp.");
    // A global or sticky RegExp remembers where it stopped; tests must not depend on that.
    const plain = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ""));
    return this.next({ pattern: plain, messages: this.message("pattern", message) });
  }

  formatMessage(message: string | RegExp) {
    this.only("formatMessage", FORMAT_KINDS);
    return this.next({ messages: this.message("format", message) });
  }

  min(value: number | string, message?: string | RegExp) {
    this.expectBound("min", value);
    return this.next({ min: value, messages: this.message("min", message) });
  }

  max(value: number | string, message?: string | RegExp) {
    this.expectBound("max", value);
    return this.next({ max: value, messages: this.message("max", message) });
  }

  step(step: number) {
    this.only("step", NUMBER_KINDS);
    if (!(typeof step === "number" && step > 0 && Number.isFinite(step))) {
      throw new RangeError(`step() takes a positive number, got ${String(step)}.`);
    }
    return this.next({ step });
  }

  options(options: OptionsInput) {
    this.only("options", CHOICE_KINDS);
    if (typeof options === "function") return this.next({ options });
    if (!Array.isArray(options) || options.length === 0) {
      throw new TypeError("options() takes at least one option, or a function that loads them.");
    }
    options.forEach(checkOption);
    return this.next({ options: Object.freeze([...options]) });
  }

  exclude(options: readonly (string | RegExp)[]) {
    this.only("exclude", CHOICE_KINDS);
    if (!Array.isArray(options) || options.length === 0) {
      throw new TypeError("exclude() takes at least one option text or pattern.");
    }
    return this.next({ exclude: Object.freeze([...options]) });
  }

  accept(types: readonly string[], message?: string | RegExp) {
    this.only("accept", FILE_KINDS);
    if (!Array.isArray(types) || types.length === 0) {
      throw new TypeError('accept() takes media types: accept(["image/png"]).');
    }
    return this.next({
      accept: Object.freeze([...types]),
      messages: this.message("accept", message),
    });
  }

  multiple() {
    this.only("multiple", FILE_KINDS);
    return this.next({ multiple: true });
  }

  maxSize(bytes: number, message?: string | RegExp) {
    this.only("maxSize", FILE_KINDS);
    if (!(Number.isInteger(bytes) && bytes > 0)) {
      throw new RangeError(`maxSize() takes a whole number of bytes, got ${String(bytes)}.`);
    }
    return this.next({ maxSize: bytes, messages: this.message("maxSize", message) });
  }

  maxFiles(count: number, message?: string | RegExp) {
    this.only("maxFiles", FILE_KINDS);
    if (!(Number.isInteger(count) && count > 0)) {
      throw new RangeError(`maxFiles() takes a whole number from 1, got ${String(count)}.`);
    }
    return this.next({
      maxFiles: count,
      multiple: true,
      messages: this.message("maxFiles", message),
    });
  }

  /** The types already keep each method to its kinds; this catches plain JavaScript. */
  private only(method: string, kinds: ReadonlySet<FieldKind>) {
    if (!kinds.has(this.def.kind)) {
      throw new TypeError(
        `${method}() is for ${[...kinds].join(", ")} fields, not ${this.def.kind}.`,
      );
    }
  }

  private expectBound(method: string, value: number | string) {
    this.only(method, BOUND_KINDS);
    const { kind } = this.def;
    if (kind === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
      throw new TypeError(
        `${method}() on a number field takes a number, got ${JSON.stringify(value)}.`,
      );
    }
    if (isDateKind(kind) && !(typeof value === "string" && DATE_FORMATS[kind]?.test(value))) {
      throw new TypeError(
        `${method}() on a ${kind} field takes "${DATE_EXAMPLES[kind]}", got ${JSON.stringify(value)}.`,
      );
    }
  }
}

function expectCount(method: string, value: number) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${method}() takes a whole number of characters, got ${String(value)}.`);
  }
}

function checkOption(option: OptionRef, index: number) {
  if (typeof option === "string") return;
  const keys = typeof option === "object" && option !== null ? Object.keys(option) : [];
  const known = ["label", "value", "index", "match", "path", "any"];
  if (keys.length !== 1 || !known.includes(keys[0] as string)) {
    throw new TypeError(
      `options[${index}]: expected a label, or one of { ${known.join(" | ")} }, got ${JSON.stringify(option)}.`,
    );
  }
  if ("path" in option && (!Array.isArray(option.path) || option.path.length === 0)) {
    throw new TypeError(
      `options[${index}]: path lists each level, e.g. { path: ["Europe", "Germany"] }.`,
    );
  }
}

const OPTION_KEYS = new Set([
  "label",
  "locate",
  "container",
  "error",
  "message",
  "property",
  "value",
  "fill",
  "input",
  "clear",
  "beforeFill",
  "afterFill",
  "timeout",
  "cases",
]);

const GENERATED_KEYS = new Set(["faker", "unique"]);

const CHOICE_KEYS = new Set(["open", "listbox", "option"]);

const CHOICE_DATA_KEYS = new Set(["optionLabel", "resource"]);

/** Builder options as field data, checked so a typo fails when the spec loads. */
function fromOptions(
  kind: FieldKind,
  options: FieldOptions & GeneratedOptions & ChoiceOptions & PhoneOptions,
) {
  for (const key of Object.keys(options)) {
    const fits =
      OPTION_KEYS.has(key) ||
      (GENERATED_KEYS.has(key) && GENERATED_KINDS.has(kind)) ||
      (key === "phone" && kind === "phone") ||
      ((CHOICE_KEYS.has(key) || CHOICE_DATA_KEYS.has(key)) && CHOICE_KINDS.has(kind));
    if (!fits) {
      const hint = key === "selector" ? ' Use locate: "<css>".' : "";
      throw new TypeError(`A ${kind} field has no option "${key}".${hint}`);
    }
  }
  const { timeout, input } = options;
  if (timeout !== undefined && !(typeof timeout === "number" && timeout > 0)) {
    throw new RangeError(`timeout is in milliseconds, above 0; got ${String(timeout)}.`);
  }
  if (input !== undefined && input !== "fill" && input !== "type") {
    throw new TypeError(`input is "fill" or "type", got ${JSON.stringify(input)}.`);
  }
  const choice: ChoiceLocators = {
    ...(options.open !== undefined && { open: options.open }),
    ...(options.listbox !== undefined && { listbox: options.listbox }),
    ...(options.option !== undefined && { option: options.option }),
  };
  const { locate, error } = options;
  const rest: Record<string, unknown> = { ...options };
  for (const key of ["locate", "error", ...CHOICE_KEYS]) delete rest[key];
  // A phone() builder is its hint, `{ phone: shape }`; the def keeps the shape.
  const shape = options.phone;
  if (shape !== undefined) rest.phone = "phone" in shape ? shape.phone : shape;
  return {
    ...rest,
    ...(locate !== undefined && { locate: toLocates(locate, "locate") }),
    ...(error !== undefined && { error: toLocates(error, "error") }),
    ...(Object.keys(choice).length > 0 && { choice: Object.freeze(choice) }),
  } as Partial<FieldDef>;
}

function build<T>(kind: FieldKind, options: FieldOptions = {}): T {
  const def: FieldDef = Object.freeze({
    kind,
    required: false,
    clear: true,
    cases: true,
    messages: Object.freeze({}),
    ...fromOptions(kind, options),
  });
  return new FieldBuilder(def) as T;
}

/** A single-line text input. */
export const text = (options?: GeneratedOptions) => build<TextField>("text", options);

/** An email input; a malformed address is an invalid case. */
export const email = (options?: GeneratedOptions) => build<TextField>("email", options);

/** A password input; the value is masked in every message. */
export const password = (options?: GeneratedOptions) => build<TextField>("password", options);

/** A URL input; a malformed URL is an invalid case. */
export const url = (options?: GeneratedOptions) => build<TextField>("url", options);

/** A phone number input (`type="tel"`). */
export const phone = (options?: PhoneOptions) => build<TextField>("phone", options);

/** A search input (`type="search"`). */
export const search = (options?: GeneratedOptions) => build<TextField>("search", options);

/** A multi-line text input. */
export const textarea = (options?: GeneratedOptions) => build<TextField>("textarea", options);

/** A number input. */
export const number = (options?: GeneratedOptions) => build<NumberField>("number", options);

/** A date: `"2024-01-31"`. */
export const date = (options?: FieldOptions) => build<DateField>("date", options);

/** A time of day: `"09:30"`. */
export const time = (options?: FieldOptions) => build<DateField>("time", options);

/** A local date and time: `"2024-01-31T09:30"`. */
export const datetime = (options?: FieldOptions) => build<DateField>("datetime", options);

/** A native select, or a combobox that follows the WAI-ARIA pattern; nested options by `path`. */
export const select = (options?: ChoiceOptions) => build<ChoiceField>("select", options);

/** A select that takes several options, native or a combobox that follows the WAI-ARIA pattern. */
export const multiselect = (options?: ChoiceOptions) => build<ChoiceField>("multiselect", options);

/** A radio group, found by its legend or group label. */
export const radio = (options?: ChoiceOptions) => build<ChoiceField>("radio", options);

/** A single checkbox; `required()` means it must be checked. */
export const checkbox = (options?: FieldOptions) => build<ToggleField>("checkbox", options);

/** A switch: `role="switch"`, native or custom. */
export const toggle = (options?: FieldOptions) => build<ToggleField>("switch", options);

/** A colour input: `"#3d3df5"`. */
export const color = (options?: FieldOptions) => build<ToggleField>("color", options);

/** A file input; a valid value is a small generated file. */
export const file = (options?: FieldOptions) => build<FileField>("file", options);

/**
 * Every field builder in one object, for specs that read better with a prefix:
 * `field.text({ faker: "person.firstName" }).required()`. The same builders as the named exports.
 */
export const field = Object.freeze({
  text,
  email,
  password,
  url,
  phone,
  search,
  textarea,
  number,
  date,
  time,
  datetime,
  select,
  multiselect,
  radio,
  checkbox,
  toggle,
  color,
  file,
});

export function isField(value: unknown): value is Field {
  return value instanceof FieldBuilder;
}

export * from "./field-types.js";
