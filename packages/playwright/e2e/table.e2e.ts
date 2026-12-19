import { expect, type Page, test } from "@playwright/test";
import {
  createSession,
  defineConfig,
  defineResource,
  resolveConfig,
  type Transport,
} from "@spectarum/core";
import { createRunContext, executeCase, planCases } from "@spectarum/core/internal";
import { detailSpec, formSpec, select, tableSpec, text } from "@spectarum/ui";
import { detailSuite, openForm, tableSuite } from "../src/forms/index.js";
import { ORIGIN } from "./serve.js";

/** A schema by its JSON Schema, as a library with Standard JSON Schema gives one. */
const schema = (properties: Record<string, unknown>) => {
  const json = { type: "object", properties, required: Object.keys(properties) };
  return {
    "~standard": {
      version: 1 as const,
      vendor: "test",
      validate: (value: unknown) => ({ value }),
      jsonSchema: { input: () => json, output: () => json },
    },
  };
};
const status = { type: "string", enum: ["active", "inactive"] };
const Item = schema({ id: { type: "number" }, name: { type: "string" }, status });
const items = defineResource({
  platform: "api",
  path: "/items",
  table: { response: Item, search: ["name"], filters: { status: "choices", name: "contains" } },
  retrieve: { response: Item },
  create: { body: schema({ name: { type: "string" }, status }) },
  delete: true,
  sample: ({ unique }) => ({ name: unique("item"), status: "inactive" }),
});

interface Row {
  readonly id: number;
  readonly name: string;
  readonly status: string;
}

/** Items kept in memory: the session's API and the page read and write the same ones. */
function store() {
  // One row the filters must hide: the cases' records are inactive.
  const rows = new Map<number, Row>([[1, { id: 1, name: "seeded", status: "active" }]]);
  let next = 2;
  const answer = (method: string, path: string, body: string | undefined) => {
    const id = Number(path.split("/").at(-1));
    if (method === "POST") {
      const row = { id: next++, ...(JSON.parse(body ?? "{}") as Omit<Row, "id">) };
      rows.set(row.id, row);
      return { status: 201, body: row };
    }
    if (method === "GET" && path.endsWith("/items"))
      return { status: 200, body: [...rows.values()] };
    if (!rows.has(id)) return { status: 404, body: { detail: "Not found." } };
    if (method === "DELETE") {
      rows.delete(id);
      return { status: 204, body: undefined };
    }
    if (method === "PATCH") {
      const row = { ...(rows.get(id) as Row), ...(JSON.parse(body ?? "{}") as Partial<Row>) };
      rows.set(id, row);
      return { status: 200, body: row };
    }
    return { status: 200, body: rows.get(id) };
  };
  const transport = {
    async send(request) {
      const { status, body } = answer(
        request.method,
        new URL(request.url).pathname,
        request.body as string | undefined,
      );
      return {
        status,
        headers: { "content-type": "application/json" },
        body: body === undefined ? "" : JSON.stringify(body),
      };
    },
  } as Transport;
  return { answer, transport };
}

// Each row's actions sit in a menu that opens outside the table, as most UI kits render it, and
// one "Filters" dialog builds a filter from a field, an operator and a value.
const PAGE = `
<input type="search" aria-label="Search" id="q">
<button id="open-filters">Filters</button>
<div role="dialog" aria-label="Filters" id="filters" hidden>
  <label for="f-field">Field</label>
  <select id="f-field"><option value="">Choose…</option><option value="name">Name</option><option value="status">Status</option></select>
  <label for="f-op">Operator</label>
  <select id="f-op"><option value="eq">equals</option><option value="ne">is not</option></select>
  <label for="f-value">Value</label>
  <select id="f-value"><option value="">Any</option><option value="active">Active</option><option value="inactive">Inactive</option></select>
  <label for="f-text">Text</label><input id="f-text">
  <button id="apply">Apply</button>
</div>
<table role="table"><thead><tr><th>Name</th><th>Status</th><th></th></tr></thead><tbody id="rows"></tbody></table>
<div id="menu" role="menu" hidden><button role="menuitem" id="edit">Edit</button><button role="menuitem" id="del">Delete</button></div>
<div id="editor" role="dialog" aria-label="Edit item" hidden>
  <label for="e-name">Name</label><input id="e-name"><button id="save">Save</button>
</div>
<p id="saved" hidden>Saved</p>
<div id="confirm" role="alertdialog" aria-label="Delete item" hidden>
  <button id="cancel">Cancel</button><button id="yes">Delete</button>
</div>
<script>
  let chosen, rule;
  const $ = (id) => document.getElementById(id);
  async function load() {
    const q = $("q").value;
    const list = (await (await fetch("/api/items")).json())
      .filter((r) => r.name.includes(q))
      .filter((r) => !rule || (rule.op === "eq") === (rule.field === "name" ? r.name.includes(rule.value) : String(r[rule.field]) === rule.value));
    $("rows").innerHTML = list.map((r) =>
      '<tr><td>' + r.name + '</td><td>' + r.status + '</td><td><button aria-label="Actions" data-id="' + r.id + '">⋮</button></td></tr>').join("")
      || '<tr><td colspan="3">No items found</td></tr>';
    for (const b of document.querySelectorAll("[data-id]")) b.onclick = () => { chosen = b.dataset.id; $("menu").hidden = false; };
  }
  $("del").onclick = () => { $("menu").hidden = true; $("confirm").hidden = false; };
  $("edit").onclick = () => { $("menu").hidden = true; $("editor").hidden = false; };
  $("save").onclick = async () => {
    await fetch("/api/items/" + chosen, { method: "PATCH", body: JSON.stringify({ name: $("e-name").value }) });
    $("editor").hidden = true;
    $("saved").hidden = false;
    load();
  };
  $("cancel").onclick = () => { $("confirm").hidden = true; };
  $("yes").onclick = async () => {
    await fetch("/api/items/" + chosen, { method: "DELETE" });
    $("confirm").hidden = true;
    load();
  };
  $("q").oninput = load;
  $("open-filters").onclick = () => { $("filters").hidden = false; };
  $("apply").onclick = () => {
    rule = { field: $("f-field").value, op: $("f-op").value, value: $("f-field").value === "name" ? $("f-text").value : $("f-value").value };
    $("filters").hidden = true;
    load();
  };
  load();
</script>`;

// A record's page: its name as the heading (no label), its status under a label.
const DETAIL = `
<header><h1 id="title"></h1><p>Item</p></header>
<dl><dt>Status</dt><dd id="status"></dd></dl>
<script>
  const id = location.pathname.split("/").pop();
  fetch("/api/items/" + id).then((r) => r.json()).then((item) => {
    document.getElementById("title").textContent = item.name;
    document.getElementById("status").textContent = item.status;
  });
</script>`;

/** Serves the page and its API from one store, and a session on the same store. */
async function setup(page: Page) {
  const { answer, transport } = store();
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/")) {
      const { status, body } = answer(
        route.request().method(),
        url.pathname.slice(4),
        route.request().postData() ?? undefined,
      );
      await route.fulfill({ status, ...(body !== undefined && { json: body }) });
      return;
    }
    await route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${/\/items\/\d+$/.test(url.pathname) ? DETAIL : PAGE}</body></html>`,
    });
  });
  const config = defineConfig({ platforms: { api: { baseUrl: ORIGIN } } });
  return createSession(
    resolveConfig(config, { env: {} }),
    { items },
    {
      transport,
      run: createRunContext({ runId: "table1", workerIndex: 0 }),
    },
  );
}

const signIn = { storage: "sessionStorage", key: "token", value: () => "t" } as const;

/** Runs the suite's cases with these titles, in order: each title, status and error. */
async function run(plan: ReturnType<typeof tableSuite>, titles: readonly string[], page: Page) {
  const session = await setup(page);
  const results = [];
  for (const planned of planCases(plan).filter((c) => titles.includes(c.titlePath.at(-1) ?? ""))) {
    results.push(await executeCase(planned, session, { fixtures: { page } }));
  }
  return results.map((r) => [
    r.titlePath.at(-1),
    r.status,
    (r.error as Error | undefined)?.message,
  ]);
}

test("deletes a row through its actions menu, and keeps it when cancelled", async ({ page }) => {
  const spec = tableSpec({
    url: `${ORIGIN}/items`,
    resource: items,
    columns: { name: "Name", status: "Status" },
    rowMenu: "Actions",
    delete: { confirm: { within: { role: "alertdialog" } } },
    timeout: 3000,
  });
  const wanted = ["deletes a record after confirming", "keeps a record when deleting is cancelled"];
  expect(await run(tableSuite(spec, { signIn }), wanted, page)).toEqual([
    [wanted[0], "passed", undefined],
    [wanted[1], "passed", undefined],
  ]);
});

test("filters through one dialog: field, operator, value, apply", async ({ page }) => {
  const spec = tableSpec({
    url: `${ORIGIN}/items`,
    resource: items,
    columns: { name: "Name", status: "Status" },
    filters: { status: select({ label: "Value" }) },
    filterDialog: {
      open: "Filters",
      field: select({ label: "Field" }),
      operator: { field: select({ label: "Operator" }), option: "equals" },
    },
    timeout: 3000,
  });
  expect(await run(tableSuite(spec, { signIn }), ["filters by status"], page)).toEqual([
    ["filters by status", "passed", undefined],
  ]);
});

test("reads a detail value shown without a label, where `locate` says it is", async ({ page }) => {
  const spec = detailSpec({
    url: `${ORIGIN}/items/:id`,
    resource: items,
    values: { name: { locate: { role: "heading" } }, status: "Status" },
    timeout: 3000,
  });
  const session = await setup(page);
  const [shows] = planCases(detailSuite(spec, { signIn }));
  if (!shows) throw new Error("no case");
  const result = await executeCase(shows, session, { fixtures: { page } });
  expect([result.status, (result.error as Error | undefined)?.message]).toEqual([
    "passed",
    undefined,
  ]);
  expect(() => detailSpec({ url: "/items/:id", resource: items, values: { name: {} } })).toThrow(
    /values\.name: give its `label`, or `locate` for a value shown without one/,
  );
});

test("filters by text typed into the dialog's value box", async ({ page }) => {
  const spec = tableSpec({
    url: `${ORIGIN}/items`,
    resource: items,
    columns: { name: "Name", status: "Status" },
    filters: { name: text({ label: "Text" }) },
    filterDialog: { open: "Filters", field: select({ label: "Field" }) },
    timeout: 3000,
  });
  expect(await run(tableSuite(spec, { signIn }), ["filters by name"], page)).toEqual([
    ["filters by name", "passed", undefined],
  ]);
});

test("opens an edit form from an item of the row's actions menu", async ({ page }) => {
  await setup(page);
  const edit = formSpec({
    name: "item edit form",
    url: `${ORIGIN}/items`,
    open: { row: "name", menu: "Actions", name: "Edit" },
    fields: { name: text({ label: "Name" }) },
    submit: { name: "Save" },
    success: { text: "Saved" },
    timeout: 3000,
  });
  const form = await openForm(page, edit, { record: { id: 1, name: "seeded" } });
  await form.fill({ name: "renamed" });
  await form.submit();
  await form.expectAccepted();
  await expect(page.getByRole("row").filter({ hasText: "renamed" })).toBeVisible();
});

test("shows the empty state for a search no record matches", async ({ page }) => {
  const table = (empty: string) =>
    tableSpec({
      url: `${ORIGIN}/items`,
      resource: items,
      columns: { name: "Name" },
      search: { role: "searchbox", name: "Search" },
      ready: "table tbody tr",
      empty,
    });
  const title = "shows the empty state when nothing matches";
  expect(await run(tableSuite(table("No items found"), { signIn }), [title], page)).toEqual([
    [title, "passed", undefined],
  ]);
  const [result] = await run(tableSuite(table("Nothing here"), { signIn }), [title], page);
  expect(result?.[1]).toBe("failed");
});
