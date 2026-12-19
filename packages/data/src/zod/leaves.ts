import { z } from "zod";
import { type ArrayHints, type FieldHints, splitHints } from "./hints.js";

// Built on Zod 4.6: the options each constructor takes are Zod's own types (`z.core.$Zod…Params`),
// which are not promised to stay stable. A Zod release that renames or changes them is adjusted
// here.

/** A constructor's options: Zod's own (or its message), plus the hints for a value of type `T`. */
export type WithHints<P, T> = string | (P & FieldHints<T>);

/** Zod's schema, with the hints in its meta when there are any. */
function hinted<S extends z.ZodType>(schema: S, hints: Record<string, unknown> | undefined): S {
  return hints === undefined ? schema : (schema.meta(hints) as S);
}

function leaf<P, S extends z.ZodType>(make: (params?: string | P) => S) {
  return (options?: WithHints<P, z.output<S>>): S => {
    const [own, hints] = splitHints(options);
    return hinted(make(own as string | P | undefined), hints);
  };
}

/** `z.string()`, plus hints: `zod.string({ faker: "person.lastName" })`. */
export const string: (options?: WithHints<z.core.$ZodStringParams, string>) => z.ZodString = leaf(
  (params) => z.string(params),
);
/** `z.email()`, plus hints: `zod.email({ unique: "email" })`. */
export const email: (options?: WithHints<z.core.$ZodEmailParams, string>) => z.ZodEmail = leaf(
  z.email,
);
/** `z.uuid()`, plus hints. */
export const uuid: (options?: WithHints<z.core.$ZodUUIDParams, string>) => z.ZodUUID = leaf(z.uuid);
/** `z.url()`, plus hints. */
export const url: (options?: WithHints<z.core.$ZodURLParams, string>) => z.ZodURL = leaf(z.url);
/** `z.e164()`, plus hints: `zod.e164({ phone: { prefix: "+9647" } })`. */
export const e164: (options?: WithHints<z.core.$ZodE164Params, string>) => z.ZodE164 = leaf(z.e164);
/** `z.number()`, plus hints: `zod.number({ faker: "number.int" })`. */
export const number: (options?: WithHints<z.core.$ZodNumberParams, number>) => z.ZodNumber = leaf(
  z.number,
);
/** `z.int()`, plus hints. */
export const int: (options?: WithHints<z.core.$ZodCheckNumberFormatParams, number>) => z.ZodInt =
  leaf(z.int);
/** `z.boolean()`, plus hints: `zod.boolean({ static: true })`. */
export const boolean: (options?: WithHints<z.core.$ZodBooleanParams, boolean>) => z.ZodBoolean =
  leaf(z.boolean);
/** `z.file()`, plus hints: `zod.file({ file: "pdf" })`. */
export const file: (options?: WithHints<z.core.$ZodFileParams, File>) => z.ZodFile = leaf(z.file);

/** `z.array()`, plus hints: `zod.array(zod.enum(PLATFORMS), { uniqueItems: true })`. */
export function array<T extends z.core.SomeType>(
  element: T,
  options?: string | (z.core.$ZodArrayParams & ArrayHints<z.output<T>>),
): z.ZodArray<T> {
  const [own, hints] = splitHints(options);
  return hinted(z.array(element, own as string | z.core.$ZodArrayParams | undefined), hints);
}
