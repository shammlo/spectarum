import { createRequire } from "node:module";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { compare } from "./compare.js";
import { coverage } from "./coverage.js";
import { doctor } from "./doctor.js";
import { importSpec } from "./import.js";
import { init } from "./init.js";
import { CliError, type Io, messageOf, painter } from "./io.js";
import { list } from "./list.js";
import { sweep } from "./sweep.js";

const HELP = `Usage: spectarum <command> [options]

Commands:
  init              Set Spectarum up in this folder: config, a first resource, a runner
  import <doc>      Write resources and suites from an OpenAPI document
  list [files…]     List the tests your suites hold, without running them
  coverage <doc>    Which of an OpenAPI document's requests no suite tests
  compare <doc>     Where the API's answers differ from its OpenAPI document
  doctor            Check the setup: packages, config, variables, API and sign-in
  sweep             List the records stopped runs left behind; --delete removes them

Options:
  --cwd <folder>    The project's folder (default: here)
  --env <name>      Read .env.<name> too, as SPECTARUM_ENV does
  --json            Print JSON
  -h, --help        Show this, or a command's own options
  -v, --version     Show the version

Tests run with Playwright or Vitest as before: npx playwright test, npx vitest.
Docs: https://spectarum.shamlo.dev/guides/command-line`;

const COMMON = {
  cwd: { type: "string" },
  env: { type: "string" },
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} as const;

const INIT_HELP = `Usage: spectarum init [options]

Sets Spectarum up in this folder: a config, a first resource and its suite, and a runner, and
installs the packages. Asks what it needs to know; your own files are never overwritten.
Credentials go in .env, by hand: it never asks for them.

Options (asked when left out):
  --runner <name>       playwright or vitest
  --url <address>       Your API, such as https://staging.example.com
  --prefix <path>       What every path starts with, such as /api/v1
  --auth <kind>         login, bearer, api-key, basic or none
  --login-path <path>   For login: where to sign in (default: /auth/login)
  --resource <path>     The first resource to test, such as /categories
  --unwrap <key>        Where a record is in a response, such as data for { data: … }
  -y, --yes             Ask nothing: take the defaults for the options left out
  --no-install          Write the files only
  --cwd, --help`;

const IMPORT_HELP = `Usage: spectarum import <file or address> [options]

Writes a resource and a suite for each collection an OpenAPI 3 document describes, JSON or YAML:
its schemas, its operations, its actions, and what its records need. Run it in a project that has a
config (npx spectarum init makes one). Your files are never overwritten: only export lines are added
to resources/index.ts and suites/index.ts.

Options:
  --resource <name>   Only this resource, by name or path; repeat it for several
  --platform <name>   The platform it is for, when the config has several
  --update            Bring the files import wrote before up to date with the document, keeping what
                      you changed in them. Uses spectarum.import.json, which import writes: commit it
  --dry-run           Say what would be written, and write nothing
  --config <file>     Defaults to spectarum.config.ts
  --cwd, --env, --help`;

const COVERAGE_HELP = `Usage: spectarum coverage <file or address> [options]

Compares an OpenAPI 3 document with your suites: which of its requests are tested, which only have
the requests they must refuse tested, and which no suite tests. Sends nothing.
Reads the suites exported from *.suite.ts files; tests written with test(…) are not seen, so name
what they cover with --ignore.

Options:
  --all                List the tested requests too
  --min <percent>      Exit with 1 when fewer are tested, for CI
  --ignore <request>   Leave it out: "GET /health", or "/auth/*" for every method; repeat it
  --platform <name>    The platform it is for, when the config has several
  --config <file>      Defaults to spectarum.config.ts
  --resources <file>   Defaults to resources/index.ts, then resources.ts
  --cwd, --env, --json, --help`;

const COMPARE_HELP = `Usage: spectarum compare <file or address> [options]

Compares what your API answers with what its OpenAPI 3 document says: the status, the fields, their
types. Exits with 1 when an answer differs.
Sends the document's GET requests alone, signed in as your config says. A path's {id} comes from the
list above it. Requests that write are never sent.

Options:
  --strict             Fail for fields the document does not mention too
  --ignore <request>   Leave it out: "GET /health", or "/auth/*" for every method; repeat it
  --platform <name>    The platform it is for, when the config has several
  --config <file>      Defaults to spectarum.config.ts
  --cwd, --env, --json, --help`;

const LIST_HELP = `Usage: spectarum list [files or folders…] [options]

Lists the tests your suites hold. Sends nothing, and needs no running API.
Reads every *.suite.ts file in the project, or only the files and folders named.

Options:
  --tag <tag>       Only tests with this tag, such as happy; repeat it for several
  --grep <text>     Only tests whose full title matches this pattern, in any case
  --summary         How many tests of each tag, not each test
  --config <file>   Its \`suites\` turn checks on; defaults to spectarum.config.ts
  --cwd, --env, --json, --help`;

const DOCTOR_HELP = `Usage: spectarum doctor [options]

Checks the setup, and exits with 1 when something must be fixed: Node.js, the packages, the config
and its variables, that each API answers and takes the sign-in, and that each resource can be listed.
It only reads: apart from signing in, every request it sends is a GET.

Options:
  --offline         Check only this machine; send nothing
  --config <file>   Defaults to spectarum.config.ts
  --resources <file>  Defaults to resources/index.ts, then resources.ts
  --cwd, --env, --json, --help`;

const SWEEP_HELP = `Usage: spectarum sweep [options]

Lists the records that earlier test runs left behind on the API, because they were stopped before
their cleanup. Deletes nothing unless you add --delete. A record is found by a value Spectarum made
(sp-…) in it or in an object inside it, so read the list before you delete.

Options:
  --delete              Delete them, each the way its resource is cleaned up
  --older-than <time>   Only runs started longer ago than this: 30m, 2h, 1d (default: 1h, so a run
                        still going keeps its records); 0 for every run
  --run <id>            Only this run's records, however recent
  --resource <name>     Only this resource; repeat it for several
  --config <file>       Defaults to spectarum.config.ts
  --resources <file>    Defaults to resources/index.ts, then resources.ts
  --cwd, --env, --json, --help`;

/** Runs a command line and gives its exit code: 0, 1 when something failed, 2 for a wrong one. */
export async function main(argv: readonly string[], io: Io): Promise<number> {
  try {
    return await run(argv, io);
  } catch (error) {
    const { red } = painter(io.color);
    io.err(red(messageOf(error)));
    // parseArgs says what is wrong with the command line itself.
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS")) return 2;
    return error instanceof CliError ? error.exitCode : 1;
  }
}

async function run([command, ...args]: readonly string[], io: Io): Promise<number> {
  switch (command) {
    case undefined:
    case "help":
    case "-h":
    case "--help":
      io.out(HELP);
      return 0;
    case "-v":
    case "--version":
      io.out((createRequire(import.meta.url)("../package.json") as { version: string }).version);
      return 0;
    case "init": {
      const { values } = parseArgs({
        args,
        allowNegative: true,
        options: {
          cwd: COMMON.cwd,
          help: COMMON.help,
          runner: { type: "string" },
          url: { type: "string" },
          prefix: { type: "string" },
          auth: { type: "string" },
          "login-path": { type: "string" },
          resource: { type: "string" },
          unwrap: { type: "string" },
          yes: { type: "boolean", short: "y", default: false },
          install: { type: "boolean" },
        },
      });
      if (values.help) return help(io, INIT_HELP);
      return init(at(io, values), { ...values, loginPath: values["login-path"] });
    }
    case "import": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          cwd: COMMON.cwd,
          env: COMMON.env,
          help: COMMON.help,
          resource: { type: "string", multiple: true, default: [] },
          platform: { type: "string" },
          config: { type: "string" },
          "dry-run": { type: "boolean", default: false },
          update: { type: "boolean", default: false },
        },
      });
      if (values.help) return help(io, IMPORT_HELP);
      return importSpec(at(io, values), {
        source: oneDocument("import", positionals),
        platform: values.platform,
        config: values.config,
        only: values.resource,
        dryRun: values["dry-run"],
        update: values.update,
      });
    }
    case "coverage": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          ...COMMON,
          all: { type: "boolean", default: false },
          min: { type: "string" },
          ignore: { type: "string", multiple: true, default: [] },
          platform: { type: "string" },
          config: { type: "string" },
          resources: { type: "string" },
        },
      });
      if (values.help) return help(io, COVERAGE_HELP);
      return coverage(at(io, values), { ...values, source: oneDocument("coverage", positionals) });
    }
    case "compare": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          ...COMMON,
          strict: { type: "boolean", default: false },
          ignore: { type: "string", multiple: true, default: [] },
          platform: { type: "string" },
          config: { type: "string" },
        },
      });
      if (values.help) return help(io, COMPARE_HELP);
      return compare(at(io, values), { ...values, source: oneDocument("compare", positionals) });
    }
    case "list": {
      const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
          ...COMMON,
          tag: { type: "string", multiple: true, default: [] },
          grep: { type: "string" },
          summary: { type: "boolean", default: false },
          config: { type: "string" },
        },
      });
      if (values.help) return help(io, LIST_HELP);
      return list(at(io, values), {
        paths: positionals,
        // As Playwright writes them, `@happy` is the tag `happy`.
        tags: values.tag.map((tag) => tag.replace(/^@/, "")),
        grep: values.grep,
        summary: values.summary,
        json: values.json,
        config: values.config,
      });
    }
    case "doctor": {
      const { values } = parseArgs({
        args,
        options: {
          ...COMMON,
          offline: { type: "boolean", default: false },
          config: { type: "string" },
          resources: { type: "string" },
        },
      });
      if (values.help) return help(io, DOCTOR_HELP);
      return doctor(at(io, values), values);
    }
    case "sweep": {
      const { values } = parseArgs({
        args,
        options: {
          ...COMMON,
          delete: { type: "boolean", default: false },
          "older-than": { type: "string" },
          run: { type: "string" },
          resource: { type: "string", multiple: true, default: [] },
          config: { type: "string" },
          resources: { type: "string" },
        },
      });
      if (values.help) return help(io, SWEEP_HELP);
      const { "older-than": olderThan, resource: only, ...rest } = values;
      return sweep(at(io, values), { ...rest, olderThan, only });
    }
    default:
      throw new CliError(`Unknown command "${command}".\n\n${HELP}`, 2);
  }
}

function oneDocument(command: string, [source, ...more]: readonly string[]): string {
  if (source === undefined || more.length > 0) {
    throw new CliError(`Give one OpenAPI document: spectarum ${command} openapi.yaml`, 2);
  }
  return source;
}

function help(io: Io, text: string): number {
  io.out(text);
  return 0;
}

/** The io with `--cwd` and `--env` applied. */
function at(io: Io, values: { cwd?: string | undefined; env?: string | undefined }): Io {
  if (values.env !== undefined) io.env.SPECTARUM_ENV = values.env;
  return values.cwd === undefined ? io : { ...io, cwd: resolve(io.cwd, values.cwd) };
}
