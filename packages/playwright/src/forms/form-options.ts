import type { Page } from "@playwright/test";
import type { CaseContext, RegisteredResources } from "@spectarum/core";
import { isSensitiveKey, REDACTED } from "@spectarum/core";
import type { FakerLike } from "@spectarum/data";
import type { FieldDef, FieldValue, ResponseSpec } from "@spectarum/ui";
import { FormError, show } from "./locate.js";

/** What `openForm` takes: the values to fill, timeouts, and the context value functions get. */
export interface FormOptions {
  /** The same seed fills the same values. Defaults to `"spectarum"`. */
  readonly seed?: string | number;
  /** Makes run-unique values; pass `run.unique` in a test. */
  readonly unique?: (label?: string) => string;
  /**
   * The faker for fields with a `faker` generator. Defaults to `@faker-js/faker` when it is
   * installed; `false` never loads it.
   */
  readonly faker?: FakerLike | false;
  /** Milliseconds to wait for each field, unless the spec or the field says otherwise. Defaults to 5000. */
  readonly timeout?: number;
  /** Go to the spec's `url` first. Defaults to `true` when it has one. */
  readonly navigate?: boolean;
  /**
   * Values for the `:name` parts of the spec's `url` and of `success.response.path`:
   * `{ id: 42 }` opens `/app/products/:id/edit` as `/app/products/42/edit`.
   */
  readonly params?: Readonly<Record<string, string | number>>;
  /**
   * The request the form sends, when the spec's `success` names none: watched, and a success
   * of its own when the spec has no `success`. `formSuite` derives it from the spec's `resource`.
   */
  readonly response?: ResponseSpec;
  /**
   * For a spec with `open.row`: the record being edited, whose `open.row` value finds its row in
   * the page's table.
   */
  readonly record?: Readonly<Record<string, unknown>>;
  /** Values `fill()` uses for these fields instead of generating them; `set` still wins. */
  readonly values?: Readonly<Record<string, FieldValue>>;
  /**
   * The typed API client, for `value` and `options` functions that read from the API:
   * `options: async ({ api }) => …`. `formSuite` passes the case's.
   */
  readonly api?: FormApi;
  /** Runs once the page has loaded, before the form opens: close a tour, accept a banner. */
  afterLoad?(page: Page): unknown;
}

/** The typed API client a case has, as `value` and `options` functions get it. */
export type FormApi = CaseContext<RegisteredResources>["api"];

/** What filling did, field by field: reported with a failure. */
export interface FilledField {
  /** The field's key. */
  readonly field: string;
  /** What was filled, or meant to be. */
  readonly value: FieldValue;
  /** `false` when its `when` condition did not hold, so it was left alone. */
  readonly filled: boolean;
}

export const FIELD_TIMEOUT = 5000;

export const SUCCESS_TIMEOUT = 10_000;

export const ERROR_TIMEOUT = 5000;

/**
 * A value as a failure shows it. A password, or a field named like a credential (`apiKey`,
 * `pin`), is masked: what fills it can be a real account's, and reports are shared.
 */
export function shownValue(key: string, def: FieldDef | undefined, value: FieldValue): string {
  const secret =
    def?.kind === "password" || isSensitiveKey(key) || isSensitiveKey(def?.property ?? "");
  return secret && value !== null && value !== "" ? REDACTED : show(value);
}

/** Stands in for `api` when the form has none, and says so when a function reads it. */
export function noApi(form: string): FormApi {
  return new Proxy({} as FormApi, {
    get(_, name) {
      if (name === "then" || typeof name === "symbol") return undefined;
      throw new FormError(
        `${form}: a value or options function used api.${name}, and this form has no api: run it in formSuite, or pass api to openForm.`,
      );
    },
  });
}
