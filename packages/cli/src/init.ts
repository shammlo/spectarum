import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { CliError, type Io, painter } from "./io.js";
import { identifier } from "./names.js";
import { EXTENSIONS, packageJson } from "./project.js";
import {
  AUTH_VARIABLES,
  type Auth,
  envFile,
  type Runner,
  type Starter,
  starterFiles,
  TSCONFIG,
} from "./templates.js";

export interface InitOptions {
  readonly runner?: string | undefined;
  readonly url?: string | undefined;
  readonly prefix?: string | undefined;
  readonly auth?: string | undefined;
  readonly loginPath?: string | undefined;
  readonly resource?: string | undefined;
  readonly unwrap?: string | undefined;
  /** Take the defaults instead of asking. */
  readonly yes: boolean;
  /** Install the packages. Asked when left out, and yes with `--yes`. */
  readonly install?: boolean | undefined;
}

const RUNNERS: readonly Runner[] = ["playwright", "vitest"];
const AUTHS: readonly Auth[] = ["login", "bearer", "api-key", "basic", "none"];

/** Writes a new project's files, and installs what they need: `spectarum init`. */
export async function init(io: Io, options: InitOptions): Promise<number> {
  const root = io.cwd;
  if (!existsSync(root)) throw new CliError(`${root} is not a folder.`, 2);
  const config = existing(root, "spectarum.config");
  if (config) {
    throw new CliError(`This project has a ${config} already: nothing was changed.`);
  }

  const { bold, dim, green, yellow } = painter(io.color);
  const answers = await questions(io, root, options);
  const starter: Starter = { ...answers, extension: importExtension(root) };
  const manager = packageManager(root, io.env.npm_config_user_agent);
  const packages = packagesFor(starter.runner);
  const add = [manager, ...ADD[manager], ...packages];
  const ask = options.yes ? undefined : io.ask;
  const install =
    options.install ??
    (ask ? yes(await ask(`Install the packages with ${manager}? (Y/n) `)) : true);

  const written: string[] = [];
  const kept: string[] = [];
  const write = (name: string, content: string) => {
    const path = join(root, name);
    if (existsSync(path)) {
      kept.push(name);
      return;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    written.push(name);
  };

  const files = starterFiles(starter);
  const runnerConfig = `${starter.runner}.config`;
  // A project's own playwright.config.js counts: writing a second one would hide it.
  const ownRunnerConfig =
    existing(root, runnerConfig) ??
    (starter.runner === "vitest" ? existing(root, "vite.config") : undefined);
  for (const [name, content] of Object.entries(files)) {
    if (name === `${runnerConfig}.ts` && ownRunnerConfig) kept.push(ownRunnerConfig);
    else write(name, content);
  }
  write(".env", envFile(starter, false));
  write(".env.example", envFile(starter, true));
  if (!existsSync(join(root, "tsconfig.json"))) write("tsconfig.json", TSCONFIG);
  if (!existsSync(join(root, "package.json"))) {
    write(
      "package.json",
      `${JSON.stringify({ name: packageName(root), private: true, type: "module" }, null, 2)}\n`,
    );
  }
  const ignored = ignore(root, starter.runner);

  io.out("");
  for (const name of written) io.out(`${green("+")} ${name}`);
  if (ignored) io.out(`${green("+")} .gitignore ${dim(`(${ignored.join(", ")})`)}`);
  for (const name of kept) io.out(`${yellow("·")} ${name} ${dim("is yours: left as it was")}`);

  let installed = false;
  if (install) {
    io.out("");
    io.out(dim(`$ ${add.join(" ")}`));
    installed = await (io.run ?? runCommand)(add, root);
    if (!installed) io.err(yellow("The install did not finish. Run the command above again."));
  }

  const steps = [
    ...(installed ? [] : [`Install the packages: ${add.join(" ")}`]),
    ...(ownRunnerConfig
      ? [`Add Spectarum to ${ownRunnerConfig}: ${RUNNER_DOCS[starter.runner]}`]
      : []),
    ...(kept.includes(".env")
      ? [`Add ${["API_URL", ...AUTH_VARIABLES[starter.auth]].join(", ")} to your .env`]
      : fill(starter)),
    `Change the fields in resources/${basename(starter.path)}.ts to your API's`,
    "Check the setup: npx spectarum doctor",
    `Run the tests: ${starter.runner === "playwright" ? "npx playwright test" : "npx vitest run"}`,
  ];
  io.out("");
  io.out(bold("Next:"));
  for (const [i, step] of steps.entries()) io.out(`${i + 1}. ${step}`);
  io.out("");
  io.out(dim("Guide: https://spectarum.shamlo.dev/getting-started"));
  return install && !installed ? 1 : 0;
}

const RUNNER_DOCS: Readonly<Record<Runner, string>> = {
  playwright: "https://spectarum.shamlo.dev/runners/playwright",
  vitest: "https://spectarum.shamlo.dev/runners/vitest",
};

function fill({ auth, url }: Starter): string[] {
  const empty = [...(url ? [] : ["API_URL"]), ...AUTH_VARIABLES[auth]];
  return empty.length > 0 ? [`Fill in ${empty.join(", ")} in .env, with a test account`] : [];
}

type Answers = Omit<Starter, "extension">;

/** What the flags say, else what the user answers, else the default. Secrets are never asked for. */
async function questions(io: Io, root: string, options: InitOptions): Promise<Answers> {
  const { dim, yellow } = painter(io.color);
  const ask = options.yes ? undefined : io.ask;

  /** One answer, checked; asked again while it is wrong. A wrong flag ends the command. */
  const answer = async <T>(
    flag: string,
    given: string | undefined,
    question: string,
    fallback: string,
    parse: (text: string) => T,
  ): Promise<T> => {
    if (given !== undefined || !ask) {
      try {
        return parse(given ?? fallback);
      } catch (error) {
        // Without what was given: an address may hold a password.
        throw new CliError(`${flag}: ${(error as Error).message}`, 2);
      }
    }
    for (;;) {
      const text = (await ask(`${question}${fallback ? dim(` (${fallback})`) : ""} `)).trim();
      try {
        return parse(text === "" ? fallback : text);
      } catch (error) {
        io.out(yellow(`  ${(error as Error).message}`));
      }
    }
  };

  const vitestOnly = packageJson(root, "vitest") && !packageJson(root, "@playwright/test");
  const runner = await answer(
    "--runner",
    options.runner,
    "Runner, playwright or vitest?",
    vitestOnly ? "vitest" : "playwright",
    oneOf(RUNNERS),
  );
  const address = await answer(
    "--url",
    options.url,
    "Your API's address, such as https://staging.example.com?",
    "",
    parseUrl,
  );
  // An address given with its path, https://api.example.com/api/v1, says the prefix too.
  const prefix = await answer(
    "--prefix",
    options.prefix ?? (address.path || undefined),
    "What every path starts with, such as /api/v1? Leave it empty for nothing.",
    "",
    parsePrefix,
  );
  const auth = await answer(
    "--auth",
    options.auth,
    `How do you sign in: ${AUTHS.join(", ")}?`,
    "login",
    oneOf(AUTHS),
  );
  const loginPath =
    auth === "login"
      ? withoutPrefix(
          await answer("--login-path", options.loginPath, "Login path?", "/auth/login", parsePath),
          prefix,
        )
      : "";
  const path = withoutPrefix(
    await answer("--resource", options.resource, "First resource to test?", "/categories", (text) =>
      parseResource(text),
    ),
    prefix,
  );
  const unwrap = await answer(
    "--unwrap",
    options.unwrap,
    "Records arrive inside a key, such as data in { data: … }? Its name, or empty for none.",
    "",
    parseUnwrap,
  );
  return {
    runner,
    url: address.url,
    prefix,
    auth,
    loginPath,
    path,
    unwrap,
    name: identifier(basename(path)),
  };
}

const yes = (text: string) => !/^n/i.test(text.trim());

function oneOf<T extends string>(choices: readonly T[]): (text: string) => T {
  return (text) => {
    const choice = choices.find((each) => each === text.toLowerCase());
    if (!choice) throw new Error(`choose one of ${choices.join(", ")}.`);
    return choice;
  };
}

function parseUrl(text: string): { url: string; path: string } {
  if (text === "") return { url: "", path: "" };
  const url = URL.canParse(text) ? new URL(text) : undefined;
  if (!url || !/^https?:$/.test(url.protocol)) {
    throw new Error("write a full address, starting with http:// or https://.");
  }
  if (url.username || url.password) {
    throw new Error("leave the user and password out of the address.");
  }
  return { url: url.origin, path: url.pathname.replace(/\/+$/, "") };
}

function parsePath(text: string): string {
  const path = `/${text.replace(/^\/+|\/+$/g, "")}`;
  if (!/^(\/[\w.~-]+)+$/.test(path)) throw new Error("write a path, such as /auth/login.");
  return path;
}

const parsePrefix = (text: string) => (/^\/*$/.test(text) ? "" : parsePath(text));

function parseResource(text: string): string {
  if (/[:{]/.test(text)) {
    throw new Error("start with a resource whose path has no parameters, such as /categories.");
  }
  try {
    return parsePath(text);
  } catch {
    throw new Error("write the resource's path, such as /categories.");
  }
}

function parseUnwrap(text: string): string {
  if (text !== "" && !/^[\w-]+(\.[\w-]+)*$/.test(text)) {
    throw new Error("write a key, such as data, or a dotted path, such as data.item.");
  }
  return text;
}

/** `/api/v1/categories` is `/categories` when `/api/v1` is the prefix. */
function withoutPrefix(path: string, prefix: string): string {
  return prefix && path.startsWith(`${prefix}/`) ? path.slice(prefix.length) : path;
}

/** The project's own file of this name, whatever its extension. */
function existing(root: string, name: string): string | undefined {
  return [...EXTENSIONS, ".cts", ".cjs"]
    .map((extension) => `${name}${extension}`)
    .find((file) => existsSync(join(root, file)));
}

/** A tsconfig of the user's that does not allow `.ts` in imports gets `.js`, which always works. */
export function importExtension(root: string): ".ts" | ".js" {
  const path = join(root, "tsconfig.json");
  if (!existsSync(path)) return ".ts";
  return /"allowImportingTsExtensions"\s*:\s*true/.test(readFileSync(path, "utf8")) ? ".ts" : ".js";
}

function packageName(root: string): string {
  const name = basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[._-]+|-+$/g, "");
  return name || "api-tests";
}

/** Adds what must stay out of git to .gitignore, and says what was added. */
function ignore(root: string, runner: Runner): string[] | undefined {
  const path = join(root, ".gitignore");
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = new Set(before.split(/\r?\n/).map((line) => line.trim().replace(/^\/|\/$/g, "")));
  const wanted = [
    "node_modules",
    ".env",
    ".env.*",
    "!.env.example",
    ...(runner === "playwright" ? ["test-results", "playwright-report"] : []),
  ];
  // `.env*` covers them all, and then the example has to be let back in.
  const missing = wanted.filter(
    (line) => !lines.has(line) && !(line.startsWith(".env") && lines.has(".env*")),
  );
  if (missing.length === 0) return undefined;
  const gap = before === "" || before.endsWith("\n") ? "" : "\n";
  writeFileSync(path, `${before}${gap}${missing.join("\n")}\n`);
  return missing;
}

type PackageManager = "npm" | "pnpm" | "yarn" | "bun";
const ADD: Readonly<Record<PackageManager, readonly string[]>> = {
  npm: ["install", "--save-dev"],
  pnpm: ["add", "--save-dev"],
  yarn: ["add", "--dev"],
  bun: ["add", "--dev"],
};
const LOCKFILES: readonly (readonly [string, PackageManager])[] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
];

/** The one whose lockfile is here or above, else the one running this command, else npm. */
function packageManager(root: string, agent = ""): PackageManager {
  for (let folder = root; ; folder = dirname(folder)) {
    const found = LOCKFILES.find(([file]) => existsSync(join(folder, file)));
    if (found) return found[1];
    if (dirname(folder) === folder) break;
  }
  const name = agent.split("/")[0] as PackageManager;
  return name in ADD ? name : "npm";
}

function packagesFor(runner: Runner): string[] {
  return [
    "@spectarum/core",
    "@spectarum/data",
    ...(runner === "playwright"
      ? ["@spectarum/playwright", "@playwright/test"]
      : ["@spectarum/vitest", "vitest"]),
    "zod",
    "spectarum",
  ];
}

function runCommand([command, ...args]: readonly string[], cwd: string): Promise<boolean> {
  return new Promise((resolve) => {
    // Windows runs npm through npm.cmd, which needs a shell. Every argument is one of ours.
    const child = spawn(command as string, args, {
      cwd,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}
