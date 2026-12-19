// What `@spectarum/data/zod` adds to Zod: its `z` is Zod with these constructors. The API report
// reads this file, since it cannot read a namespace that re-exports all of Zod.
export type { FakerPath } from "./faker-path.js";
export type { ArrayHints, FieldHints } from "./hints.js";
export type { WithHints } from "./leaves.js";
export { array, boolean, e164, email, file, int, number, string, url, uuid } from "./leaves.js";
