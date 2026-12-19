import { expect, test } from "@spectarum/playwright";
import { users } from "../access/access.resource.ts";

// The signed-in user's own account, `/auth/me`: no permission needed. Each test makes a user
// of its own, since one test changes the password.

const PASSWORD = "Old-passw0rd!";

test("reads and changes your own profile", async ({ as, create }) => {
  const user = await create(users, { password: PASSWORD });
  const me = (await as({ email: user.email, password: PASSWORD })).http();
  const read = await me.get("/auth/me", { expect: 200 });
  expect(read.body).toMatchObject({ id: user.id, email: user.email });
  const changed = await me.patch("/auth/me", { name: "Renamed Person" }, { expect: 200 });
  expect(changed.body).toMatchObject({ name: "Renamed Person" });
});

test("changes your password only with the current one", async ({ as, create }) => {
  const user = await create(users, { password: PASSWORD });
  const me = (await as({ email: user.email, password: PASSWORD })).http();
  await me.post(
    "/auth/me/password",
    { currentPassword: "not-it", password: "N3w-passw0rd!" },
    { expect: 422 },
  );
  await me.post(
    "/auth/me/password",
    { currentPassword: PASSWORD, password: "N3w-passw0rd!" },
    { expect: 204 },
  );
  expect(await (await as({ email: user.email, password: "N3w-passw0rd!" })).signsIn()).toBe(true);
  expect(await (await as({ email: user.email, password: PASSWORD })).signsIn()).toBe(false);
});
