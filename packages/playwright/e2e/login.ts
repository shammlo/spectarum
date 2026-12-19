import type { Page } from "@playwright/test";
import { env } from "@spectarum/core";
import { email, formSpec, password } from "@spectarum/ui";
import type { SignInSuiteOptions } from "../src/forms/index.js";
import { ORIGIN } from "./serve.js";

/** A login page and its API, for the sign-in suite's tests. */
export const PASSWORD = "Corr3ct-h0rse!";
process.env.SPECTARUM_E2E_EMAIL = "admin@example.test";
process.env.SPECTARUM_E2E_PASSWORD = PASSWORD;

const LOGIN = `
<form id="f"><label for="e">Email</label><input id="e" type="email">
<label for="p">Password</label><input id="p" type="password">
<button type="submit">Sign in</button></form><div id="out"></div>
<script>
  document.getElementById("f").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = JSON.stringify({ email: document.getElementById("e").value, password: document.getElementById("p").value });
    const response = await fetch("/api/login", { method: "POST", body });
    if (response.ok) location.href = "/home";
    else document.getElementById("out").innerHTML = '<div role="alert">Invalid email or password</div>';
  });
</script>`;

/** The login API; `leaky` rejects everything and echoes what it was sent. */
export async function serveLogin(page: Page, leaky = false) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/login") {
      const sent = JSON.parse(route.request().postData() ?? "{}") as Record<string, string>;
      const ok = !leaky && sent.email === "admin@example.test" && sent.password === PASSWORD;
      await route.fulfill(
        ok
          ? { status: 200, json: { ok: true } }
          : { status: 401, json: { error: "no", tried: sent.password } },
      );
      return;
    }
    const body = url.pathname === "/home" ? "<h1>Welcome</h1>" : LOGIN;
    await route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`,
    });
  });
}

export const spec = formSpec({
  name: "login form",
  url: `${ORIGIN}/login`,
  fields: { email: email({ locate: "#e" }), password: password({ locate: "#p" }) },
  success: { response: { method: "POST", path: "/api/login" }, url: /\/home$/, timeout: 3000 },
});

export const options: SignInSuiteOptions = {
  credentials: {
    email: env("SPECTARUM_E2E_EMAIL"),
    password: env.secret("SPECTARUM_E2E_PASSWORD"),
  },
  wrongPassword: { field: "password", error: "Invalid email or password" },
};
