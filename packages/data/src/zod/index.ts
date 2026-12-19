/**
 * Zod, where the field constructors also take Spectarum's hints, typed. It is named `zod`, not
 * `z`, so a file shows which one it uses:
 *
 * ```ts
 * import { zod } from "@spectarum/data/zod";
 *
 * const User = zod.object({
 *   lastName: zod.string({ faker: "person.lastName" }).min(1).max(100),
 *   email: zod.email({ unique: "email" }),
 *   platforms: zod.array(zod.enum(["admin", "dispatcher"]), { uniqueItems: true }),
 * });
 * type User = zod.infer<typeof User>;
 * ```
 *
 * The hints go to `.meta()`, so the schemas are plain Zod: every method, `zod.infer` and
 * `.meta()` itself work as usual. Built on Zod 4.6; a Zod release that changes the constructors'
 * options is adjusted here.
 *
 * @packageDocumentation
 */
import * as zod from "./z.js";

export type { FakerPath } from "./faker-path.js";
export type { ArrayHints, FieldHints } from "./hints.js";
export type { WithHints } from "./leaves.js";
export { zod };
