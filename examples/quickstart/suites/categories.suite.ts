// suites/categories.suite.ts
import { crudSuite } from "@spectarum/core";
import { categories } from "../resources/index.ts";

// Every operation the resource has, each with its happy path, the requests its body's rules
// say must fail, and a missing record. `update: false` would leave one out.
export default crudSuite(categories);
