import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineResource } from "../../src/index.js";

const roles = defineResource({ platform: "admin", path: "/roles", create: true });
const StaffCreate = z.object({ name: z.string(), roleId: z.int() });

describe("dependsOn keys", () => {
  it("must be filled somewhere: a typo or the wrong casing is caught where it is written", () => {
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/staff",
        create: { body: StaffCreate },
        dependsOn: { roleld: roles },
      }),
    ).toThrow(
      "dependsOn on /staff: `roleld` is filled nowhere: it is not `id`, and no body that is sent (create) has it. Did you mean one of: name, roleId?",
    );
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/staff",
        create: { body: StaffCreate },
        dependsOn: { role_id: roles },
      }),
    ).toThrow("`role_id` is filled nowhere");
  });

  it("can be `id`, a path parameter, or a field of any write's body", () => {
    const Profile = z.object({ name: z.string(), teamId: z.int() });
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/orgs/:orgId/staff",
        retrieve: true,
        create: { body: StaffCreate },
        update: { body: Profile },
        dependsOn: { orgId: roles, roleId: roles, teamId: roles, id: roles },
      }),
    ).not.toThrow();
  });

  it("are not checked against a body that takes any field, or none that can be read", () => {
    for (const body of [
      z.looseObject({ name: z.string() }),
      z.union([StaffCreate, z.object({ email: z.string() })]),
      z.object({ name: z.string(), joined: z.date() }),
      undefined,
    ]) {
      expect(() =>
        defineResource({
          platform: "admin",
          path: "/staff",
          create: body ? { body } : true,
          dependsOn: { roleId: roles },
        }),
      ).not.toThrow();
    }
  });

  it("on an operation, must be filled by that operation", () => {
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/staff",
        create: { body: StaffCreate },
        update: { body: z.object({ name: z.string() }), dependsOn: { roleId: roles } },
      }),
    ).toThrow(
      "update: { dependsOn } on /staff: `roleId` is filled nowhere: it is not `id`, and no body that is sent (update) has it. Did you mean one of: name?",
    );
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/staff",
        retrieve: { dependsOn: { roleId: roles } },
      }),
    ).toThrow("nothing sends a body to put it in");
    expect(() =>
      defineResource({
        platform: "admin",
        path: "/staff",
        create: { body: StaffCreate },
        dependsOn: { roleId: roles },
        update: { body: z.object({ name: z.string() }), dependsOn: { roleId: false } },
      }),
    ).not.toThrow();
  });
});
