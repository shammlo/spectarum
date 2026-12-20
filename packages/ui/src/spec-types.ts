import type { Action, Resource } from "@spectarum/core";
import type { Field, FieldDef } from "./fields.js";
import type { Locate, LocateFn, Root, Where } from "./locator.js";

/** The control that submits the form. */
export interface SubmitSpec {
  /** The button's accessible name: `"Save"`, `/create account/i`. */
  readonly name?: string | RegExp;
  /** How to find it otherwise: a CSS selector, a locate, a function, or a list tried in order. */
  readonly locate?: Where;
  /** Submit by pressing this key in the last field filled (`"Enter"`) instead of clicking. */
  readonly press?: string;
  /** How long to wait for the button to be enabled, in milliseconds. */
  readonly timeout?: number;
}

/**
 * A form that opens from a button, such as an "Add" button that opens a dialog. After the page at
 * `url` loads, the button is clicked, and the form is the dialog it opens (or the spec's `scope`).
 */
export interface OpenSpec {
  /** The button's accessible name: `"Add staff"`. */
  readonly name?: string | RegExp;
  /** How to find it otherwise: a CSS selector, a locate, a function, or a list tried in order. */
  readonly locate?: Where;
  /**
   * An edit form opened from a data table's row: the record field whose value finds the row
   * (`"email"`). Each case creates the record through the API, and the button is looked for in
   * its row.
   */
  readonly row?: string;
  /**
   * The menu the button is an item of, by the name of the button that opens it: `"Actions"`.
   * That button is clicked first (in the row, for `row`), then the item named `name`, looked for
   * in the page, since menus are often rendered outside the table.
   */
  readonly menu?: string | RegExp;
}

/** An open spec with its `locate` read into a list. */
export interface OpenDef extends Omit<OpenSpec, "locate"> {
  /** How to find the button that opens the form, as a list tried in order. */
  readonly locate?: readonly (Locate | LocateFn)[];
}

/** A request the form sends, to wait for and read the created record from. */
export interface ResponseSpec {
  /** `"POST"`, or the methods it may use: `["PUT", "PATCH"]`. */
  readonly method?: string | readonly string[];
  /** The URL's path, or a pattern for the whole URL. */
  readonly path?: string | RegExp;
  /** Defaults to any 2xx. */
  readonly status?: number | readonly number[];
}

/** Checks success the standard signs cannot; throws if the form was not accepted. */
export type SuccessCheck = (root: Root) => unknown;

/** How a valid submission shows it was accepted. */
export interface SuccessSpec {
  /** Text that appears: `"Added Successfully"`, `/saved/i`. */
  readonly text?: string | RegExp;
  /** The page the form leads to: `/\/staff(\?.*)?$/`. */
  readonly url?: string | RegExp;
  /** An element that appears: `".v-snack__content, .toast-success"`, or a locate. */
  readonly element?: Where;
  /** An element that goes away, such as the dialog the form was in. */
  readonly gone?: Where;
  /** A request the form sends that must succeed: its method, path and status. */
  readonly response?: ResponseSpec;
  /** Your own check, for success the standard signs cannot show. */
  readonly check?: SuccessCheck;
  /** `"and"` (the default): every sign must show. `"or"`: one is enough. */
  readonly logic?: "and" | "or";
  /** How long to wait for the signs, in milliseconds. */
  readonly timeout?: number;
}

/** What `formSpec` takes: a form's fields, and how to open, send and check it. */
export interface FormSpecInput {
  /** Names the form in test titles. Defaults to the URL's last meaningful part: `/app/signup` → "signup form". */
  readonly name?: string;
  /** Where the form is, relative to `baseURL`. */
  readonly url?: string;
  /** The fields in the order they are filled. */
  readonly fields: Readonly<Record<string, Field>>;
  /**
   * The API resource the form creates or edits. Its create schema fills in what a field does not
   * state (required, lengths, pattern, ranges), so the form's invalid cases are the API's; a
   * runner takes values from it, creates dependencies and cleans up what the form creates.
   */
  readonly resource?: Resource;
  /**
   * The resource action the form sends, instead of a `resource`: a dialog that changes a
   * password or assigns a role. Each case creates the record the action works on (its `:id` in
   * the url), the action's body schema gives the fields' rules, and its `sample` (or a body
   * generated from its schema) the values.
   */
  readonly action?: Action;
  /** Defaults to `data-spectarum-submit`, then the form's own submit button. */
  readonly submit?: SubmitSpec;
  /** Defaults to an element with `data-spectarum-success`. */
  readonly success?: SuccessSpec;
  /**
   * The form, for pages with more than one: fields, errors and submit are looked for inside it.
   * Defaults to the dialog when the form has `open`.
   */
  readonly scope?: string | Locate;
  /**
   * The iframe the form is in, for a payment field or an embedded widget: a CSS selector,
   * `"iframe[name=payment]"`, or a locate, `{ title: "Secure payment" }`. Fields, errors, the
   * submit button and the lists of choices are looked for inside it; `scope` then narrows it to one
   * form. It is found on the page once the page is open and the form's `open` button clicked.
   * Success shows inside the frame or on the page around it.
   */
  readonly frame?: string | Locate;
  /**
   * What shows once the page has loaded, waited for after opening it and before anything else:
   * `"table tbody tr"`, `{ role: "heading", name: "Users" }`. For pages that render late.
   */
  readonly ready?: Where;
  /**
   * A request the page sends as it loads, waited for (any status) after opening it and before
   * anything else: its path, `"/users"`, or `{ method: "GET", path: /\/users\?/ }`. With `ready`,
   * both are waited for.
   */
  readonly readyResponse?: string | ResponseSpec;
  /** A form behind a button, as in a dialog: what to click once the page is open. */
  readonly open?: OpenSpec;
  /** How long to wait for each field, in milliseconds, unless a field sets its own. */
  readonly timeout?: number;
}

/** A submit spec with its `locate` read into a list. */
export interface SubmitDef extends Omit<SubmitSpec, "locate"> {
  /** How to find the submit button, as a list tried in order. */
  readonly locate?: readonly (Locate | LocateFn)[];
}

/** A success spec with its elements read into lists. */
export interface SuccessDef extends Omit<SuccessSpec, "element" | "gone"> {
  /** Elements that appear, as a list of locates. */
  readonly element?: readonly (Locate | LocateFn)[];
  /** Elements that go away, as a list of locates. */
  readonly gone?: readonly (Locate | LocateFn)[];
}

/** A form as data: what `formCases` derives cases from and runners fill. */
export interface FormSpec {
  /** Names the form in test titles. */
  readonly name: string;
  /** Where the form is, relative to `baseURL`. */
  readonly url?: string;
  /** The fields in the order they are filled, by key. */
  readonly fields: Readonly<Record<string, FieldDef>>;
  /** The API resource the form creates or edits. */
  readonly resource?: Resource;
  /** The resource action the form sends. */
  readonly action?: Action;
  /** How to send the form. */
  readonly submit?: SubmitDef;
  /** How a valid submission shows it was accepted. */
  readonly success?: SuccessDef;
  /** The form, for pages with more than one. */
  readonly scope?: string | Locate;
  /** The iframe the form is in. */
  readonly frame?: Locate;
  /** A form behind a button: what to click once the page is open. */
  readonly open?: OpenDef;
  /** What shows once the page has loaded. */
  readonly ready?: readonly (Locate | LocateFn)[];
  /** A request the page sends as it loads, waited for. */
  readonly readyResponse?: ResponseSpec;
  /** How long to wait for each field, in milliseconds. */
  readonly timeout?: number;
}
