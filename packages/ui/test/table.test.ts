import { defineResource, type Pagination } from "@spectarum/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { date, detailSpec, email, formSpec, select, tableSpec, text } from "../src/index.js";

const staff = defineResource({
  platform: "admin",
  path: "/staff",
  table: {
    permission: "staff.view",
    search: ["name", "email"],
    filters: { status: "choices", roleId: "id" },
    ordering: ["name", "email", "createdAt"],
    pagination: true,
  },
  retrieve: { permission: "staff.view" },
  create: { body: z.object({ name: z.string(), email: z.string() }) },
  delete: true,
});

const orders = defineResource({
  platform: "admin",
  path: "/orders",
  table: {
    filters: {
      status: "choices",
      placed: {
        kind: "date-range",
        field: "createdAt",
        min: "created_after",
        max: "created_before",
      },
    },
  },
  retrieve: true,
  create: { body: z.object({ note: z.string() }) },
  delete: true,
});

describe("tableSpec ranges", () => {
  it("takes a from and a to control per range filter, with the field it narrows", () => {
    const from = date({ label: "From" });
    const to = date({ label: "To" });
    const spec = tableSpec({
      url: "/app/orders",
      resource: orders,
      row: "id",
      columns: { id: "Order" },
      ranges: { placed: { from, to } },
    });
    expect(spec.ranges).toEqual({ placed: { from, to, field: "createdAt" } });
  });

  it("names a range that is no filter, a filter that is no range, and a missing control", () => {
    expect(() =>
      tableSpec({
        url: "/app/orders",
        resource: orders,
        row: "id",
        columns: { id: "Order" },
        ranges: {
          total: { from: date(), to: date() },
          status: { from: date(), to: date() },
          placed: { from: date() } as never,
        },
      }),
    ).toThrow(
      [
        "orders table: ",
        "  - ranges.total: the resource's table has no such filter (filters: status, placed).",
        '  - ranges.status: the resource\'s filter is "choices", not a range.',
        '  - ranges.placed: expected { from, to }, two fields such as date({ label: "From" }).',
      ].join("\n"),
    );
  });
});

describe("tableSpec", () => {
  it("takes what the table can do from the resource", () => {
    const spec = tableSpec({
      url: "/app/staff",
      resource: staff,
      columns: { name: "Name", email: "Email", status: "Status" },
      filters: { status: select({ label: "Status" }) },
      detail: "/app/staff/:id",
      delete: {},
      permissions: { Delete: "staff.delete" },
    });
    expect(spec).toMatchObject({
      name: "staff table",
      row: "name",
      searchFields: ["name", "email"],
      sort: ["name", "email"], // createdAt is not a column
      viewPermission: ["staff.view"],
      permissions: { Delete: ["staff.delete"] },
      delete: { confirm: { confirm: "Delete", cancel: "Cancel" } },
    });
    expect(spec.pagination).not.toBe(false);
  });

  it("lists every problem: unknown filters, sorting what is not a column, a detail url without :id", () => {
    expect(() =>
      tableSpec({
        url: "/app/staff",
        resource: staff,
        columns: { name: "Name" },
        filters: { team: select() },
        sort: ["email"],
        detail: "/app/staff",
      }),
    ).toThrow(
      [
        "staff table: ",
        "  - filters.team: the resource's table has no such filter (filters: status, roleId).",
        "  - sort: email is not a column; its header is what is clicked.",
        '  - detail: the detail page\'s url, with :id: "/app/staff/:id".',
      ].join("\n"),
    );
    const plain = defineResource({ platform: "admin", path: "/notes", retrieve: true });
    expect(() => tableSpec({ url: "/app/notes", resource: plain, columns: { a: "A" } })).toThrow(
      "notes table: resource: a table spec needs a resource with a `table` (or a `list`)",
    );
  });
});

describe("tableSpec's pagination", () => {
  it("adds the page buttons for any paging the resource states", () => {
    const styles: Pagination[] = [true, "page", "offset", "cursor", { style: "cursor" }];
    for (const pagination of styles) {
      const paged = defineResource({ platform: "admin", path: "/p", table: { pagination } });
      expect(
        tableSpec({ url: "/p", resource: paged, row: "name", columns: { name: "Name" } })
          .pagination,
      ).toMatchObject({
        next: expect.any(Array),
        previous: expect.any(Array),
      });
    }
    const unpaged = defineResource({ platform: "admin", path: "/u", table: true });
    expect(
      tableSpec({ url: "/u", resource: unpaged, row: "name", columns: { name: "Name" } })
        .pagination,
    ).toBe(false);
  });
});

describe("tableSpec on a list", () => {
  const categories = defineResource({
    platform: "admin",
    path: "/categories",
    list: { permission: "categories.view", search: ["name"], filters: { status: "choices" } },
    table: { permission: "categories.manage", search: ["name", "description"] },
  });
  const onlyList = defineResource({
    platform: "admin",
    path: "/tags",
    list: { search: ["label"], ordering: ["label"] },
  });

  it('reads the list\'s search, filters and permission with from: "list"', () => {
    const spec = tableSpec({
      url: "/app/categories",
      resource: categories,
      from: "list",
      columns: { name: "Name", status: "Status" },
      filters: { status: select({ label: "Status" }) },
    });
    expect(spec).toMatchObject({
      from: "list",
      searchFields: ["name"],
      viewPermission: ["categories.view"],
    });
  });

  it("uses the table by default, and the list when the resource has no table", () => {
    expect(tableSpec({ url: "/a", resource: categories, columns: { name: "Name" } })).toMatchObject(
      {
        from: "table",
        searchFields: ["name", "description"],
      },
    );
    expect(tableSpec({ url: "/t", resource: onlyList, columns: { label: "Label" } })).toMatchObject(
      {
        from: "list",
        searchFields: ["label"],
        sort: ["label"],
      },
    );
  });

  it("names the list in its problems, and a from the resource does not have", () => {
    expect(() =>
      tableSpec({
        url: "/a",
        resource: categories,
        from: "list",
        columns: { name: "Name" },
        filters: { kind: select() },
      }),
    ).toThrow("the resource's list has no such filter");
    expect(() =>
      tableSpec({ url: "/t", resource: onlyList, from: "table", columns: { label: "Label" } }),
    ).toThrow("from: the resource has no `table`.");
  });
});

describe("tableSpec's extra cases", () => {
  const base = { url: "/app/staff", resource: staff, columns: { name: "Name", email: "Email" } };

  it("reads column toggles, export, bulk actions, the row count and kept state", () => {
    const spec = tableSpec({
      ...base,
      columnToggle: "Columns",
      export: /export/i,
      bulk: { action: "Delete selected", confirm: { confirm: "Yes" } },
      summary: /(\d+) results?/,
      keepsState: true,
    });
    expect(spec).toMatchObject({
      columnToggle: [{ role: "button", name: "Columns" }],
      export: [{ role: "button", name: /export/i }],
      bulk: {
        action: [{ role: "button", name: "Delete selected" }],
        confirm: { confirm: "Yes", cancel: "Cancel" },
      },
      summary: /(\d+) results?/,
      keepsState: true,
    });
    expect(tableSpec(base).keepsState).toBe(false);
    expect(tableSpec({ ...base, bulk: { action: "Delete", confirm: false } }).bulk?.confirm).toBe(
      false,
    );
  });

  it("names each problem", () => {
    expect(() =>
      tableSpec({
        ...base,
        columns: { name: "Name" },
        columnToggle: "Columns",
        bulk: {} as never,
        summary: /\d+ results/,
      }),
    ).toThrow(
      [
        "staff table: ",
        "  - columnToggle: hiding a column needs at least two columns.",
        '  - bulk.action: the button that acts on the selected rows, e.g. "Delete selected".',
        "  - summary: a pattern with the row count in a group, such as /(\\d+) results?/.",
      ].join("\n"),
    );
    expect(() => tableSpec({ ...base, search: false, keepsState: true })).toThrow(
      /keepsState: the search is what is checked, and the table has none\.[\s\S]*/,
    );
    expect(() => tableSpec({ ...base, search: false, summary: /(\d+)/ })).toThrow(
      /summary: with pages and no search/,
    );
  });
});

describe("detailSpec", () => {
  it("needs a url with :id and at least one value", () => {
    expect(
      detailSpec({ url: "/app/staff/:id", resource: staff, values: { name: "Name" } }),
    ).toMatchObject({
      name: "staff detail page",
      viewPermission: ["staff.view"],
    });
    expect(() => detailSpec({ url: "/app/staff", resource: staff, values: {} })).toThrow(
      /url: the page of one record, with :id[\s\S]*values: name at least one/,
    );
  });
});

describe("forms behind a button", () => {
  it("open a dialog: the form is the dialog unless scope says otherwise", () => {
    const add = formSpec({
      url: "/app/staff",
      open: { name: "Add staff" },
      fields: { name: text() },
    });
    expect(add.scope).toEqual({ role: "dialog" });
    expect(add.open).toEqual({ name: "Add staff" });
    expect(() =>
      formSpec({
        url: "/app/staff/:id",
        open: { name: "Edit", row: "email" },
        fields: { email: email() },
      }),
    ).toThrow("open.row: an edit form opened from a row has no :id in its url");
    expect(() => formSpec({ url: "/app/staff", open: {}, fields: { name: text() } })).toThrow(
      'open: give the button\'s name ({ name: "Add staff" }) or a locate.',
    );
  });
});
