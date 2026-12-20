import type { PhoneShape, Resource } from "@spectarum/core";
import type { FakerPath, PhoneBuilder, Random } from "@spectarum/data";
import type { Control, Locate, LocateFn, RunnerContext, Where } from "./locator.js";

/** What a field is, which decides how it is filled and which cases its constraints imply. */
export type FieldKind =
  | "text"
  | "email"
  | "password"
  | "url"
  | "phone"
  | "search"
  | "textarea"
  | "number"
  | "date"
  | "time"
  | "datetime"
  | "select"
  | "multiselect"
  | "radio"
  | "checkbox"
  | "switch"
  | "color"
  | "file";

/** A constraint a field can have; each one implies an invalid case. */
export type Constraint =
  | "required"
  | "minLength"
  | "maxLength"
  | "pattern"
  | "format"
  | "min"
  | "max"
  | "accept"
  | "maxSize"
  | "maxFiles"
  | "blank"
  | "matches";

/**
 * An option of a select, multiselect or radio group:
 * - `"Team"` or `{ label: "Team" }`: by its text. A plain string that is no option's text is
 *   matched by value too, as an API sends it (`"team"` picks "Team" when its value is `team`).
 * - `{ value: "team" }`: by its value attribute.
 * - `{ index: 2 }`: by position, from 0, placeholders not counted.
 * - `{ match: /engineer/i }`: the first whose text matches.
 * - `{ path: ["Europe", "Germany", "Berlin"] }`: nested options: a group, a submenu or a tree,
 *   opened level by level.
 * - `{ any: 0.42 }`: any option the page offers, picked by a number in [0, 1) so the choice is
 *   seeded. This is what fields with no `options` get, so options loaded from an API need nothing.
 */
export type OptionRef =
  | string
  | { readonly label: string }
  | { readonly value: string }
  | { readonly index: number }
  | { readonly match: RegExp }
  | { readonly path: readonly (string | RegExp)[] }
  | { readonly any: number };

/**
 * A value to put in a field. `null` leaves it empty: a blank text field, an unchecked checkbox,
 * no option chosen, no file. A file field takes a `File` (`makeFile("pdf")`), a path relative
 * to where the tests run (`"fixtures/contract.pdf"`), a `URL`
 * (`new URL("./contract.pdf", import.meta.url)`, relative to the spec), or a list of them.
 */
export type FieldValue =
  | string
  | number
  | boolean
  | File
  | URL
  | OptionRef
  | readonly OptionRef[]
  | readonly (File | URL | string)[]
  | null;

/** What `value` and `options` functions receive. */
export type ValueContext = {
  /** Seeded for this field and this case. */
  readonly random: Random;
  /** A value unique to this run, e.g. for fields the backend keeps unique. */
  readonly unique: (label?: string) => string;
  /** The values of the fields before this one, e.g. to pick a city in the chosen country. */
  readonly values: Readonly<Record<string, FieldValue>>;
} & RunnerContext;

/** A field's value, or a function that makes it; it may be async, e.g. to read it from the API. */
export type ValueInput = FieldValue | ((context: ValueContext) => FieldValue | Promise<FieldValue>);

/** The options a valid value is picked from, or a function that loads them, e.g. from the API. */
export type OptionsInput =
  | readonly OptionRef[]
  | ((context: ValueContext) => readonly OptionRef[] | Promise<readonly OptionRef[]>);

/**
 * Fills a field the standard way cannot, e.g. a date picker with its own calendar. `context`
 * has every field's value for this fill, so one widget can set several of them: a map pin
 * that places `latitude` and `longitude` is the latitude field's fill, reading
 * `context.values.longitude` (the longitude field's fill does nothing).
 */
export type CustomFill = (
  control: Control,
  value: FieldValue,
  context: CustomFillContext,
) => unknown;

/** What a custom fill receives besides the value: the field and every field's value. */
export type CustomFillContext = {
  /** The field being filled. */
  readonly key: string;
  /** Every field's value in this fill, cases' wrong values included. */
  readonly values: Readonly<Record<string, FieldValue>>;
} & RunnerContext;

/** Runs before or after a field is filled: wait for options to load, close a popup, blur. */
export type FillHook = (control: Control, value: FieldValue) => unknown;

/**
 * The label of the option for a record a field's `dependsOn` filled: `(category) => category.name`.
 * A pattern picks the first option whose text matches, for options that show more than a name
 * (`(product) => new RegExp(`^${product.name}`)`). Without it, the option is picked by its
 * value, the record's id.
 */
export type OptionLabel = (record: Readonly<Record<string, unknown>>) => unknown;

/**
 * Shows the field only when another one holds a value. Exactly one test besides `field`:
 * - `{ field: "plan", is: "Team" }`: holds that value (an option's label or value, `true` for
 *   checked);
 * - `{ field: "plan", not: "Free" }`: holds anything else;
 * - `{ field: "plan", in: ["Team", "Business"] }`: holds one of these;
 * - `{ field: "company", filled: true }`: has a value, or is checked;
 * - `{ field: "company", empty: true }`: has none.
 */
export type Condition = { readonly field: string } & (
  | { readonly is: ConditionValue }
  | { readonly not: ConditionValue }
  | { readonly in: readonly ConditionValue[] }
  | { readonly filled: true }
  | { readonly empty: true }
);

/** A value a condition compares with: an option's label or value, text, a number, or checked. */
export type ConditionValue = string | number | boolean;

/** Which of a field's constraints give invalid cases: all, none, or some. */
export type CaseChoice =
  | boolean
  | { readonly only: readonly Constraint[] }
  | { readonly except: readonly Constraint[] };

/** Where a choice field's options are, for kits that do not follow the ARIA patterns. */
export interface ChoiceLocators {
  /** What to click to open the options. Defaults to the field itself. */
  readonly open?: Where;
  /** The popup that holds the options. Defaults to the listbox the field controls. */
  readonly listbox?: Where;
  /** One option inside the popup, as a CSS selector. Defaults to `role=option` (and `treeitem`, `menuitem`). */
  readonly option?: string;
}

/** A field as data. Built with `text()`, `select()` and the other builders. */
export interface FieldDef {
  /** Which builder made it: `"text"`, `"select"`, `"file"`… */
  readonly kind: FieldKind;
  /** Its accessible name: the label text. Defaults to the field's key in words (`firstName` → "First name"). */
  readonly label?: string | RegExp;
  /** How to find it. When given, it replaces the standard rules. */
  readonly locate?: readonly (Locate | LocateFn)[];
  /** The element around the field and its messages, where its error is looked for. */
  readonly container?: string | Locate;
  /** Where its error shows. When given, it replaces the standard rules. */
  readonly error?: readonly (Locate | LocateFn)[];
  /** The error text for every constraint that does not set its own. */
  readonly message?: string | RegExp;
  /**
   * The property of the spec's `resource` this field fills, or a dotted path into it
   * (`shippingAddress.city`, `items.0.quantity`). Defaults to the field's key.
   */
  readonly property?: string;
  /** Must be filled; a missing value is an invalid case. */
  readonly required: boolean;
  /** Must hold more than spaces: `notBlank()`. A value of spaces only is an invalid case. */
  readonly notBlank?: boolean;
  /**
   * Must equal another field, by key: a password's confirmation, `matches("password")`. A valid
   * fill copies that field's value; a different one is an invalid case.
   */
  readonly matches?: string;
  /** `optional()` was called, so a resource's schema cannot make the field required. */
  readonly optional?: boolean;
  /** The fewest characters; one fewer is an invalid case. */
  readonly minLength?: number;
  /** The most characters; one more is an invalid case. */
  readonly maxLength?: number;
  /** The pattern a value must match; a value that does not is an invalid case. */
  readonly pattern?: RegExp;
  /** A number for number fields, `"2024-01-31"` for dates, `"09:00"` for times. */
  readonly min?: number | string;
  /** The largest value, in the same form as `min`; a larger one is an invalid case. */
  readonly max?: number | string;
  /** The step between valid numbers: `0.01` for prices, `1` for whole numbers. */
  readonly step?: number;
  /** The options a valid value is picked from: a list, or a function that loads them. */
  readonly options?: OptionsInput;
  /** The option's label for a record a `dependsOn` filled: `(category) => category.name`. */
  readonly optionLabel?: OptionLabel;
  /** The resource whose record the field's id names, when no `dependsOn` field says so. */
  readonly resource?: Resource;
  /** Options never picked for a valid value, e.g. `["Admin"]` or `[/archived/i]`. */
  readonly exclude?: readonly (string | RegExp)[];
  /** Where a choice field's options are, for kits that do not follow ARIA. */
  readonly choice?: ChoiceLocators;
  /** Media types a file field accepts: `["image/png", "image/jpeg"]`. */
  readonly accept?: readonly string[];
  /** A file field takes several files. */
  readonly multiple?: boolean;
  /** The largest file a file field takes, in bytes. */
  readonly maxSize?: number;
  /** The most files a file field takes; one more is an invalid case. */
  readonly maxFiles?: number;
  /** The value to fill, instead of one made from the constraints. */
  readonly value?: ValueInput;
  /** A faker generator for the value, seeded: `"person.firstName"`. */
  readonly faker?: FakerPath;
  /** Make the value unique to the run, with this label if a string. */
  readonly unique?: boolean | string;
  /** How a phone field's generated number looks: its prefix and length. */
  readonly phone?: PhoneShape;
  /** Fills a control the standard way cannot. */
  readonly fill?: CustomFill;
  /** `"type"` presses each key, for masked inputs and fields that react to typing. Defaults to `"fill"`. */
  readonly input?: "fill" | "type";
  /** Clear the field before filling it. Defaults to `true`. */
  readonly clear: boolean;
  /** Runs before the field is filled, e.g. to wait for something. */
  readonly beforeFill?: FillHook;
  /** Runs after the field is filled, e.g. to press Tab. */
  readonly afterFill?: FillHook;
  /** How long to wait for this field, in milliseconds, instead of the form's timeout. */
  readonly timeout?: number;
  /** Shown, and filled, only when another field holds a value. */
  readonly when?: Condition;
  /** Which of its constraints give invalid cases. */
  readonly cases: CaseChoice;
  /** The error text each constraint should show. Without one, any error on the field will do. */
  readonly messages: Readonly<Partial<Record<Constraint, string | RegExp>>>;
}

/** Where a field is, how it is filled and how its errors show. Every builder takes these. */
export interface FieldOptions {
  /** Its accessible name: the label text, or the legend of a radio group. */
  readonly label?: string | RegExp;
  /**
   * How to find it, replacing the standard rules: a CSS selector, a locate such as
   * `{ role: "textbox", name: "First Name *" }` or `{ placeholder: "Email" }`, a function, or a
   * list of them tried in order.
   */
  readonly locate?: Where;
  /** The element around the field and its messages (`".v-input"`), where its error is looked for. */
  readonly container?: string | Locate;
  /** Where its error shows, for pages that link errors neither by ARIA nor by attribute. */
  readonly error?: Where;
  /** The error text every constraint should show, unless one sets its own. */
  readonly message?: string | RegExp;
  /**
   * The property of the spec's `resource` this field fills: `"categoryId"`, or a dotted path
   * into a nested object or list, `"shippingAddress.city"`, `"items.0.quantity"`. Defaults to
   * the key.
   */
  readonly property?: string;
  /** The value to fill. Without one, a valid value is made from the constraints. */
  readonly value?: ValueInput;
  /** Fills a control the standard way cannot. */
  readonly fill?: CustomFill;
  /** `"type"` presses each key, for masked inputs. Defaults to `"fill"`. */
  readonly input?: "fill" | "type";
  /** Clear the field before filling it. Defaults to `true`. */
  readonly clear?: boolean;
  /** Runs before the field is filled, e.g. to wait for something. */
  readonly beforeFill?: FillHook;
  /** Runs after the field is filled, e.g. to press Tab. */
  readonly afterFill?: FillHook;
  /** How long to wait for this field, in milliseconds. */
  readonly timeout?: number;
  /** Which constraints give invalid cases: `false` for none, `{ only: [...] }` or `{ except: [...] }`. */
  readonly cases?: CaseChoice;
}

/** Text and number fields can take their value from faker or keep it unique. */
export interface GeneratedOptions extends FieldOptions {
  /**
   * A faker generator, seeded with the case: `"person.firstName"`. Typed: the editor lists
   * faker's generators, and a misspelled one is a type error. Needs `@faker-js/faker`.
   */
  readonly faker?: FakerPath;
  /** Unique to the run, e.g. emails the backend keeps unique; a string labels the value. */
  readonly unique?: boolean | string;
}

/** A phone field can also say how its numbers look, as an API schema does. */
export interface PhoneOptions extends GeneratedOptions {
  /**
   * The shape of generated numbers: `phone().prefix("75").length(10)` from `@spectarum/data`
   * (the same builder a schema's hint takes), or the shape itself. Without it, 10 digits.
   */
  readonly phone?: PhoneBuilder | PhoneShape;
}

/** Choice fields can say where their options are, for kits that do not follow ARIA. */
export interface ChoiceOptions extends FieldOptions, ChoiceLocators {
  /**
   * For a field the spec's `resource` fills from a `dependsOn` record: the label of its option,
   * `(category) => category.name`. Without it, the option is picked by the record's id.
   */
  readonly optionLabel?: OptionLabel;
  /**
   * The resource whose record the field's id names, for an id the spec's `resource` builds
   * without a `dependsOn` field naming it (a nested `items.0.productId`, or a `dependsOn`
   * function): with `optionLabel`, the record is read and its option picked by that label.
   */
  readonly resource?: Resource;
}

interface BaseField<Self, Options = FieldOptions> {
  readonly def: FieldDef;
  /** Must be filled. `message` is the error text it shows when empty, if it should be checked. */
  required(message?: string | RegExp): Self;
  /** May be left empty: the default, and it wins over a `resource` schema that requires it. */
  optional(): Self;
  /** Shown, and filled, only when another field holds a value. */
  when(condition: Condition): Self;
  /** The value to fill instead of one made from the constraints. */
  value(value: ValueInput): Self;
  /** No invalid cases for this field, or none for these constraints. */
  noCases(constraints?: readonly Constraint[]): Self;
  /** Changes any of the options the builder took. */
  with(options: Options): Self;
}

/** A text field (`text`, `email`, `password`, `url`, `phone`, `search`, `textarea`) and its constraints. */
export interface TextField extends BaseField<TextField, GeneratedOptions> {
  /** At least `length` characters; one fewer is an invalid case. `message` is the error text to expect. */
  minLength(length: number, message?: string | RegExp): TextField;
  /** At most `length` characters; one more is an invalid case. `message` is the error text to expect. */
  maxLength(length: number, message?: string | RegExp): TextField;
  /** A value must match `pattern`; one that does not is an invalid case. `message` is the error text to expect. */
  pattern(pattern: RegExp, message?: string | RegExp): TextField;
  /** The error text shown for a malformed email or URL. */
  formatMessage(message: string | RegExp): TextField;
  /** More than spaces: a value of spaces only is an invalid case. `message` is the error text to expect. */
  notBlank(message?: string | RegExp): TextField;
  /**
   * Equal to another field, by key: a password's confirmation. A valid fill copies it; a different
   * value is an invalid case. `message` is the error text to expect.
   */
  matches(field: string, message?: string | RegExp): TextField;
}

/** A number field and its constraints. */
export interface NumberField extends BaseField<NumberField, GeneratedOptions> {
  /** At least `value`; one step below is an invalid case. `message` is the error text to expect. */
  min(value: number, message?: string | RegExp): NumberField;
  /** At most `value`; one step above is an invalid case. `message` is the error text to expect. */
  max(value: number, message?: string | RegExp): NumberField;
  /** The step between valid values: `0.01` for prices, `1` for whole numbers. */
  step(step: number): NumberField;
}

/** A date, time or date-and-time field and its constraints. */
export interface DateField extends BaseField<DateField> {
  /** `"2024-01-31"` for dates, `"09:00"` for times, `"2024-01-31T09:00"` for both. */
  min(value: string, message?: string | RegExp): DateField;
  /** The latest value, in the same form as `min`; a later one is an invalid case. */
  max(value: string, message?: string | RegExp): DateField;
}

/** A select, multiselect or radio group, and where its options are. */
export interface ChoiceField extends BaseField<ChoiceField, ChoiceOptions> {
  /**
   * The options a valid value is picked from: a list, or a function that loads them (e.g. from
   * the API). Without them, any option the page offers.
   */
  options(options: OptionsInput): ChoiceField;
  /** Options never picked for a valid value: `["Admin"]`, `[/archived/i]`. */
  exclude(options: readonly (string | RegExp)[]): ChoiceField;
}

/** A file input and its constraints. */
export interface FileField extends BaseField<FileField> {
  /** Media types it accepts; a valid value is a small file of one of them, and another type is a case. */
  accept(types: readonly string[], message?: string | RegExp): FileField;
  /** Takes several files. */
  multiple(): FileField;
  /** The largest file it takes, in bytes; a file one byte larger is a case. */
  maxSize(bytes: number, message?: string | RegExp): FileField;
  /** The most files it takes; one more is a case. Implies `multiple()`. */
  maxFiles(count: number, message?: string | RegExp): FileField;
}

/** A checkbox, switch or colour input: no constraints beyond `required`. */
export type ToggleField = BaseField<ToggleField>;

/** Any field builder. */
export type Field = TextField | NumberField | DateField | ChoiceField | FileField | ToggleField;
