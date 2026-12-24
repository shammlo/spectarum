import { crudSuite } from "@spectarum/core";
import { assignRole, changePassword, changeStatus } from "./staff.actions.ts";
import { staff } from "./staff.resource.ts";

// The staff page. Every operation staff has is tested (set one to `false` to leave it out):
// what is true of each (rows, detail, bodies, permissions, invalid cases, list features) is in
// the resource, and how to prove each action is in its definition. With one runner, this can
// sit in staff.spec.ts: `register({ staff: crudSuite(staff, { … }) })`.
export default crudSuite(staff, {
  title: "Staff",
  actions: [changePassword, assignRole, changeStatus],
  unauthenticated: true,
  permissions: true,
  // A status changes with `changeStatus`, which has a permission of its own: no update may set it.
  protectedFields: true,
});
