import { expect, type Page, test } from "@playwright/test";
import {
  createSession,
  defineAction,
  defineConfig,
  defineResource,
  resolveConfig,
  type Transport,
} from "@spectarum/core";
import { createRunContext, executeCase, planCases } from "@spectarum/core/internal";
import { zod as z } from "@spectarum/data/zod";
import { formSpec, password } from "@spectarum/ui";
import { formSuite } from "../src/forms/index.js";
import { ORIGIN } from "./serve.js";

// A member's page with a "Change password" dialog that sends the resource's changePassword
// action. The server takes passwords of 8 characters or more; the dialog shows its error.

const members = defineResource({
  platform: "api",
  path: "/members",
  retrieve: { response: z.object({ id: z.number(), name: z.string() }) },
  create: { body: z.object({ name: z.string() }) },
  delete: true,
  sample: () => ({ name: "Ada" }),
});

const changePassword = defineAction(members, "changePassword", {
  endpoint: "POST /:id/change-password",
  body: z.object({ password: z.string().min(8).max(64) }),
  sample: () => ({ password: "N3w-passw0rd!" }),
});

const PAGE = `
<h1>Member</h1>
<button id="open">Change password</button>
<div role="dialog" aria-label="Change password" hidden>
  <form id="f" novalidate>
    <label for="pw">New password</label><input id="pw" type="password" aria-describedby="pw-err">
    <p id="pw-err"></p>
    <button type="submit">Save</button>
  </form>
</div>
<p id="done" role="status"></p>
<script>
  const dialog = document.querySelector('[role="dialog"]'), pw = document.getElementById("pw");
  document.getElementById("open").onclick = () => { dialog.hidden = false; };
  document.getElementById("f").addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = location.pathname.split("/")[2];
    const response = await fetch("/members/" + id + "/change-password", {
      method: "POST",
      body: JSON.stringify({ password: pw.value }),
    });
    if (response.ok) {
      dialog.hidden = true;
      document.getElementById("done").textContent = "Password changed.";
      return;
    }
    pw.setAttribute("aria-invalid", "true");
    document.getElementById("pw-err").textContent = (await response.json()).message;
  });
</script>`;

async function setup(page: Page) {
  let next = 1;
  const transport = {
    async send(request) {
      const json = (status: number, body: unknown) => ({
        status,
        headers: { "content-type": "application/json" },
        body: body === undefined ? "" : JSON.stringify(body),
      });
      if (request.method === "POST") {
        return json(201, { id: next++, ...(JSON.parse(String(request.body ?? "{}")) as object) });
      }
      if (request.method === "DELETE") return json(204, undefined);
      return json(200, {
        id: Number(new URL(request.url).pathname.split("/").at(-1)),
        name: "Ada",
      });
    },
  } as Transport;
  const seen: string[] = [];
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "POST") {
      seen.push(url.pathname);
      const { password: sent } = JSON.parse(route.request().postData() ?? "{}");
      const ok = typeof sent === "string" && sent.length >= 8 && sent.length <= 64;
      await route.fulfill(
        ok
          ? { status: 200, json: { id: 1 } }
          : { status: 422, json: { message: "Use 8 to 64 characters." } },
      );
      return;
    }
    await route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${PAGE}</body></html>`,
    });
  });
  const config = defineConfig({ platforms: { api: { baseUrl: ORIGIN } } });
  const session = createSession(
    resolveConfig(config, { env: {} }),
    { members },
    { transport, run: createRunContext({ runId: "action1", workerIndex: 0 }) },
  );
  return { session, seen };
}

test("a form bound to an action: its cases come from the action's body, on a record it makes", async ({
  page,
}) => {
  const spec = formSpec({
    name: "change password form",
    url: `${ORIGIN}/members/:id`,
    open: { name: "Change password" },
    action: changePassword,
    fields: { password: password({ label: "New password" }) },
    submit: { name: "Save" },
    success: { text: "Password changed." },
  });
  expect(spec.fields.password).toMatchObject({ required: true, minLength: 8, maxLength: 64 });
  const { session, seen } = await setup(page);
  const results = [];
  for (const planned of planCases(formSuite(spec, {}))) {
    const result = await executeCase(planned, session, { fixtures: { page } });
    results.push([planned.titlePath.at(-1), result.status, (result.error as Error)?.message]);
  }
  expect(results).toEqual([
    ["submits a valid form", "passed", undefined],
    ["rejects missing password", "passed", undefined],
    ["rejects password of 7 characters", "passed", undefined],
    ["rejects password of 65 characters", "passed", undefined],
  ]);
  expect(seen.every((path) => /^\/members\/\d+\/change-password$/.test(path))).toBe(true);
});
