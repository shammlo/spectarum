import { slug } from "@spectarum/core";
import { type FileKind, makeFile } from "@spectarum/data";
import { accepts } from "./broken.js";
import {
  type Constraint,
  type FieldDef,
  type FieldValue,
  isTextKind,
  wantsCase,
} from "./fields.js";
import type { FormSpec } from "./spec.js";
import { uniqueFields } from "./spec-schema.js";
import {
  DIFFERENT,
  formatDate,
  formatDateTime,
  formatTime,
  parseDate,
  parseDateTime,
  parseTime,
} from "./values.js";

/** What a case must show after submitting. */
export type CaseExpectation =
  | { readonly accepted: true }
  | {
      readonly accepted: false;
      /** The field whose error must show. */
      readonly field: string;
      /** The error's text, when the spec gives one; otherwise any error on the field will do. */
      readonly message?: string | RegExp;
    };

/** One test of a form: fill it, change what the case is about, submit, check. */
export interface FormCase {
  /** Stable across runs: `rejects-name-of-151-characters`. */
  readonly id: string;
  /** The test's title: `rejects name of 151 characters`. */
  readonly title: string;
  /** `"valid"`: the form must accept the values. `"invalid"`: it must show an error. */
  readonly kind: "valid" | "invalid";
  /** Written by hand in `cases`, not derived from a constraint. */
  readonly custom?: true;
  /** The field the case is about; a valid case has one when it tries the field's limit. */
  readonly field?: string;
  /** The constraint the case breaks, for a derived invalid case. */
  readonly constraint?: Constraint;
  /**
   * Values set on top of a valid fill: the invalid value, and what other fields must hold for the
   * field to show. `null` leaves a field empty.
   */
  readonly set: Readonly<Record<string, FieldValue>>;
  /** What the form must do: accept the values, or show an error on a field. */
  readonly expect: CaseExpectation;
}

/** A case written by hand: values on top of a valid fill, and what the form must do with them. */
export interface CustomCase {
  /** The test's title. */
  readonly title: string;
  /** Values on top of a valid fill. `null` leaves a field empty. */
  readonly set?: Readonly<Record<string, FieldValue>>;
  /**
   * The field whose error must show, or the field and its message (a substring or a pattern).
   * Without it, the form must accept the values.
   */
  readonly error?: string | { readonly field: string; readonly message?: string | RegExp };
}

/** Which cases `formCases` derives, and the cases written by hand to add. */
export interface CaseOptions {
  /** Invalid cases only for these fields. */
  readonly fields?: readonly string[];
  /** No invalid cases for these fields. */
  readonly except?: readonly string[];
  /** Include the valid submission. Defaults to `true`. */
  readonly valid?: boolean;
  /**
   * Adds a valid case for each limit: `accepts name of 100 characters`, `accepts quantity of 1`.
   * The invalid cases only show that one past a limit is refused.
   */
  readonly boundaries?: boolean;
  /** `false` leaves out every derived case, valid and invalid: only the cases written by hand. */
  readonly generated?: false;
  /** Cases written by hand, after the derived ones. */
  readonly cases?: readonly CustomCase[];
}

/**
 * The cases a form implies: one valid submission, then one invalid case per constraint written on
 * its fields. No constraint, no case: a field that accepts any text gets none. Titles match the
 * API's negative cases, so a constraint reads the same in both: `rejects name of 151 characters`.
 *
 * Cases written by hand come last. One with an `error` must show it; one without must be
 * accepted. A field shown only `when` another holds a value gets that value too.
 *
 * @example
 * formCases(signupForm).map((c) => c.title);
 * // ["submits a valid form", "rejects missing email", "rejects email of \"not-an-email\"", …]
 *
 * formCases(productForm, {
 *   cases: [{ title: "rejects a taken SKU", set: { sku: "TAKEN-1" }, error: { field: "sku", message: /taken/ } }],
 * });
 */
export function formCases(spec: FormSpec, options: CaseOptions = {}): readonly FormCase[] {
  const keys = Object.keys(spec.fields);
  for (const wanted of [...(options.fields ?? []), ...(options.except ?? [])]) {
    if (!keys.includes(wanted)) {
      throw new TypeError(
        `formCases(${spec.name}): no field "${wanted}" (fields: ${keys.join(", ")}).`,
      );
    }
  }
  const only = options.fields ? new Set(options.fields) : undefined;
  const except = new Set(options.except);
  const generated = options.generated !== false;
  const cases: FormCase[] =
    options.valid === false || !generated
      ? []
      : [
          {
            id: "submits-a-valid-form",
            title: "submits a valid form",
            kind: "valid",
            set: {},
            expect: { accepted: true },
          },
        ];
  const ids = new Set(cases.map((c) => c.id));
  const unique = options.boundaries
    ? uniqueFields(spec.fields, spec.action ?? spec.resource)
    : new Set<string>();
  for (const [key, def] of Object.entries(spec.fields)) {
    if (!generated || (only && !only.has(key)) || except.has(key)) continue;
    const shown = conditionsFor(key, spec);
    for (const draft of options.boundaries
      ? limitDrafts(key, def, Boolean(def.unique) || unique.has(key))
      : []) {
      if (!wantsCase(def, draft.constraint)) continue;
      const id = slug(draft.title);
      if (ids.has(id)) continue; // a field with one valid length has one limit
      ids.add(id);
      cases.push({
        id,
        title: draft.title,
        kind: "valid",
        field: key,
        set: { ...shown, [key]: draft.value },
        expect: { accepted: true },
      });
    }
    for (const draft of invalidDrafts(key, def)) {
      if (!wantsCase(def, draft.constraint)) continue;
      const id = slug(draft.title);
      if (ids.has(id)) continue; // two constraints that imply the same value are one case
      ids.add(id);
      const message = def.messages[draft.constraint] ?? def.message;
      cases.push({
        id,
        title: draft.title,
        kind: "invalid",
        field: key,
        constraint: draft.constraint,
        set: { ...shown, [key]: draft.value },
        expect: { accepted: false, field: key, ...(message !== undefined && { message }) },
      });
    }
  }
  for (const [i, input] of (options.cases ?? []).entries()) {
    const custom = customCase(spec, input, `formCases(${spec.name}): cases[${i}]`);
    if (ids.has(custom.id)) {
      throw new TypeError(
        `formCases(${spec.name}): cases[${i}] "${custom.title}" has the title of another case; give it its own.`,
      );
    }
    ids.add(custom.id);
    cases.push(custom);
  }
  return cases;
}

function customCase(spec: FormSpec, input: CustomCase, at: string): FormCase {
  const keys = Object.keys(spec.fields);
  if (typeof input?.title !== "string" || slug(input.title) === "") {
    throw new TypeError(`${at}: a case needs a title with letters or digits.`);
  }
  const known = (key: string, where: string) => {
    if (!keys.includes(key)) {
      throw new TypeError(`${at}.${where}: no field "${key}" (fields: ${keys.join(", ")}).`);
    }
  };
  for (const key of Object.keys(input.set ?? {})) known(key, "set");
  const error =
    typeof input.error === "string" ? { field: input.error } : (input.error ?? undefined);
  if (error) known(error.field, "error");
  // The field with the error must show, and so must every field set.
  const shown: Record<string, FieldValue> = {};
  for (const key of [...Object.keys(input.set ?? {}), ...(error ? [error.field] : [])]) {
    Object.assign(shown, conditionsFor(key, spec));
  }
  return {
    id: slug(input.title),
    title: input.title,
    kind: error ? "invalid" : "valid",
    custom: true,
    ...(error && { field: error.field }),
    set: { ...shown, ...input.set },
    expect: error
      ? {
          accepted: false,
          field: error.field,
          ...(error.message !== undefined && { message: error.message }),
        }
      : { accepted: true },
  };
}

/** What every field this one depends on must hold for it to show. Runners fill in spec order. */
function conditionsFor(key: string, spec: FormSpec): Record<string, FieldValue> {
  const chain: Record<string, FieldValue> = {};
  for (
    let condition = spec.fields[key]?.when;
    condition;
    condition = spec.fields[condition.field]?.when
  ) {
    const value = holding(condition, spec.fields[condition.field]);
    if (value !== undefined) chain[condition.field] = value;
  }
  return chain;
}

/**
 * A value that makes the condition hold, or `undefined` when the field's valid value already
 * does (`filled`) or none can be told from the spec (`not` on a field without listed options).
 */
function holding(
  condition: NonNullable<FieldDef["when"]>,
  other: FieldDef | undefined,
): FieldValue | undefined {
  if ("is" in condition) return condition.is;
  if ("in" in condition) return condition.in[0];
  if ("empty" in condition) return null;
  if ("filled" in condition) {
    return other?.kind === "checkbox" || other?.kind === "switch" ? true : undefined;
  }
  const not = condition.not;
  if (typeof not === "boolean") return !not;
  const options = Array.isArray(other?.options) ? (other.options as readonly FieldValue[]) : [];
  const text = (option: FieldValue) =>
    typeof option === "string"
      ? option
      : option !== null && typeof option === "object" && "label" in option
        ? String(option.label)
        : option !== null && typeof option === "object" && "value" in option
          ? String(option.value)
          : undefined;
  const another = options.find((option) => {
    const shown = text(option);
    return shown !== undefined && shown.toLowerCase() !== String(not).toLowerCase();
  });
  return another === undefined ? undefined : (text(another) as string);
}

interface Draft {
  readonly constraint: Constraint;
  readonly title: string;
  readonly value: FieldValue;
}

function invalidDrafts(key: string, def: FieldDef): Draft[] {
  const drafts: Draft[] = [];
  if (def.required) drafts.push(requiredDraft(key, def));
  if (def.notBlank) {
    // Spaces as long as the field's length rules allow, so the case is about blankness alone.
    const length = Math.min(Math.max(def.minLength ?? 0, 3), def.maxLength ?? 3);
    drafts.push({ constraint: "blank", title: `rejects blank ${key}`, value: " ".repeat(length) });
  }
  if (def.matches !== undefined) {
    drafts.push({
      constraint: "matches",
      title: `rejects ${key} that does not match ${def.matches}`,
      value: DIFFERENT,
    });
  }
  if (isTextKind(def.kind)) drafts.push(...textDrafts(key, def));
  if (def.kind === "number") drafts.push(...numberDrafts(key, def));
  if (def.kind === "date" || def.kind === "time" || def.kind === "datetime") {
    drafts.push(...dateDrafts(key, def));
  }
  if (def.kind === "file") drafts.push(...fileDrafts(key, def));
  return drafts;
}

/** Plain text: no format, so any characters of the right number will do. */
const PLAIN: ReadonlySet<FieldDef["kind"]> = new Set(["text", "textarea", "search"]);

/** The length a value unique to the test fits in, with room for a long run id. */
const UNIQUE_LENGTH = 40;

/**
 * The field exactly at each of its limits. Left out where a value of ours may break another rule:
 * a pattern, a password's own rules, or a unique field too short to differ from other tests'.
 */
function limitDrafts(key: string, def: FieldDef, unique: boolean): Draft[] {
  const drafts: Draft[] = [];
  const add = (constraint: Constraint, what: string, value: FieldValue) =>
    drafts.push({ constraint, title: `accepts ${key} of ${what}`, value });
  if (PLAIN.has(def.kind) && !def.pattern && def.matches === undefined) {
    const text = (constraint: "minLength" | "maxLength", length: number | undefined) => {
      if (length === undefined || length < 1 || (unique && length < UNIQUE_LENGTH)) return;
      add(constraint, `${length} character${length === 1 ? "" : "s"}`, "x".repeat(length));
    };
    text("minLength", def.minLength);
    text("maxLength", def.maxLength);
  }
  if (def.kind === "number") {
    if (typeof def.min === "number") add("min", String(def.min), def.min);
    if (typeof def.max === "number") add("max", String(def.max), def.max);
  }
  if (def.kind === "date" || def.kind === "time" || def.kind === "datetime") {
    if (typeof def.min === "string") add("min", JSON.stringify(def.min), def.min);
    if (typeof def.max === "string") add("max", JSON.stringify(def.max), def.max);
  }
  return drafts;
}

function requiredDraft(key: string, def: FieldDef): Draft {
  const toggle = def.kind === "checkbox" || def.kind === "switch";
  return {
    constraint: "required",
    title: toggle ? `rejects unchecked ${key}` : `rejects missing ${key}`,
    value: toggle ? false : null,
  };
}

/** Values a format check rejects; malformed, but text any input can hold. */
const MALFORMED: Readonly<Partial<Record<FieldDef["kind"], string>>> = {
  email: "not-an-email",
  url: "not-a-url",
};

function textDrafts(key: string, def: FieldDef): Draft[] {
  const drafts: Draft[] = [];
  const min = def.minLength ?? 0;
  const max = def.maxLength;
  // Browsers let an empty optional field through, whatever its minlength, and so do most forms:
  // a length of 0 is the required case, not this one.
  if (min > 1) drafts.push(lengthDraft(key, "minLength", min - 1));
  if (max !== undefined) drafts.push(lengthDraft(key, "maxLength", max + 1));
  const malformed = MALFORMED[def.kind];
  if (malformed !== undefined) {
    drafts.push({
      constraint: "format",
      title: `rejects ${key} of "${malformed}"`,
      value: malformed,
    });
  }
  if (def.pattern) {
    // A value of a valid length, so the form reports the pattern and not the length.
    const pattern = def.pattern;
    const length = Math.max(min, Math.min(max ?? 3, 3), 1);
    const value = ["!", "-", " ", "x"].map((c) => c.repeat(length)).find((v) => !pattern.test(v));
    if (value !== undefined) {
      drafts.push({
        constraint: "pattern",
        title: `rejects ${key} of ${JSON.stringify(value)}`,
        value,
      });
    }
  }
  return drafts;
}

function lengthDraft(key: string, constraint: "minLength" | "maxLength", length: number): Draft {
  return { constraint, title: `rejects ${key} of ${length} characters`, value: "x".repeat(length) };
}

function numberDrafts(key: string, def: FieldDef): Draft[] {
  // One step past a bound, so the value fails the range and not the step.
  const step = def.step ?? 1;
  const drafts: Draft[] = [];
  if (typeof def.min === "number") drafts.push(boundDraft(key, "min", round(def.min - step)));
  if (typeof def.max === "number") drafts.push(boundDraft(key, "max", round(def.max + step)));
  return drafts;
}

function dateDrafts(key: string, def: FieldDef): Draft[] {
  const unit = {
    date: { parse: parseDate, format: formatDate },
    time: { parse: parseTime, format: formatTime },
    datetime: { parse: parseDateTime, format: formatDateTime },
  }[def.kind as "date" | "time" | "datetime"];
  const drafts: Draft[] = [];
  // A day before or after for dates; a minute for times. A time of 00:00 has nothing before it.
  if (typeof def.min === "string" && !(def.kind === "time" && unit.parse(def.min) === 0)) {
    drafts.push(boundDraft(key, "min", unit.format(unit.parse(def.min) - 1)));
  }
  if (typeof def.max === "string" && !(def.kind === "time" && unit.parse(def.max) === 1439)) {
    drafts.push(boundDraft(key, "max", unit.format(unit.parse(def.max) + 1)));
  }
  return drafts;
}

function boundDraft(key: string, constraint: "min" | "max", value: number | string): Draft {
  return { constraint, title: `rejects ${key} of ${JSON.stringify(value)}`, value };
}

/** Removes float noise: `0.1 + 0.2` → `0.3`. */
function round(value: number): number {
  return Number(value.toPrecision(12));
}

/** Files to try against `accept`, in order: the first of a type the field does not accept. */
const WRONG_FILES: readonly { kind: FileKind; type: string; extension: string }[] = [
  { kind: "text", type: "text/plain", extension: ".txt" },
  { kind: "pdf", type: "application/pdf", extension: ".pdf" },
  { kind: "image", type: "image/png", extension: ".png" },
];

function fileDrafts(key: string, def: FieldDef): Draft[] {
  const drafts: Draft[] = [];
  const accept = def.accept;
  // Browsers only use accept to filter the file picker; setting files bypasses it, so the app
  // must check the type itself.
  if (accept) {
    const wrong = WRONG_FILES.find((file) => !accepts(accept, file.type, file.extension));
    if (wrong) {
      drafts.push({
        constraint: "accept",
        title: `rejects ${key} of type ${wrong.type}`,
        value: makeFile(wrong.kind),
      });
    }
  }
  const right = WRONG_FILES.find((file) => !accept || accepts(accept, file.type, file.extension));
  if (def.maxSize !== undefined && right) {
    const base = makeFile(right.kind);
    const padding = new Uint8Array(Math.max(0, def.maxSize + 1 - base.size));
    drafts.push({
      constraint: "maxSize",
      title: `rejects ${key} over ${bytes(def.maxSize)}`,
      value: new File([base, padding], base.name, { type: base.type }),
    });
  }
  if (def.maxFiles !== undefined && right) {
    const count = def.maxFiles + 1;
    drafts.push({
      constraint: "maxFiles",
      title: `rejects ${count} files in ${key}`,
      value: Array.from({ length: count }, (_, i) => renamed(makeFile(right.kind), i)),
    });
  }
  return drafts;
}

/** Distinct names, so a form that drops duplicates still gets every file. */
function renamed(file: File, index: number): File {
  return new File([file], file.name.replace(/(\.\w+)$/, `-${index + 1}$1`), { type: file.type });
}

/** `5242880` → "5 MB", `1536` → "1.5 KB", `100` → "100 bytes". */
function bytes(count: number): string {
  for (const [unit, size] of [
    ["GB", 1024 ** 3],
    ["MB", 1024 ** 2],
    ["KB", 1024],
  ] as const) {
    if (count >= size) return `${Number((count / size).toFixed(1))} ${unit}`;
  }
  return `${count} bytes`;
}
