// Zod, with its leaf constructors taking Spectarum's hints. The named exports below win over the
// same names from `export *`.
export * from "zod";
export { array, boolean, e164, email, file, int, number, string, url, uuid } from "./leaves.js";
