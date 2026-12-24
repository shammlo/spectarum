import { crudSuite, rateLimitCase, suite } from "@spectarum/core";
import { accounts } from "./account.resource.ts";

export default suite("Customer account", [
  crudSuite(accounts, { title: "sign-up", create: { ignore: ["password"] }, boundaries: true }),
  // The email is nobody's, so no other test's sign-in is locked.
  rateLimitCase({
    platform: "customer",
    path: "/auth/login",
    limit: 5,
    auth: false,
    body: ({ run }) => ({ email: `${run.unique("nobody")}@example.com`, password: "wrong" }),
    retryAfter: true,
  }),
]);
