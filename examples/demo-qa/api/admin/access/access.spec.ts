import { register, test } from "@spectarum/playwright";
import { users } from "./access.resource.ts";
import { rolesSuite, usersSuite } from "./access.suite.ts";

// What access.suite.ts asks for, as Playwright tests.
register({ roles: rolesSuite, users: usersSuite });

test("a role someone still has cannot be deleted", async ({ api, create }) => {
  const user = await create(users);
  await api.roles.delete(user.roleId, { expect: 409 });
});
