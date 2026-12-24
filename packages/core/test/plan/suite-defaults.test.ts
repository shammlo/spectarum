import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  type ApiSuiteDefaults,
  auth,
  ConfigError,
  crudSuite,
  defineConfig,
  defineResource,
  resolveConfig,
  type SpectarumConfig,
  type SuiteDefaults,
  suite,
} from "../../src/index.js";
import { planCases, withDefaults } from "../../src/internal.js";

const login = auth.login({ path: "/login", credentials: { email: "a@b.test", password: "x" } });

const config = (suites: SuiteDefaults) =>
  defineConfig({
    platforms: {
      admin: { baseUrl: "http://admin.test", auth: login },
      partner: { baseUrl: "http://partner.test", auth: login },
      open: { baseUrl: "http://open.test" },
    },
    access: {
      platform: "admin",
      provision: () => Promise.resolve({ email: "u@b.test", password: "x" }),
    },
    suites,
  } as SpectarumConfig);

const body = z.object({ name: z.string().max(20) });
const response = z.object({ id: z.number(), name: z.string() });
const definition = {
  platform: "admin",
  path: "/products",
  retrieve: { response, permission: "products.view" },
  create: { body, permission: "products.add" },
} as const;
const products = defineResource(definition);
const staff = defineResource({
  platform: "admin",
  path: "/staff",
  retrieve: { response },
  create: { body },
});

/** The kinds of check a suite holds, by the titles of its cases. */
const checks = (
  options: Partial<Record<keyof ApiSuiteDefaults, boolean>>,
  suites: SuiteDefaults,
  resource = products,
) => {
  const nodes = withDefaults(
    [crudSuite(resource as typeof products, options as never)],
    config(suites),
  );
  const titles = planCases(nodes).map(({ titlePath }) => titlePath.join(" › "));
  return {
    unauthenticated: titles.some((title) => title.includes("without credentials")),
    permissions: titles.some((title) => title.includes("› permissions ›")),
    protectedFields: titles.some((title) => title.includes("does not set id")),
    boundaries: titles.some((title) => title.includes("20 characters")),
  };
};

const ALL = { unauthenticated: true, permissions: true, protectedFields: true, boundaries: true };
const NONE = {
  unauthenticated: false,
  permissions: false,
  protectedFields: false,
  boundaries: false,
};

describe("the config's suites.api", () => {
  it("turns its checks on in every crudSuite", () => {
    expect(checks({}, {})).toEqual(NONE);
    expect(checks({}, { api: ALL })).toEqual(ALL);
    expect(checks({}, { web: {} })).toEqual(NONE);
  });

  it("gives way to a suite's own setting", () => {
    expect(checks({ permissions: false }, { api: ALL })).toEqual({ ...ALL, permissions: false });
    expect(checks(NONE, { api: ALL })).toEqual(NONE);
    expect(checks({ boundaries: true }, { api: { boundaries: false } }).boundaries).toBe(true);
  });

  it("reaches suites inside other suites, and keeps a suite it does not change", () => {
    const plain = suite("plain", []);
    const group = suite("group", [plain, crudSuite(products)]);
    const [built] = withDefaults([group], config({ api: ALL }));
    expect(planCases([built as typeof group]).length).toBeGreaterThan(planCases([group]).length);
    expect(built?.children[0]).toBe(plain);
    expect(withDefaults([plain], config({ api: ALL }))[0]).toBe(plain);
    expect(withDefaults([group], undefined)[0]).toBe(group);
  });

  it("leaves out what a platform has no use for", () => {
    const at = (platform: string) => defineResource({ ...definition, platform } as never);
    expect(checks({}, { api: ALL }, at("open"))).toEqual({
      ...ALL,
      unauthenticated: false,
      permissions: false,
    });
    // Users with exact permissions are made on `access.platform` alone.
    expect(checks({}, { api: ALL }, at("partner"))).toEqual({ ...ALL, permissions: false });
  });

  it("adds nothing where there is nothing to check", () => {
    const readOnly = defineResource({
      platform: "admin",
      path: "/logs",
      retrieve: { response, permission: "logs.view" },
    });
    expect(checks({}, { api: ALL }, readOnly as never)).toEqual({
      ...NONE,
      unauthenticated: true,
      permissions: true,
    });
    expect(() => crudSuite(readOnly, { protectedFields: true })).toThrow(TypeError);
  });

  it("names every suite that lacks what a check needs, and how to turn it off", () => {
    const bare = defineResource({
      platform: "admin",
      path: "/bare",
      create: { body, permission: "bare.add" },
    });
    const run = () => withDefaults([crudSuite(staff), crudSuite(bare)], config({ api: ALL }));
    expect(run).toThrow(/crudSuite\(staff\): permission tests need a `permission`/);
    expect(run).toThrow(/crudSuite\(…, \{ permissions: false \}\)/);
    expect(run).toThrow(/crudSuite\(bare\)\.protectedFields: needs the record's fields/);
    expect(() =>
      withDefaults([crudSuite(staff, { permissions: false })], config({ api: ALL })),
    ).not.toThrow();
  });
});

describe("resolveConfig with suites", () => {
  const issues = (suites: unknown, access = true) => {
    const { access: users, ...rest } = config(suites as SuiteDefaults);
    try {
      resolveConfig({ ...rest, ...(access && { access: users }) } as SpectarumConfig, { env: {} });
      return [];
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      return error.issues.map(({ path }) => path);
    }
  };

  it("takes known checks", () => {
    expect(issues({ api: ALL, web: { a11y: true } })).toEqual([]);
    expect(issues({ api: { permissions: { denied: 404 } } })).toEqual([]);
  });

  it("names what it does not know, and what belongs in one suite", () => {
    expect(issues({ api: { permission: true } })).toEqual(["suites.api.permission"]);
    expect(issues({ permissions: true })).toEqual(["suites.permissions"]);
    expect(issues({ api: { permissions: { operations: ["list"] } } })).toEqual([
      "suites.api.permissions.operations",
    ]);
    expect(issues({ api: { boundaries: "yes" } })).toEqual(["suites.api.boundaries"]);
  });

  it("needs a way to make users before it tests permissions", () => {
    expect(issues({ api: { permissions: true } }, false)).toEqual(["suites.api.permissions"]);
  });
});
