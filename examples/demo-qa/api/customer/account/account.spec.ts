import { expect, register, test } from "@spectarum/playwright";
import { accounts } from "./account.resource.ts";
import suite from "./account.suite.ts";

register({ account: suite });

test("a new customer signs in, changes their profile and has no orders yet", async ({
  scope,
  build,
  api,
}) => {
  const { body } = await build(accounts);
  await api.accounts.create(body, { expect: 201 });
  const http = scope.api.platform("customer");
  const login = await http.post("/auth/login", body, { auth: false, expect: 200 });
  const { access_token } = login.raw as { access_token: string };
  const mine = { auth: false, headers: { authorization: `Bearer ${access_token}` } };

  const changed = await http.patch("/me", { city: "Erbil" }, { ...mine, expect: 200 });
  expect(changed.body).toMatchObject({ email: body.email, city: "Erbil" });
  expect((await http.get("/orders", { ...mine, expect: 200 })).body).toEqual([]);
});

test("staff and customers cannot use each other's sign-in", async ({ as, scope }) => {
  const lena = await as("lena");
  const token = await lena.http().authHeaders();
  await scope.api.platform("admin").get("/orders", { auth: false, headers: token, expect: 401 });
  const staff = await scope.api.platform("admin").authHeaders();
  await lena.http().get("/orders", { auth: false, headers: staff, expect: 401 });
});

test("an app too old for the API is told to update", async ({ scope, api }) => {
  scope.headers({ "User-Agent": "SpectarumStore-App/1.4" });
  const old = await api.catalog.table({ expect: 426 });
  expect(old.error?.code).toBe("update_required");
  scope.headers({ "User-Agent": "SpectarumStore-App/2.0" });
  await api.catalog.table({ expect: 200 });
});
