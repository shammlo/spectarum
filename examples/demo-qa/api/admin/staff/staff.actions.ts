import { defineAction, unknownReference } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";
import { roles } from "../access/access.resource.ts";
import { StaffDetail, staff } from "./staff.resource.ts";

// Each test gets one object: the case's context, plus `record` (the member it acts on),
// `createdWith` (the payload that created it, so its password is known), `send` and `sample`.

/** Sets a new password. The member is signed out everywhere; only the new one works. */
export const changePassword = defineAction(staff, "changePassword", {
  endpoint: "POST /:id/change-password",
  body: zod.object({ password: zod.string().min(8) }), // → "rejects password of 7 characters"
  response: StaffDetail,
  permission: "staff.change_password",
  tests: {
    "only the new password signs in": async ({ send, as, assert, record, createdWith }) => {
      await send({ body: { password: "N3w-passw0rd!" } }, { expect: 200 });
      const now = await as({ email: record.email, password: "N3w-passw0rd!" });
      assert.ok(await now.signsIn(), "the new password signs in");
      const before = await as({ email: record.email, password: createdWith.password });
      assert.ok(!(await before.signsIn()), "the old password no longer signs in");
    },
  },
});

/** Gives a member another role, and with it that role's permissions. */
export const assignRole = defineAction(staff, "assignRole", {
  endpoint: "POST /:id/assign-role",
  body: zod.object({ roleId: zod.int() }),
  response: StaffDetail,
  permission: ["staff.assign_role", "roles.view"],
  // A valid body needs a role that exists, with only products.view: made for each test.
  sample: async ({ create, run }) => {
    const role = await create(roles, { name: run.unique("role"), permissions: ["products.view"] });
    return { roleId: role.id };
  },
  invalid: [unknownReference("roleId")],
  tests: {
    "the member gets the role's permissions": async ({
      send,
      sample,
      as,
      assert,
      record,
      createdWith,
    }) => {
      const body = await sample();
      const assigned = await send({ body }, { expect: 200 });
      assert.equal(assigned.body.role?.id, body.roleId);
      const signedIn = await as({ email: record.email, password: createdWith.password });
      await signedIn.http().get("/products", { expect: 200 });
      await signedIn.http().get("/orders", { expect: 403 });
    },
  },
});

/** Suspends a member, who is signed out and cannot sign in, or makes one active again. */
export const changeStatus = defineAction(staff, "changeStatus", {
  endpoint: "POST /:id/change-status",
  body: zod.object({ status: zod.enum(["active", "suspended"]) }),
  response: StaffDetail,
  permission: "staff.change_status",
  // A new member is active, so the valid change is to suspend them.
  sample: () => ({ status: "suspended" as const }),
  tests: {
    "a suspended member cannot sign in": async ({ send, as, assert, record, createdWith }) => {
      const suspended = await send({}, { expect: 200 });
      assert.equal(suspended.body.status, "suspended");
      const signIn = await as({ email: record.email, password: createdWith.password });
      assert.ok(!(await signIn.signsIn()), "a suspended member cannot sign in");
    },
    "a member made active again signs in": async ({ send, as, assert, record, createdWith }) => {
      await send({ body: { status: "suspended" } }, { expect: 200 });
      await send({ body: { status: "active" } }, { expect: 200 });
      const signIn = await as({ email: record.email, password: createdWith.password });
      assert.ok(await signIn.signsIn(), "an active member signs in");
    },
    "cannot suspend a suspended member": async ({ send }) => {
      await send({ body: { status: "suspended" } }, { expect: 200 });
      await send({ body: { status: "suspended" } }, { expect: 409 });
    },
  },
});
