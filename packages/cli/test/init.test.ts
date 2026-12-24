import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../src/main.js";
import { project } from "./helpers.js";

interface Started {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  /** The commands it ran: only ever the install. */
  readonly ran: string[];
  readonly asked: string[];
  readonly read: (file: string) => string;
}

/** Runs `spectarum init` in a folder. With `answers`, someone is there to ask. */
async function init(
  root: string,
  args: readonly string[],
  { answers, installs = true }: { answers?: string[]; installs?: boolean } = {},
): Promise<Started> {
  const out: string[] = [];
  const err: string[] = [];
  const ran: string[] = [];
  const asked: string[] = [];
  const code = await main(["init", ...args], {
    cwd: root,
    env: {},
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    color: false,
    run: async (command) => {
      ran.push(command.join(" "));
      return installs;
    },
    ...(answers && {
      ask: async (question: string) => {
        asked.push(question);
        const answer = answers.shift();
        if (answer === undefined) throw new Error(`no answer for: ${question}`);
        return answer;
      },
    }),
  });
  return {
    code,
    out: out.join("\n"),
    err: err.join("\n"),
    ran,
    asked,
    read: (file) => readFileSync(join(root, file), "utf8"),
  };
}

describe("spectarum init", () => {
  it("writes a project from the defaults, and installs its packages", async () => {
    const root = project({}, { install: false });
    const { code, out, ran, read } = await init(root, ["--yes"]);
    expect(code).toBe(0);
    expect(ran).toEqual([
      "npm install --save-dev @spectarum/core @spectarum/data @spectarum/playwright @playwright/test zod spectarum",
    ]);
    for (const file of [
      "spectarum.config.ts",
      "resources/categories.ts",
      "resources/index.ts",
      "suites/categories.suite.ts",
      "suites/index.ts",
      "playwright.config.ts",
      "tests/api.spec.ts",
      "tsconfig.json",
      "package.json",
    ]) {
      expect(out).toContain(`+ ${file}`);
    }
    expect(read(".env")).toContain("API_URL=\nAPI_EMAIL=\nAPI_PASSWORD=\n");
    expect(read(".gitignore").split("\n")).toEqual(
      expect.arrayContaining(["node_modules", ".env", ".env.*", "!.env.example"]),
    );
    expect(out).toContain("Fill in API_URL, API_EMAIL, API_PASSWORD in .env");
    expect(out).toContain("Run the tests: npx playwright test");
  });

  it("asks what the flags leave out, and asks again after a wrong answer", async () => {
    const root = project({ "yarn.lock": "" }, { install: false });
    const { code, asked, out, ran, read } = await init(root, ["--runner", "vitest"], {
      answers: [
        "api.example.test",
        "https://api.example.test/api/v2/",
        "api-key",
        "/api/v2/order-items/",
        "data",
        "",
      ],
    });
    expect(code).toBe(0);
    // No question for the runner (a flag), the prefix (in the address) or a login path (a key).
    expect(asked).toHaveLength(6);
    expect(out).toContain("write a full address, starting with http:// or https://.");
    expect(read("spectarum.config.ts")).toContain(`prefix: "/api/v2",
      auth: auth.apiKey("X-Api-Key", env.secret("API_KEY")), // the header your API reads
      response: { unwrap: "data" }`);
    expect(read("resources/order-items.ts")).toContain(`export const orderItems = defineResource({
  platform: "api",
  path: "/order-items",`);
    expect(read(".env")).toContain("API_URL=https://api.example.test\nAPI_KEY=\n");
    expect(ran[0]).toMatch(/^yarn add --dev .*@spectarum\/vitest vitest/);
    expect(existsSync(join(root, "playwright.config.ts"))).toBe(false);
  });

  it("writes each way to sign in, with only the variables it reads", async () => {
    const written = async (kind: string) => {
      const { read } = await init(project({}, { install: false }), [
        "--yes",
        "--no-install",
        "--auth",
        kind,
      ]);
      return { config: read("spectarum.config.ts"), env: read(".env") };
    };
    const [login, bearer, basic, none] = await Promise.all(
      ["login", "bearer", "basic", "none"].map(written),
    );
    expect(login?.config).toContain(`path: "/auth/login"`);
    expect(bearer?.config).toContain(`auth: auth.bearer(env.secret("API_TOKEN")),`);
    expect(bearer?.env).toMatch(/API_URL=\nAPI_TOKEN=\n$/);
    expect(basic?.config).toContain(`auth.basic(env("API_USER"), env.secret("API_PASSWORD"))`);
    expect(none?.config).toContain(`import { defineConfig, env } from "@spectarum/core";`);
    expect(none?.config).not.toContain("auth");
  });

  it("never changes the user's own files, and says what to add to them", async () => {
    const own = {
      "package.json": `{ "name": "own" }`,
      "playwright.config.js": "// mine",
      "tsconfig.json": `{ "compilerOptions": { "module": "NodeNext" } }`,
      ".env": "SECRET=1",
      ".gitignore": "node_modules/\n.env*\n!.env.example",
    };
    const root = project(own, { install: false });
    const { out, read } = await init(root, ["--yes", "--no-install"]);
    for (const [file, content] of Object.entries(own)) {
      if (file !== ".gitignore") expect(read(file)).toBe(content);
    }
    // Only what was missing is added, on lines of its own.
    expect(read(".gitignore")).toBe(`${own[".gitignore"]}\ntest-results\nplaywright-report\n`);
    expect(existsSync(join(root, "playwright.config.ts"))).toBe(false);
    expect(out).toContain("· playwright.config.js is yours: left as it was");
    expect(out).toContain("Add Spectarum to playwright.config.js: https://");
    expect(out).toContain("Add API_URL, API_EMAIL, API_PASSWORD to your .env");
    // This tsconfig does not allow imports of .ts files.
    expect(read("resources/index.ts")).toBe(`export { categories } from "./categories.js";\n`);
  });

  it("changes nothing in a project that has a config", async () => {
    const root = project({ "spectarum.config.mts": "// mine" }, { install: false });
    const { code, err, ran } = await init(root, ["--yes"]);
    expect(code).toBe(1);
    expect(err).toBe("This project has a spectarum.config.mts already: nothing was changed.");
    expect(ran).toEqual([]);
    expect(existsSync(join(root, "resources"))).toBe(false);
  });

  it("names a constant after any path", async () => {
    for (const [path, name] of [
      ["/shop/price-list", "priceList"],
      ["/class", "resourceClass"],
      ["/2fa", "resource2fa"],
    ] as const) {
      const root = project({}, { install: false });
      const { read } = await init(root, ["--yes", "--no-install", "--resource", path]);
      expect(read("resources/index.ts")).toContain(`export { ${name} } from`);
    }
  });

  it("writes nothing when an option is wrong", async () => {
    const cases: [string[], string][] = [
      [["--runner", "cypress"], "--runner: choose one of playwright, vitest."],
      [["--auth", "magic"], "--auth: choose one of login, bearer"],
      [["--url", "ftp://x.test"], "--url: write a full address"],
      [["--resource", "/shops/:id/items"], "whose path has no parameters"],
      [["--unwrap", "da ta"], "--unwrap: write a key"],
    ];
    for (const [args, message] of cases) {
      const root = project({}, { install: false });
      const { code, err } = await init(root, ["--yes", ...args]);
      expect(err).toContain(message);
      expect(code).toBe(2);
      expect(existsSync(join(root, "spectarum.config.ts"))).toBe(false);
    }
  });

  it("does not repeat a password given in the address", async () => {
    const root = project({}, { install: false });
    const { code, err } = await init(root, [
      "--yes",
      "--url",
      "https://qa:sekret@api.example.test",
    ]);
    expect(code).toBe(2);
    expect(err).toContain("leave the user and password out of the address.");
    expect(err).not.toContain("sekret");
  });

  it("exits with 1 when the install fails, and keeps the files", async () => {
    const root = project({}, { install: false });
    const { code, err, out } = await init(root, ["--yes"], { installs: false });
    expect(code).toBe(1);
    expect(err).toContain("The install did not finish.");
    expect(out).toContain("1. Install the packages: npm install --save-dev");
    expect(existsSync(join(root, "spectarum.config.ts"))).toBe(true);
  });
});
