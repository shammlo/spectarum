# spectarum

The command line for [Spectarum](https://github.com/shammlo/spectarum), declarative API and web
testing for Playwright and Vitest. It starts a project, imports an OpenAPI document, lists the tests your suites hold, checks a project's setup, and
removes what stopped runs left behind; tests still run with your runner.

> Early release (0.x). Commands may still change before 1.0.

## `spectarum init`

```bash
npx spectarum init
```

Asks for your runner, your API's address, how you sign in and a first resource, then writes the
config, the resource, its suite and the runner's files, and installs the packages, this one
included. Your own files are never overwritten, and it never asks for a password: that goes in
`.env`. `npx spectarum init --help` lists the options that answer for you.

In a project that already uses Spectarum, install it instead: `pnpm add -D spectarum`. It reads your
TypeScript files as they are.

## `spectarum import`

```bash
npx spectarum import openapi.yaml                       # or .json, or an address
npx spectarum import openapi.yaml --resource products   # only this one
npx spectarum import openapi.yaml --dry-run             # write nothing
npx spectarum import openapi.yaml --update              # the document changed
```

Writes a resource and a suite for each collection an OpenAPI 3 document describes: schemas,
operations, actions, and what its records need. Skips the resources the project has, and never
overwrites a file. `--update` brings the document's changes into the files it wrote, and keeps yours:
commit the `spectarum.import.json` it writes, which tells the two apart. A document can't say what is unique or which permission is needed, so read the
files over.

## `spectarum coverage`

```bash
npx spectarum coverage openapi.yaml                       # what no suite tests
npx spectarum coverage openapi.yaml --min 80              # fail below 80%, for CI
npx spectarum coverage openapi.yaml --ignore "/auth/*"    # tested by hand
```

Compares an OpenAPI 3 document with the suites your files export. Sends nothing.

## `spectarum compare`

```bash
npx spectarum compare openapi.yaml            # where the API's answers differ from it
npx spectarum compare openapi.yaml --strict   # fail for fields it does not mention too
```

Sends the document's `GET` requests to your API, signed in as your config says, and compares each
answer's status, fields and types with the document. Never sends a request that writes.

## `spectarum list`

```bash
npx spectarum list                      # every test, by file and suite
npx spectarum list --tag happy          # only this tag
npx spectarum list --grep "orders.*404" # only matching titles
npx spectarum list --summary            # how many of each tag
npx spectarum list --json               # for other tools
```

Lists the suites exported from your `*.suite.ts` files, or from the files and folders you name.
Sends nothing: no running API or credentials are needed.

## `spectarum doctor`

```bash
npx spectarum doctor
npx spectarum doctor --offline          # send nothing
```

Checks Node.js, the installed packages, the config and its environment variables, that each API
answers and takes the sign-in, and that each resource's list can be read. Exits with 1 when
something must be fixed. Apart from signing in, it only sends `GET` requests, and it never prints a
password, token or key.

## `spectarum sweep`

```bash
npx spectarum sweep                     # list what stopped runs left on the API
npx spectarum sweep --delete            # delete it
npx spectarum sweep --older-than 1d     # only runs from over a day ago (default: 1h)
npx spectarum sweep --run <id>          # only one run's records
```

Deletes nothing without `--delete`. Records are found by the marker in every value Spectarum makes
(`sp-…`), in a record or in an object inside it, so read the list first.

`list`, `coverage`, `doctor` and `sweep` take `--cwd <folder>`, `--env <name>` (reads `.env.<name>` too) and `--json`.

Guide: [Command line](https://spectarum.shamlo.dev/guides/command-line).
