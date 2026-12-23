import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DependencyError, defineResource } from "@spectarum/core";
import { executeCase, planCases } from "@spectarum/core/internal";
import { checkbox, email, formSpec, password, radio, text } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { appium, formSuite } from "../src/index.ts";
import {
  type Category,
  categoryScreen,
  editScreen,
  fakeApp,
  type SignupOptions,
  signupScreen,
} from "./fake-app.ts";

const signupForm = formSpec({
  name: "signup form",
  fields: {
    email: email().required(),
    password: password().required().minLength(8),
    plan: radio().options(["Free", "Team"]),
    company: text().required().when({ field: "plan", is: "Team" }),
    terms: checkbox({ label: "I accept the terms" }).required(),
  },
  submit: { name: "Create account" },
  success: { text: "Account created" },
});

/** An app whose screen starts fresh for every case, as a restart does. */
function appFor(options: SignupOptions = {}) {
  const screen = signupScreen(options);
  const { driver } = fakeApp(screen.render);
  return appium({ connect: async () => driver, reset: () => screen.reset() });
}

async function run(suite: ReturnType<typeof formSuite>, session?: unknown) {
  const results = [];
  for (const planned of planCases(suite)) {
    results.push(await executeCase(planned, session as never));
  }
  return results;
}

const categories = defineResource({
  platform: "api",
  path: "/categories",
  list: true,
  create: true,
  delete: true,
} as never);

const categoryForm = formSpec({
  name: "category form",
  resource: categories,
  fields: { name: text().required() },
  submit: { name: "Save category" },
  success: { text: "Category saved" },
});

/**
 * A Spectarum session over `store`, as far as formSuite uses it: `build` gives each case a new
 * name, `find` reads the store as the core's does (throwing a DependencyError when no row
 * matches), and `adopt` notes what the case's cleanup would delete.
 */
function fakeSession(store: Category[], options: { failFind?: boolean } = {}) {
  const adopted: unknown[] = [];
  let n = 0;
  const scope = {
    run: { seed: "s", unique: (label = "") => `sp-${label}-${++n}`, runId: "r" },
    build: async () => ({ body: { name: `sp-category-${++n}` } }),
    find: async (_: unknown, where: Record<string, unknown>) => {
      if (options.failFind)
        throw new DependencyError("categories: could not list", [], { cause: 1 });
      const row = store.find((c) => c.name === where.name);
      if (!row) {
        throw new DependencyError(
          `categories: no categories where name = ${JSON.stringify(where.name)} (GET /categories returned ${store.length} row(s)).`,
          [],
        );
      }
      return row;
    },
    create: async () => {
      const row = { id: store.length + 1, name: `sp-made-${++n}` };
      store.push(row);
      return row;
    },
    client: () => ({
      adopt: (id: unknown) => adopted.push(id),
      retrieve: async (id: unknown) => ({ body: store.find((c) => c.id === id) }),
    }),
    close: async () => ({ ok: true, failures: [] }),
  };
  return { session: { test: () => scope, config: {}, run: scope.run }, adopted };
}

function categoryApp(store: Category[], options: { duplicates?: boolean } = {}) {
  const screen = categoryScreen(store, options);
  const { driver } = fakeApp(screen.render);
  return appium({ connect: async () => driver, reset: () => screen.reset() });
}

describe("formSuite", () => {
  it("runs the valid case, one invalid case per rule, and the cases written by hand", async () => {
    const suite = formSuite(signupForm, {
      app: appFor(),
      timeout: 500,
      errorTimeout: 1000,
      cases: [
        {
          title: "needs a company on the Team plan",
          set: { plan: "Team", company: null },
          error: "company",
        },
      ],
    });
    expect(suite.serial).toBe(true);
    const results = await run(suite);
    expect(results.map((r) => [r.titlePath.at(-1), r.status])).toEqual([
      ["submits a valid form", "passed"],
      ["rejects missing email", "passed"],
      ['rejects email of "not-an-email"', "passed"],
      ["rejects missing password", "passed"],
      ["rejects password of 7 characters", "passed"],
      ["rejects missing company", "passed"],
      ["rejects unchecked terms", "passed"],
      ["needs a company on the Team plan", "passed"],
    ]);
  });

  it("fails the invalid cases of a form that accepts anything", async () => {
    const suite = formSuite(signupForm, {
      app: appFor({ acceptsAll: true }),
      timeout: 500,
      errorTimeout: 500,
      fields: ["email"],
    });
    const [valid, missing] = await run(suite);
    expect(valid?.status).toBe("passed");
    expect(missing?.status).toBe("failed");
    expect(String(missing?.error)).toMatch(/FormAcceptedError: .*but the form accepted it/);
  });

  it("saves a screenshot and the page source of a failing case, and says where", async () => {
    const dir = await mkdtemp(join(tmpdir(), "appium-artifacts-"));
    const suite = formSuite(signupForm, {
      app: appFor({ acceptsAll: true }),
      timeout: 500,
      errorTimeout: 300,
      fields: ["email"],
      artifacts: dir,
    });
    const [valid, missing] = await run(suite);
    expect(valid?.status).toBe("passed");
    expect(missing?.status).toBe("failed");
    const folder = join(dir, "signup-form");
    // Both invalid cases fail on a form that accepts anything; the valid one saves nothing.
    expect((await readdir(folder)).sort()).toEqual([
      "rejects-email-of-not-an-email.png",
      "rejects-email-of-not-an-email.xml",
      "rejects-missing-email.png",
      "rejects-missing-email.xml",
    ]);
    expect(await readFile(join(folder, "rejects-missing-email.png"), "utf8")).toBe("fake png");
    expect(await readFile(join(folder, "rejects-missing-email.xml"), "utf8")).toContain(
      "Account created",
    );
    expect(String(missing?.error)).toContain(
      `Screenshot: ${join(folder, "rejects-missing-email.png")}`,
    );
    expect(String(missing?.error)).toContain(
      `Page source: ${join(folder, "rejects-missing-email.xml")}`,
    );
  });

  it("saves nothing with artifacts: false", async () => {
    const suite = formSuite(signupForm, {
      app: appFor({ acceptsAll: true }),
      timeout: 500,
      errorTimeout: 300,
      fields: ["email"],
      valid: false,
      artifacts: false,
    });
    const [missing] = await run(suite);
    expect(missing?.status).toBe("failed");
    expect(String(missing?.error)).not.toContain("Screenshot:");
  });

  it("runs scripted cases with the opened form", async () => {
    const seen: string[] = [];
    const suite = formSuite(signupForm, {
      app: appFor(),
      generated: false,
      cases: [
        {
          title: "fills the email",
          async run(form, context) {
            await form.fill();
            seen.push(typeof context.driver.getPageSource);
          },
        },
      ],
    });
    const [result] = await run(suite);
    expect(result?.status).toBe("passed");
    expect(seen).toEqual(["function"]);
  });

  it("deletes the record a valid case created, and nothing for the invalid ones", async () => {
    const store: Category[] = [{ id: 1, name: "Shoes" }];
    const { session, adopted } = fakeSession(store);
    const suite = formSuite(categoryForm, {
      app: categoryApp(store),
      timeout: 300,
      errorTimeout: 500,
      createdBy: ["name"],
    });
    const results = await run(suite, session);
    expect(results.map((r) => [r.titlePath.at(-1), r.status])).toEqual([
      ["submits a valid form", "passed"],
      ["rejects missing name", "passed"],
    ]);
    expect(adopted).toEqual([2]);
  });

  it("never deletes a record that was there before the submit", async () => {
    const store: Category[] = [{ id: 1, name: "Shoes" }];
    const { session, adopted } = fakeSession(store);
    const taken = {
      title: "rejects a taken name",
      set: { name: "Shoes" },
      error: "name" as const,
      message: "Name taken",
    };
    const rejected = formSuite(categoryForm, {
      app: categoryApp(store),
      timeout: 300,
      errorTimeout: 500,
      createdBy: ["name"],
      generated: false,
      cases: [taken],
    });
    expect((await run(rejected, session)).map((r) => r.status)).toEqual(["passed"]);
    // A form that saves a duplicate: what the lookup finds may be the old record, so none is taken.
    const accepted = formSuite(categoryForm, {
      app: categoryApp(store, { duplicates: true }),
      timeout: 300,
      createdBy: ["name"],
      generated: false,
      cases: [{ title: "saves a taken name", set: { name: "Shoes" } }],
    });
    expect((await run(accepted, session)).map((r) => r.status)).toEqual(["passed"]);
    expect(adopted).toEqual([]);
  });

  it("reports a failed lookup instead of skipping the cleanup", async () => {
    const store: Category[] = [];
    const { session } = fakeSession(store, { failFind: true });
    const suite = formSuite(categoryForm, {
      app: categoryApp(store),
      timeout: 300,
      createdBy: ["name"],
      fields: [],
    });
    const [valid] = await run(suite, session);
    expect(valid?.status).toBe("failed");
    expect(String(valid?.error)).toMatch(/could not list/);
  });

  it("passes a too-long case when the field drops what is past its maximum", async () => {
    // An Android maxLength filter: the field keeps 5 characters and shows no error.
    const state = { code: "", error: "", done: false };
    const box = (y: number) => ({ x: 20, y, width: 680, height: 60 });
    const { driver } = fakeApp(() =>
      state.done
        ? [{ key: "ok", className: "android.widget.TextView", text: "Saved", rect: box(0) }]
        : [
            {
              key: "code",
              className: "android.widget.EditText",
              resourceId: "code",
              text: state.code || undefined,
              rect: box(0),
              onText: (value) => {
                state.code = value.slice(0, 5);
              },
            },
            ...(state.error
              ? [
                  {
                    key: "code-error",
                    className: "android.widget.TextView",
                    resourceId: "code-error",
                    text: state.error,
                    rect: box(70),
                  },
                ]
              : []),
            {
              key: "submit",
              className: "android.widget.Button",
              resourceId: "submit",
              text: "Save",
              rect: box(140),
              onClick: () => {
                state.error = state.code === "" ? "Enter a code" : "";
                state.done = state.code !== "";
              },
            },
          ],
    );
    const spec = formSpec({
      name: "code form",
      fields: { code: text().required().maxLength(5) },
      success: { text: "Saved" },
    });
    const app = appium({
      connect: async () => driver,
      reset: () => Object.assign(state, { code: "", error: "", done: false }),
    });
    const results = await run(formSuite(spec, { app, timeout: 300, errorTimeout: 300 }));
    expect(results.map((r) => [r.titlePath.at(-1), r.status])).toEqual([
      ["submits a valid form", "passed"],
      ["rejects missing code", "passed"],
      ["rejects code of 6 characters", "passed"],
    ]);
    const tooLong = results[2];
    expect(tooLong?.steps.map((step) => step.title)).toContainEqual(
      expect.stringMatching(/^code refused "(.{6})" as it was typed: it holds "(.{5})"$/),
    );
  });

  /** A form of one field whose app keeps only what `keep` returns of the text typed. */
  function oneField(keep: (typed: string) => string) {
    const state = { held: "", error: "", done: false };
    const box = (y: number) => ({ x: 20, y, width: 680, height: 60 });
    const text = (key: string, shown: string, y: number) => ({
      key,
      className: "android.widget.TextView",
      resourceId: key,
      text: shown,
      rect: box(y),
    });
    const { driver } = fakeApp(() =>
      state.done
        ? [text("ok", "Saved", 0)]
        : [
            {
              key: "amount",
              className: "android.widget.EditText",
              resourceId: "amount",
              text: state.held || undefined,
              rect: box(0),
              onText: (value) => {
                state.held = keep(value);
              },
            },
            ...(state.error ? [text("amount-error", state.error, 70)] : []),
            {
              key: "submit",
              className: "android.widget.Button",
              resourceId: "submit",
              text: "Save",
              rect: box(140),
              onClick: () => {
                state.error = state.held === "" ? "Enter an amount" : "";
                state.done = state.held !== "";
              },
            },
          ],
    );
    return appium({
      connect: async () => driver,
      reset: () => Object.assign(state, { held: "", error: "", done: false }),
    });
  }

  it("fails a case whose text never reached the field, though the form shows an error", async () => {
    const spec = formSpec({
      name: "email form",
      fields: { amount: email().required() },
      success: { text: "Saved" },
    });
    const app = oneField(() => "");
    const results = await run(formSuite(spec, { app, timeout: 300, errorTimeout: 300 }));
    const invalid = results.find((r) => r.titlePath.at(-1)?.includes("not-an-email"));
    expect(invalid?.status).toBe("failed");
    expect(String(invalid?.error)).toMatch(/amount: the field is still empty after text was typed/);
    // Leaving the field empty is what this case does, so nothing typed is missing.
    expect(results.find((r) => /missing/.test(r.titlePath.at(-1) ?? ""))?.status).toBe("passed");
  });

  it("does not put a password in the error for text that never reached the field", async () => {
    const spec = formSpec({
      name: "password form",
      fields: { amount: password({ value: "a-Secret-1" }).required() },
      success: { text: "Saved" },
    });
    const app = oneField(() => "");
    const [valid] = await run(formSuite(spec, { app, timeout: 300, errorTimeout: 300 }));
    expect(valid?.status).toBe("failed");
    expect(String(valid?.error)).toMatch(/still empty/);
    expect(String(valid?.error)).not.toContain("a-Secret-1");
  });

  it("passes a too-long case when the field takes none of it", async () => {
    const spec = formSpec({
      name: "code form",
      fields: { amount: text().required().maxLength(5) },
      success: { text: "Saved" },
    });
    const app = oneField((typed) => (typed.length > 5 ? "" : typed));
    const results = await run(formSuite(spec, { app, timeout: 300, errorTimeout: 300 }));
    expect(results.map((r) => r.status)).toEqual(["passed", "passed", "passed"]);
    expect(results[2]?.steps.map((step) => step.title)).toContainEqual(
      expect.stringMatching(/^amount refused ".{6}" as it was typed: it stayed empty$/),
    );
  });

  it("names the web options a phone cannot do", () => {
    const app = appFor();
    expect(() => formSuite(signupForm, { app, keyboard: true } as never)).toThrow(
      /`keyboard`: not supported on mobile/,
    );
    expect(() => formSuite(signupForm, { app, browser: {} } as never)).toThrow(
      /`browser`: the browser matrix is not supported on mobile/,
    );
  });

  it("needs an app", () => {
    expect(() => formSuite(signupForm, {} as never)).toThrow(/give the app the form is in/);
  });

  it("checks the spec before any case runs", () => {
    const web = formSpec({ fields: { email: email() }, success: { url: /welcome/ } });
    expect(() => formSuite(web, { app: appFor() })).toThrow(/success\.url: an app has no URL/);
  });

  it("skips a case with its reason", async () => {
    const suite = formSuite(signupForm, {
      app: appFor(),
      valid: false,
      fields: ["terms"],
      skip: { "rejects unchecked terms": "known bug" },
    });
    const [result] = await run(suite);
    expect(result).toMatchObject({ status: "skipped", skipReason: "known bug" });
  });
});

describe("an edit form", () => {
  const editForm = formSpec({
    name: "edit category form",
    resource: categories,
    url: "/categories/:id/edit",
    fields: { name: text().required() },
    submit: { name: "Save category" },
    success: { text: "Category saved" },
  });

  function editApp(store: Category[], options: { ignores?: boolean } = {}) {
    const screen = editScreen(store, options);
    const { driver, calls } = fakeApp(screen.render, { onLink: (url) => screen.open(url) });
    return { app: appium({ connect: async () => driver, reset: () => screen.reset() }), calls };
  }

  it("makes a record for each case, opens it by its deep link, and checks the edit saved", async () => {
    const store: Category[] = [];
    const { session, adopted } = fakeSession(store);
    const { app, calls } = editApp(store);
    const suite = formSuite(editForm, {
      app,
      timeout: 300,
      errorTimeout: 500,
      link: "demo://app/",
    });
    const results = await run(suite, session);
    expect(
      results.map((r) => [r.titlePath.at(-1), r.status, (r.error as Error | undefined)?.message]),
    ).toEqual([
      ["submits a valid form", "passed", undefined],
      ["rejects missing name", "passed", undefined],
    ]);
    expect(calls.links).toEqual(["demo://app/categories/1/edit", "demo://app/categories/2/edit"]);
    // The valid case typed a new name, and the record holds it.
    expect(store[0]?.name).toMatch(/^sp-category-/);
    expect(results[0]?.steps.map((step) => step.title)).toEqual(
      expect.arrayContaining([
        "create the record to edit",
        "open demo://app/categories/1/edit",
        "check the record through the API",
      ]),
    );
    // Records made through the API are cleaned up by the session, not adopted again.
    expect(adopted).toEqual([]);
  });

  it("lets the deep link start the app, since a link sent while it starts is lost", async () => {
    const store: Category[] = [];
    const { session } = fakeSession(store);
    const screen = editScreen(store);
    const { driver, calls } = fakeApp(screen.render, {
      onLink: (url) => screen.open(url),
      linkRace: true,
    });
    const app = appium({ connect: async () => driver, appId: "dev.spectarum.demo" });
    const suite = formSuite(editForm, {
      app,
      timeout: 300,
      errorTimeout: 500,
      link: "demo://app/",
    });
    const results = await run(suite, session);
    expect(results.map((r) => [r.titlePath.at(-1), r.status])).toEqual([
      ["submits a valid form", "passed"],
      ["rejects missing name", "passed"],
    ]);
    // Stopped, never launched from the launcher: the link starts the app each time.
    expect(calls.restarts).not.toContain("activate dev.spectarum.demo");
    expect(calls.restarts.filter((r) => r.startsWith("terminate"))).toHaveLength(2);
  });

  it("launches the app first when beforeOpen needs it, and links once it is in use", async () => {
    const store: Category[] = [];
    const { session } = fakeSession(store);
    const screen = editScreen(store);
    const { driver, calls } = fakeApp(screen.render, {
      onLink: (url) => screen.open(url),
      linkRace: true,
    });
    const app = appium({ connect: async () => driver, appId: "dev.spectarum.demo" });
    const suite = formSuite(editForm, {
      app,
      timeout: 300,
      errorTimeout: 500,
      link: "demo://app/",
      // Signing in looks at the app: by then it is running, and the link reaches it.
      beforeOpen: (d) => d.getPageSource(),
    });
    const results = await run(suite, session);
    expect(results.map((r) => r.status)).toEqual(["passed", "passed"]);
    expect(calls.restarts).toContain("activate dev.spectarum.demo");
  });

  it("fails when the form shows success but the record was not saved", async () => {
    const store: Category[] = [];
    const { session } = fakeSession(store);
    const { app } = editApp(store, { ignores: true });
    const suite = formSuite(editForm, {
      app,
      timeout: 300,
      errorTimeout: 500,
      link: (path) => `demo://app${path}`,
      valid: true,
      fields: [],
    });
    const [valid] = await run(suite, session);
    expect(valid?.status).toBe("failed");
    expect((valid?.error as Error | undefined)?.message).toMatch(
      /edit category form: the form showed success, but the record 1 read through the API was not saved as filled: name holds "sp-made-\d+", not "sp-category-\d+"/,
    );
  });

  it("needs a link, and a resource to make the record with", () => {
    const { app } = editApp([]);
    expect(() => formSuite(editForm, { app })).toThrow(
      /formSuite\(edit category form\): an edit form \(url \/categories\/:id\/edit\) opens by a deep link; give formSuite a link/,
    );
    const noResource = formSpec({ name: "edit", url: "/things/:id", fields: { name: text() } });
    expect(() => formSuite(noResource, { app, link: "demo://app" })).toThrow(
      /its url names a record \(\/things\/:id\), but the spec has no resource/,
    );
  });
});
