import { defineResource } from "@spectarum/core";
import { password } from "@spectarum/data";
import { zod } from "@spectarum/data/zod";

/** Signing up: a customer makes their own account, which only the staff can delete. */
export const accounts = defineResource({
  platform: "customer",
  path: "/auth",
  create: {
    endpoint: "POST /sign-up",
    body: zod.object({
      name: zod.string({ faker: "person.fullName" }).min(1).max(100),
      email: zod.email({ unique: true }).max(254),
      password: zod.string({ password: password().length(8, 128) }),
    }),
    response: zod.object({ id: zod.number(), name: zod.string(), email: zod.string() }),
    // The answer never holds the password, so it is not compared with what was sent.
  },
  cleanup: ({ id, platform }) => platform("admin").delete(`/customers/${id}`),
});
