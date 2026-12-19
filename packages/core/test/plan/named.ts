import {
  type CrudSuiteOptions,
  crudSuite as fullSuite,
  type PlanNode,
  type Resource,
  type ResourceDefinition,
} from "../../src/index.js";
import { operationsOf } from "../../src/internal.js";

/**
 * `crudSuite` with only the operations a test names (the rest set to `false`), so a test about
 * one operation sees only its cases. `crudSuite` itself tests every operation the resource has.
 */
export function crudSuite<TDef extends ResourceDefinition>(
  resource: Resource<TDef>,
  options: CrudSuiteOptions<NoInfer<TDef>>,
): PlanNode {
  const off = Object.fromEntries(
    operationsOf(resource)
      .filter((operation) => options[operation] === undefined)
      .map((operation) => [operation, false]),
  );
  return fullSuite(resource, { ...off, ...options });
}
