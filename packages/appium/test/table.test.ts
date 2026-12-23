import { defineResource } from "@spectarum/core";
import { executeCase, planCases } from "@spectarum/core/internal";
import { detailSpec, select, tableSpec } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { appium, detailSuite, type TableSuiteOptions, tableSuite } from "../src/index.ts";
import { besideLabel, holds } from "../src/list-screen.ts";
import { fakeApp, listScreen, type Row } from "./fake-app.ts";

const categories = defineResource({
  platform: "api",
  path: "/categories",
  list: { search: ["name"], filters: { status: "exact" }, ordering: ["name"] },
  retrieve: true,
  create: true,
  delete: true,
} as never);

const table = tableSpec({
  url: "/categories",
  resource: categories,
  columns: { name: "Name", status: "Status" },
  empty: "No categories found",
  filters: {
    status: select({ label: "Status", locate: { testId: "status-filter" } }).options([
      "Active",
      "Archived",
    ]),
  },
  delete: {},
});

const detail = detailSpec({
  url: "/categories/:id",
  resource: categories,
  values: { name: "Name", status: "Status" },
});

/** A session whose records go to `store`: names no other holds, every one Active. */
function sessionOver(store: Row[]) {
  let n = 0;
  const scope = {
    run: { seed: "s", unique: (label = "") => `sp-${label}-${++n}`, runId: "r" },
    build: async () => ({ body: { name: `sp-made-${++n}`, status: "Active" }, dependencies: {} }),
    create: async (_: unknown, body?: { name: string; status: string }) => {
      const made = body ?? { name: `sp-made-${++n}`, status: "Active" };
      const row = { id: 100 + n, name: made.name, status: made.status };
      store.push(row);
      return row;
    },
    client: () => ({
      retrieve: async (id: unknown) => {
        const body = store.find((row) => row.id === id);
        return { status: body ? 200 : 404, body };
      },
    }),
    close: async () => ({ ok: true, failures: [] }),
  };
  return { test: () => scope, config: {}, run: scope.run };
}

async function run(
  faults: Parameters<typeof listScreen>[1] = {},
  options: Partial<TableSuiteOptions> = {},
  spec = table,
) {
  const store: Row[] = [{ id: 1, name: "Books", status: "Archived" }];
  const screen = listScreen(store, faults);
  const { driver, calls } = fakeApp(screen.render, {
    scripts: {
      swipeGesture: screen.swipeGesture,
      longClickGesture: screen.longClickGesture,
      performEditorAction: () => null,
      getDisplayDensity: () => 160,
    },
  });
  const app = appium({ connect: async () => driver, reset: () => screen.reset() });
  const suite = tableSuite(spec, { app, timeout: 600, artifacts: false, ...options });
  const session = sessionOver(store);
  const results: Record<string, string> = {};
  for (const planned of planCases(suite)) {
    screen.reset();
    const result = await executeCase(planned, session as never);
    results[result.titlePath.at(-1) as string] =
      result.status === "passed" ? "passed" : String((result.error as Error)?.message);
  }
  return { results, calls };
}

describe("tableSuite", () => {
  it("runs every case of a list that works", { timeout: 20_000 }, async () => {
    const { results } = await run({}, { detail, a11y: true });
    expect(results).toEqual({
      "shows a record in its row": "passed",
      "searches by name": "passed",
      "shows the empty state when nothing matches": "passed",
      "filters by status": "passed",
      "opens a record's detail screen": "passed",
      "deletes a record after confirming": "passed",
      "keeps a record when deleting is cancelled": "passed",
      "has no accessibility problems": "passed",
    });
  });

  it("holds a row long enough for its actions to show", async () => {
    const { results } = await run({ swipe: "long-press" }, { reveal: "long-press" });
    expect(results["deletes a record after confirming"]).toBe("passed");
  });

  it("reads a row's texts from the views inside its box, as React Native lays them out", async () => {
    const { results } = await run({ flat: true });
    expect(results["shows a record in its row"]).toBe("passed");
    // A filter reads every row shown, from the page source.
    expect(results["filters by status"]).toBe("passed");
  });

  it.each([
    [
      "a row with a wrong value",
      { wrongStatus: true },
      "shows a record in its row",
      /does not show:\n {2}- status: "Active"/,
    ],
    [
      "a search that does nothing",
      { searchesNothing: true },
      "searches by name",
      /hides "sp-made-\d+", which does not match/,
    ],
    [
      "a filter that does nothing",
      { filtersNothing: true },
      "filters by status",
      /every row's status is "Active"[\s\S]*Archived/,
    ],
    [
      "a row that opens nothing",
      { rowsDead: true },
      "opens a record's detail screen",
      /tapping a row leaves the list/,
    ],
    [
      "a delete that only hides the row",
      { deletesOnlyRow: true },
      "deletes a record after confirming",
      /can still be read through the API/,
    ],
    [
      "a cancel that deletes",
      { cancelDeletes: true },
      "keeps a record when deleting is cancelled",
      /row stays|cancelling deleted/,
    ],
  ])("fails %s", { timeout: 20_000 }, async (_, faults, title, message) => {
    const { results } = await run(faults, { detail });
    expect(results[title]).toMatch(message);
  });

  it("finds a row without an identifier by its text, and says a filter needs one", {
    timeout: 20_000,
  }, async () => {
    const { results } = await run({ noIds: true });
    expect(results["shows a record in its row"]).toBe("passed");
    expect(results["deletes a record after confirming"]).toBe("passed");
    expect(results["filters by status"]).toMatch(/rows are read by the identifier row-<id>/);
  });

  it("waits for a delete whose request is still under way", { timeout: 20_000 }, async () => {
    const { results } = await run({ deletesLate: true });
    expect(results["deletes a record after confirming"]).toBe("passed");
  });

  it("swipes a row to reach its Delete", { timeout: 20_000 }, async () => {
    const skip = {
      "searches by name": "not here",
      "shows the empty state when nothing matches": "not here",
      "filters by status": "not here",
    };
    const { results } = await run({ swipe: "left" }, { reveal: "swipe-left", skip });
    expect(results["deletes a record after confirming"]).toBe("passed");
    const wrong = await run({ swipe: "right" }, { reveal: "swipe-left", skip });
    expect(wrong.results["deletes a record after confirming"]).toMatch(/delete: not found/);
  });

  it("says when a record has nothing to search for", { timeout: 20_000 }, async () => {
    const byCity = tableSpec({
      url: "/categories",
      resource: defineResource({
        platform: "api",
        path: "/categories",
        list: { search: ["city"] },
        retrieve: true,
        create: true,
      } as never),
      row: "name",
      columns: { name: "Name" },
    });
    const { results } = await run({}, {}, byCity);
    expect(results["searches by city"]).toMatch(/has no city, so there is nothing to search for/);
  });

  it("names what a phone's list does not do", () => {
    const app = appium({ connect: async () => ({}) as never });
    const linked = tableSpec({
      url: "/categories",
      resource: categories,
      columns: { name: "Name" },
      detail: "/categories/:id",
    });
    expect(() => tableSuite(linked, { app })).toThrow(/give what that screen shows/);
    const wide = tableSpec({
      url: "/categories",
      resource: categories,
      columns: { name: "Name", status: "Status" },
      columnToggle: "Columns",
      permissions: { Add: "categories.add" },
    });
    expect(() => tableSuite(wide, { app })).toThrow(/not supported .*: columnToggle, permissions/);
    expect(() => tableSuite(table, { app, signIn: {} } as never)).toThrow(/with beforeOpen/);
    expect(() => detailSuite(detail, { app })).toThrow(/opens by a deep link/);
  });
});

describe("detailSuite", () => {
  it.each([
    ["shows its values", false],
    ["shows another record's", true],
  ])("opens the record by its link: a screen that %s", async (_, wrong) => {
    const store: Row[] = [{ id: 1, name: "Books", status: "Archived" }];
    const screen = listScreen(store);
    const links: string[] = [];
    const { driver } = fakeApp(screen.render, {
      onLink: (url) => {
        links.push(url);
        screen.state.open = wrong ? 1 : Number(url.split("/").at(-1));
      },
    });
    const app = appium({ connect: async () => driver });
    const suite = detailSuite(detail, {
      app,
      link: "demo://app/",
      timeout: 300,
      artifacts: false,
    });
    const [planned] = planCases(suite);
    const result = await executeCase(planned as never, sessionOver(store) as never);
    expect(links).toEqual(["demo://app/categories/101"]);
    expect(result.status).toBe(wrong ? "failed" : "passed");
    if (wrong) {
      expect((result.error as Error).message).toMatch(
        /name: expected "sp-made-1", it shows "Books"/,
      );
    }
  });
});

describe("reading values", () => {
  it("matches whole words, in any place", () => {
    expect(holds("Status: Active", "Active")).toBe(true);
    expect(holds("Inactive", "active")).toBe(false);
    expect(holds("120", "12")).toBe(false);
    expect(holds("$12.50", "12.50")).toBe(true);
  });

  it("reads the text beside a label, below it, or joined to it", () => {
    const view = (text: string, x: number, y: number) =>
      `<v class="v" text="${text}" bounds="[${x},${y}][${x + 100},${y + 20}]"/>`;
    const page = (...views: string[]) => `<hierarchy>${views.join("")}</hierarchy>`;
    expect(
      besideLabel(page(view("Name", 0, 0), view("Books", 200, 0), view("x", 0, 30)), "Name"),
    ).toBe("Books");
    expect(besideLabel(page(view("Name", 0, 0), view("Books", 0, 30)), "Name")).toBe("Books");
    expect(besideLabel(page(view("Name: Books", 0, 0)), "Name")).toBe("Books");
    expect(besideLabel(page(view("Email", 0, 0)), "Name")).toBeUndefined();
  });
});
