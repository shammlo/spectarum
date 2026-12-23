import type { ResolvedConfig, Transport, TransportRequest } from "@spectarum/core";
import { causeOf, type Io, messageOf, painter } from "./io.js";
import { type CoreInternal, Project, packageJson, type Resources } from "./project.js";

export interface DoctorOptions {
  readonly config?: string | undefined;
  readonly resources?: string | undefined;
  /** Send nothing: check only what is on this machine. */
  readonly offline: boolean;
  readonly json: boolean;
}

interface Check {
  readonly name: string;
  readonly status: "ok" | "warning" | "failed";
  readonly detail: string;
}

/** The packages that run suites. A project needs one. */
const RUNNERS = ["@spectarum/playwright", "@spectarum/vitest"];
const PACKAGES = [
  "@spectarum/core",
  "@spectarum/data",
  "@spectarum/ui",
  ...RUNNERS,
  "@spectarum/appium",
];
const NODE = [20, 19] as const;

/** Checks a project's setup, from Node's version to each resource's list: `spectarum doctor`. */
export async function doctor(io: Io, options: DoctorOptions): Promise<number> {
  const checks: Check[] = [];
  const paint = painter(io.color);
  const marks = { ok: paint.green("✓"), warning: paint.yellow("!"), failed: paint.red("✗") };
  const add = (status: Check["status"], name: string, detail: string) => {
    checks.push({ name, status, detail });
    // As each is known: a slow API shows which check is waiting for it.
    if (!options.json) {
      const [first, ...rest] = detail.split("\n");
      io.out(`${marks[status]} ${paint.bold(name)}: ${first}`);
      for (const line of rest) io.out(`    ${line.trimStart()}`);
    }
  };

  await check(io, options, add);

  const failed = checks.filter(({ status }) => status === "failed").length;
  const warnings = checks.filter(({ status }) => status === "warning").length;
  if (options.json) io.out(JSON.stringify({ ok: failed === 0, checks }, null, 2));
  else {
    io.out("");
    io.out(
      failed > 0
        ? paint.red(`${failed} of ${checks.length} checks failed.`)
        : paint.green(
            `Ready: ${checks.length - warnings} checks passed${warnings > 0 ? `, ${warnings} to look at` : ""}.`,
          ),
    );
  }
  return failed > 0 ? 1 : 0;
}

type Add = (status: Check["status"], name: string, detail: string) => void;

async function check(io: Io, options: DoctorOptions, add: Add): Promise<void> {
  const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
  const recent = major > NODE[0] || (major === NODE[0] && minor >= NODE[1]);
  add(
    recent ? "ok" : "failed",
    "Node.js",
    recent
      ? process.versions.node
      : `${process.versions.node}; Spectarum needs ${NODE.join(".")} or later`,
  );

  const project = new Project(io.cwd);
  if (!checkPackages(project.root, add)) return;
  const { core, internal, node } = await project.core();

  const { files } = node.loadEnv({ cwd: project.root, target: io.env });
  const read = files.map((file) => project.show(file));
  const environment = io.env[node.ENVIRONMENT_ENV];
  if (environment && !read.some((file) => file.startsWith(`.env.${environment}`))) {
    add("warning", "Environment", `"${environment}" has no .env.${environment} file here`);
  } else if (read.length > 0) add("ok", "Environment", `read ${read.join(", ")}`);

  // The config and the resources are looked at apart: both may have something to fix.
  let config: ResolvedConfig | undefined;
  /** The platform whose permissions the config's `suites` test in every crudSuite. */
  let enforced: string | undefined;
  try {
    const path = project.configFile(options.config);
    const given = await project.config(path);
    config = core.resolveConfig(given, { env: io.env });
    if (given.suites?.api?.permissions) enforced = given.access?.platform;
    const names = Object.values(config.platforms).map(
      ({ name, baseUrl }) => `${name} (${baseUrl})`,
    );
    add("ok", "Config", `${project.show(path)}: ${names.join(", ")}`);
  } catch (error) {
    // A ConfigError lists every problem, a missing variable by its name; never a value.
    add("failed", "Config", messageOf(error));
  }

  let resources: Resources | undefined;
  try {
    const path = project.resourcesFile(options.resources);
    resources = await project.resources(path, internal.isResource);
    const names = Object.keys(resources);
    if (names.length === 0) {
      add("failed", "Resources", `${project.show(path)} exports no resource`);
      resources = undefined;
    } else add("ok", "Resources", `${project.show(path)}: ${names.join(", ")}`);
  } catch (error) {
    add("failed", "Resources", messageOf(error));
  }

  if (!config) return;
  for (const [name, resource] of Object.entries(resources ?? {})) {
    if (resource.platform in config.platforms) continue;
    add(
      "failed",
      `Resource ${name}`,
      `its platform "${resource.platform}" is not in the config (${Object.keys(config.platforms).join(", ")})`,
    );
  }
  for (const [name, resource] of Object.entries(resources ?? {})) {
    if (resource.platform !== enforced) continue;
    const open = Object.entries(resource.operations)
      .filter(([, operation]) => operation && operation.permission === undefined)
      .map(([operation]) => operation);
    if (open.length === 0) continue;
    add(
      "warning",
      `Resource ${name}`,
      `${open.join(", ")} ${open.length === 1 ? "states" : "state"} no \`permission\`, so no test checks who may use ${open.length === 1 ? "it" : "them"}`,
    );
  }
  if (options.offline) {
    add("warning", "API", "not checked: --offline");
    return;
  }

  const sent: TransportRequest[] = [];
  const fetching = node.nodeTransport();
  const transport: Transport = {
    send(request) {
      sent.push(request);
      return fetching.send(request);
    },
  };
  for (const platform of Object.values(config.platforms)) {
    const { redactor } = config;
    const http = new core.HttpClient({ platform, redactor, transport });
    try {
      // A 404 will do: something is there and speaks HTTP. A 502 is a gateway with nothing behind.
      const { status } = await http.withAuth(null).get("/");
      if (status < 500) add("ok", `API ${platform.name}`, `${platform.baseUrl} answers`);
      else add("warning", `API ${platform.name}`, `${platform.baseUrl} answers ${status}`);
    } catch (error) {
      add(
        "failed",
        `API ${platform.name}`,
        redactor.redact(`${platform.baseUrl} does not answer: ${causeOf(error)}`),
      );
      continue;
    }
    if (platform.auth) {
      try {
        const before = sent.length;
        await http.authHeaders();
        // A key or a token is only sent with a request: the resources below show if it is taken.
        const signedIn = sent.length > before;
        add(
          "ok",
          `Sign-in ${platform.name}`,
          `${platform.auth.kind}: ${signedIn ? "signed in" : "credentials set"}`,
        );
      } catch (error) {
        add("failed", `Sign-in ${platform.name}`, redactor.redact(messageOf(error)));
        continue;
      }
    }
    const own = Object.fromEntries(
      Object.entries(resources ?? {}).filter(([, { platform: of }]) => of === platform.name),
    );
    const client = core.createClient(config, own, { transport });
    await checkLists({ client, sent }, own, internal, (status, name, detail) =>
      add(status, name, redactor.redact(detail)),
    );
  }
}

/** Core, a runner, and what each package needs beside it. `false` when core is missing. */
function checkPackages(root: string, add: Add): boolean {
  const found = PACKAGES.flatMap((name) => packageJson(root, name) ?? []);
  const names = new Set(found.map(({ name }) => name));
  if (!names.has("@spectarum/core")) {
    add(
      "failed",
      "Packages",
      "@spectarum/core is not installed here; run this in your test project's folder",
    );
    return false;
  }
  add("ok", "Packages", found.map(({ name, version }) => `${name} ${version}`).join(", "));
  if (!RUNNERS.some((name) => names.has(name))) {
    add(
      "failed",
      "Runner",
      `none installed; add ${RUNNERS[0]} (with @playwright/test) or ${RUNNERS[1]} (with vitest)`,
    );
  }
  for (const { name, peerDependencies = {}, peerDependenciesMeta = {} } of found) {
    const missing = Object.keys(peerDependencies).filter(
      (peer) => !peerDependenciesMeta[peer]?.optional && !packageJson(root, peer),
    );
    if (missing.length > 0) add("failed", name, `needs ${missing.join(" and ")}, not installed`);
  }
  return true;
}

type Listed = { list?(): Promise<{ status: number }>; table?(): Promise<{ status: number }> };

/** Reads the first page of each resource that has a list, with the credentials and schemas set. */
async function checkLists(
  { client, sent }: { client: unknown; sent: readonly TransportRequest[] },
  resources: Resources,
  { hasOperation }: CoreInternal,
  add: Add,
): Promise<void> {
  for (const [name, resource] of Object.entries(resources)) {
    const operation = (["list", "table"] as const).find((each) => hasOperation(resource, each));
    // A nested resource's list needs a parent's id: there is nothing to read alone.
    if (!operation || /:\w/.test(resource.path)) continue;
    try {
      const api = (client as Record<string, Listed>)[name] as Listed;
      const { status } = await (api[operation] as () => Promise<{ status: number }>)();
      // The address as it was sent, prefix and all, without a query that may hold a key.
      const { method, url } = sent.at(-1) as TransportRequest;
      const where = `${method} ${new URL(url).pathname}`;
      if (status >= 200 && status < 300)
        add("ok", `Resource ${name}`, `${where} answers ${status}`);
      else if (status === 400 || status === 422) {
        add("warning", `Resource ${name}`, `${where} answers ${status}: it may need a query`);
      } else add("failed", `Resource ${name}`, `${where} answers ${status}${hint(status)}`);
    } catch (error) {
      add("failed", `Resource ${name}`, messageOf(error));
    }
  }
}

function hint(status: number): string {
  if (status === 401) return ": the API does not take these credentials";
  if (status === 403) return ": the account may not read them";
  if (status === 404) return ": check the resource's path and the platform's prefix";
  return "";
}
