import { expect, type Page, test } from "@playwright/test";
import {
  createSession,
  defineConfig,
  defineResource,
  resolveConfig,
  type Transport,
} from "@spectarum/core";
import { createRunContext, executeCase, planCases } from "@spectarum/core/internal";
import { date, tableSpec } from "@spectarum/ui";
import { tableSuite } from "../src/forms/index.js";
import { ORIGIN } from "./serve.js";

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
const Item = schema({
  id: { type: "number" },
  name: { type: "string" },
  status: { type: "string" },
  createdAt: { type: "string" },
});
const items = defineResource({
  platform: "api",
  path: "/items",
  table: {
    response: Item,
    search: ["name"],
    filters: { createdAt: { kind: "date-range", min: "from", max: "to" } },
  },
  retrieve: { response: Item },
  create: { body: schema({ name: { type: "string" }, status: { type: "string" } }) },
  delete: true,
  sample: ({ unique }) => ({ name: unique("item"), status: "active" }),
});

type Row = { id: number; name: string; status: string; createdAt: string };

function store() {
  const rows = new Map<number, Row>([
    [1, { id: 1, name: "seeded", status: "active", createdAt: "2020-01-01T09:00:00Z" }],
  ]);
  let next = 2;
  const answer = (method: string, path: string, body: string | undefined) => {
    const id = Number(path.split("/").at(-1));
    if (method === "POST") {
      const row = {
        id: next++,
        createdAt: new Date().toISOString(),
        ...(JSON.parse(body ?? "{}") as Omit<Row, "id" | "createdAt">),
      };
      rows.set(row.id, row);
      return { status: 201, body: row };
    }
    if (method === "GET" && path.endsWith("/items"))
      return { status: 200, body: [...rows.values()].reverse() };
    if (!rows.has(id)) return { status: 404, body: { detail: "Not found." } };
    if (method === "DELETE") {
      rows.delete(id);
      return { status: 204, body: undefined };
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

/**
 * The table page; `broken` gets each extra wrong, the way a regression would. `kit` behaves as
 * component-kit tables often do: the search reaches the URL a moment after typing stops and the
 * rows follow the URL, the rows are read again every moment (keeping the rows ticked, until a
 * search clears them), and the page shows two rows: the newest (`kit: "newest"`) or the oldest.
 */
const PAGE = (broken: boolean, kit: false | "newest" | "oldest") => `
<input type="search" aria-label="Search" id="q">
<label>From <input type="date" id="from"></label>
<label>To <input type="date" id="to"></label>
<button id="cols">Columns</button>
<div role="menu" id="colmenu" hidden>
  <label><input type="checkbox" id="show-status" checked> Status</label>
</div>
<button id="export">Export</button>
<button id="bulk">Delete selected</button>
<p id="count"></p>
<table role="table"><thead><tr><th></th><th>Name</th><th class="status">Status</th></tr></thead><tbody id="rows"></tbody></table>
<div id="confirm" role="alertdialog" aria-label="Delete items" hidden><button id="yes">Delete</button></div>
<script>
  const broken = ${broken};
  const kit = ${JSON.stringify(kit)};
  const $ = (id) => document.getElementById(id);
  let shown = [];
  let lastQ = null;
  const ticked = () => [...document.querySelectorAll("[data-id]:checked")].map((b) => b.dataset.id);
  $("q").value = broken ? "" : new URLSearchParams(location.search).get("q") ?? "";
  async function load() {
    let all = await (await fetch("/api/items")).json();
    const q = kit ? new URLSearchParams(location.search).get("q") ?? "" : $("q").value;
    if (kit === "oldest") all = all.reverse();
    const day = (r) => (broken ? r.status : r.createdAt.slice(0, 10));
    shown = all.filter(
      (r) =>
        r.name.includes(q) &&
        (!$("from").value || day(r) >= $("from").value) &&
        (!$("to").value || day(r) <= $("to").value),
    );
    if (kit && !q) shown = shown.slice(0, 2);
    const keep = kit && q === lastQ ? ticked() : [];
    lastQ = q;
    const status = $("show-status").checked || broken;
    document.querySelector("th.status").hidden = !status;
    $("rows").innerHTML = shown.map((r) =>
      '<tr><td><input type="checkbox" aria-label="Select" data-id="' + r.id + '"></td><td>' + r.name + '</td>' +
      (status ? '<td>' + r.status + '</td>' : '') + '</tr>').join("");
    for (const id of keep) {
      const box = document.querySelector('[data-id="' + id + '"]');
      if (box) box.checked = true;
    }
    $("count").textContent = (broken ? all.length : shown.length) + " results";
  }
  let timer;
  $("q").oninput = () => {
    const write = () => {
      history.replaceState(null, "", "?q=" + encodeURIComponent($("q").value));
      load();
    };
    if (!kit) return write();
    clearTimeout(timer);
    timer = setTimeout(write, 250);
  };
  $("cols").onclick = () => { $("colmenu").hidden = !$("colmenu").hidden; };
  $("show-status").onchange = load;
  $("from").onchange = load;
  $("to").onchange = load;
  $("export").onclick = () => {
    const csv = "Name,Status\\n" + shown.map((r) => r.name + "," + r.status).join("\\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = broken ? "items.txt" : "items.csv";
    a.click();
  };
  $("bulk").onclick = () => { $("confirm").hidden = false; };
  $("yes").onclick = async () => {
    const chosen = [...document.querySelectorAll("[data-id]:checked")].map((b) => b.dataset.id);
    for (const id of broken ? chosen.slice(0, 1) : chosen) await fetch("/api/items/" + id, { method: "DELETE" });
    $("confirm").hidden = true;
    load();
  };
  load();
  // A live table: it reads its rows again every moment, so a record made after the page
  // opened shows up without a search.
  if (kit) setInterval(load, 200);
</script>`;

const KITS: Record<string, "newest" | "oldest"> = { "/kit": "newest", "/kit-oldest": "oldest" };

/** The page at a path; at /no-search the table has no search box, only the rows it loaded. */
const page$ = (path: string) => {
  const html = PAGE(path === "/broken", KITS[path] ?? false);
  return path === "/no-search" ? html.replace('type="search"', 'type="text" hidden') : html;
};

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
      body: `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${page$(url.pathname)}</body></html>`,
    });
  });
  const config = defineConfig({ platforms: { api: { baseUrl: ORIGIN } } });
  return createSession(
    resolveConfig(config, { env: {} }),
    { items },
    { transport, run: createRunContext({ runId: "tablex1", workerIndex: 0 }) },
  );
}

const signIn = { storage: "sessionStorage", key: "token", value: () => "t" } as const;

const EXTRA = [
  "filters by createdAt range",
  "hides and shows a column",
  "exports the rows as CSV",
  "deletes selected records in bulk",
  "counts the rows it shows",
  "keeps its search after a reload",
];

async function run(path: string, page: Page) {
  const spec = tableSpec({
    url: `${ORIGIN}${path}`,
    resource: items,
    columns: { name: "Name", status: "Status" },
    sort: false,
    columnToggle: "Columns",
    export: "Export",
    bulk: { action: "Delete selected" },
    summary: /(\d+) results?/,
    keepsState: true,
    ranges: { createdAt: { from: date({ label: "From" }), to: date({ label: "To" }) } },
    timeout: 2000,
  });
  const session = await setup(page);
  const results = [];
  for (const planned of planCases(tableSuite(spec, { signIn })).filter((c) =>
    EXTRA.includes(c.titlePath.at(-1) ?? ""),
  )) {
    results.push(await executeCase(planned, session, { fixtures: { page } }));
  }
  return results.map((r) => [
    r.titlePath.at(-1),
    r.status,
    (r.error as Error | undefined)?.message,
  ]);
}

test("column toggles, CSV export, bulk delete, row count and kept search pass on a working table", async ({
  page,
}) => {
  expect(await run("/items", page)).toEqual(EXTRA.map((title) => [title, "passed", undefined]));
});

test("they pass on a table that searches late, clears its selection and shows a page of rows", async ({
  page,
}) => {
  for (const path of Object.keys(KITS)) {
    expect(await run(path, page)).toEqual(EXTRA.map((title) => [title, "passed", undefined]));
  }
});

test("each fails when the table gets it wrong", async ({ page }) => {
  const results = await run("/broken", page);
  expect(results.map(([title, status]) => [title, status])).toEqual(
    EXTRA.map((title) => [title, "failed"]),
  );
  const why = Object.fromEntries(results.map(([title, , message]) => [title, message]));
  expect(why["hides and shows a column"]).toMatch(/the status column stayed after hiding it/);
  expect(why["exports the rows as CSV"]).toBe(
    'tableSuite(items table): the export is named "items.txt", not a .csv file.',
  );
  expect(why["counts the rows it shows"]).toMatch(/the summary says \d+ with 1 rows shown/);
  expect(why["keeps its search after a reload"]).toMatch(/the search box was emptied by a reload/);
});

test("finds a record made after the page opened, on a table with no search box, by reloading", async ({
  page,
}) => {
  const spec = tableSpec({
    url: `${ORIGIN}/no-search`,
    resource: items,
    columns: { name: "Name", status: "Status" },
    search: false,
    sort: false,
    timeout: 2000,
  });
  const session = await setup(page);
  const shows = planCases(tableSuite(spec, { signIn })).find(
    (c) => c.titlePath.at(-1) === "shows a record in its row",
  );
  if (!shows) throw new Error("no case");
  const result = await executeCase(shows, session, { fixtures: { page } });
  expect([result.status, (result.error as Error | undefined)?.message]).toEqual([
    "passed",
    undefined,
  ]);
});
