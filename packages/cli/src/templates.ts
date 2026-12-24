export type Runner = "playwright" | "vitest";
export type Auth = "login" | "bearer" | "api-key" | "basic" | "none";

/** What the files of a new project depend on. */
export interface Starter {
  readonly runner: Runner;
  readonly auth: Auth;
  /** The API's address, or empty to fill in later. */
  readonly url: string;
  /** `/api/v1`, or empty. */
  readonly prefix: string;
  readonly loginPath: string;
  /** Where a record is in a response: `data` for `{ data: … }`, or empty. */
  readonly unwrap: string;
  /** The first resource's address, `/order-items`, and its name, `orderItems`. */
  readonly path: string;
  readonly name: string;
  /** How files import each other: `.js` where the project compiles its TypeScript. */
  readonly extension: ".ts" | ".js";
}

const quote = (text: string) => JSON.stringify(text);

/** The variables each sign-in reads. */
export const AUTH_VARIABLES: Readonly<Record<Auth, readonly string[]>> = {
  login: ["API_EMAIL", "API_PASSWORD"],
  bearer: ["API_TOKEN"],
  "api-key": ["API_KEY"],
  basic: ["API_USER", "API_PASSWORD"],
  none: [],
};

function authLines({ auth, loginPath }: Starter): string {
  switch (auth) {
    case "login":
      return `      auth: auth.login({
        path: ${quote(loginPath)},
        credentials: { email: env("API_EMAIL"), password: env.secret("API_PASSWORD") },
      }),
`;
    case "bearer":
      return `      auth: auth.bearer(env.secret("API_TOKEN")),\n`;
    case "api-key":
      return `      auth: auth.apiKey("X-Api-Key", env.secret("API_KEY")), // the header your API reads\n`;
    case "basic":
      return `      auth: auth.basic(env("API_USER"), env.secret("API_PASSWORD")),\n`;
    case "none":
      return "";
  }
}

/** The files Spectarum needs, by path. */
export function starterFiles(starter: Starter): Record<string, string> {
  const { auth, extension, name, path, prefix, runner, unwrap } = starter;
  const file = path.split("/").at(-1) as string;
  return {
    "spectarum.config.ts": `import { ${auth === "none" ? "" : "auth, "}defineConfig, env } from "@spectarum/core";
import type * as resources from "./resources/index${extension}";

const config = defineConfig({
  platforms: {
    api: {
      baseUrl: env.url("API_URL"),
${prefix ? `      prefix: ${quote(prefix)},\n` : ""}${authLines(starter)}${
  unwrap ? `      response: { unwrap: ${quote(unwrap)} }, // where a record is in a response\n` : ""
}    },
  },
});

export default config;

// Makes platform and resource names known everywhere: typos fail to compile.
declare module "@spectarum/core" {
  interface Register {
    config: typeof config;
    resources: typeof resources;
  }
}
`,
    [`resources/${file}.ts`]: `import { defineResource } from "@spectarum/core";
import { zod } from "@spectarum/data/zod";

export const ${name} = defineResource({
  platform: "api",
  path: ${quote(path)},
  // One key per operation the API has: remove the ones yours does not.
  // What a record looks like. Change these fields to your API's.
  retrieve: { response: zod.object({ id: zod.number(), name: zod.string() }) },
  create: {
    // What a create accepts: test data and invalid cases come from these rules.
    body: zod.object({ name: zod.string({ unique: true }).min(1).max(100) }),
  },
  update: true, // sends what create accepts
  delete: true,
});
`,
    "resources/index.ts": `export { ${name} } from "./${file}${extension}";\n`,
    [`suites/${file}.suite.ts`]: `import { crudSuite } from "@spectarum/core";
import { ${name} } from "../resources/index${extension}";

// Every operation the resource has. \`update: false\` would leave one out.
export default crudSuite(${name});
`,
    "suites/index.ts": `export { default as ${name} } from "./${file}.suite${extension}";\n`,
    ...(runner === "playwright" ? playwrightFiles(extension) : vitestFiles(extension)),
  };
}

function playwrightFiles(extension: string): Record<string, string> {
  return {
    "playwright.config.ts": `import { defineConfig } from "@playwright/test";
import { spectarum } from "@spectarum/playwright";
import * as resources from "./resources/index${extension}";
import config from "./spectarum.config${extension}";

export default defineConfig(spectarum({ config, resources }), {
  testDir: "./tests",
  fullyParallel: true,
});
`,
    "tests/api.spec.ts": `import { register } from "@spectarum/playwright";
import * as suites from "../suites/index${extension}";

register(suites);
`,
  };
}

function vitestFiles(extension: string): Record<string, string> {
  return {
    "vitest.config.ts": `import { spectarum } from "@spectarum/vitest/config";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { ...spectarum("./spectarum.setup.ts"), include: ["unit/**/*.test.ts"] },
});
`,
    "spectarum.setup.ts": `import { configure } from "@spectarum/vitest";
import * as resources from "./resources/index${extension}";
import config from "./spectarum.config${extension}";

configure({ config, resources });
`,
    "unit/api.test.ts": `import { register } from "@spectarum/vitest";
import * as suites from "../suites/index${extension}";

register(suites);
`,
  };
}

/** `.env`, or `.env.example` with nothing filled in. */
export function envFile({ auth, url }: Starter, example: boolean): string {
  const variables = [`API_URL=${example ? "" : url}`, ...AUTH_VARIABLES[auth].map((v) => `${v}=`)];
  const comment = example
    ? "# Copy to .env, which stays out of git, and fill in."
    : "# A test account, never a real user's. This file stays out of git; CI sets its own variables.";
  return `${comment}\n${variables.join("\n")}\n`;
}

/** For a project with no tsconfig.json: the runners run TypeScript as it is, so nothing is built. */
export const TSCONFIG = `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "skipLibCheck": true
  },
  "include": ["resources", "suites", "tests", "unit", "*.ts"]
}
`;
