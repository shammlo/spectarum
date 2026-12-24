import { rateLimitCase, suite } from "@spectarum/core";

export default suite("Sign-in", [
  // Five wrong passwords in a row lock an email for a while. The email is nobody's, so no other
  // test's sign-in is locked.
  rateLimitCase({
    platform: "admin",
    path: "/auth/login",
    limit: 5,
    auth: false,
    body: ({ run }) => ({ email: `${run.unique("nobody")}@example.com`, password: "wrong" }),
    retryAfter: true,
  }),
]);
