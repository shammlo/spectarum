import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import type { Resource, SpectarumConfig } from "@spectarum/core";
import { createJiti, type Jiti } from "jiti";
import { CliError } from "./io.js";

/** The project's own `@spectarum/core`: the copy its config and suites are made with. */
export type Core = typeof import("@spectarum/core");
export type CoreInternal = typeof import("@spectarum/core/internal");
export type CoreNode = typeof import("@spectarum/core/node");

type Module = Readonly<Record<string, unknown>>;
export type Resources = Readonly<Record<string, Resource>>;

export const EXTENSIONS = [".ts", ".mts", ".js", ".mjs"];
const SUITE_FILE = /\.suite\.(ts|mts|js|mjs)$/;
/** Folders no suite is written in. Those starting with a dot are left out too. */
const IGNORED = new Set(["node_modules", "dist", "build", "coverage", "test-results"]);

/** A user's project: finds its files, and loads them (TypeScript included) without a runner. */
export class Project {
  readonly #jiti: Jiti;

  constructor(readonly root: string) {
    if (!existsSync(root) || !statSync(root).isDirectory()) {
      throw new CliError(`${root} is not a folder.`, 2);
    }
    this.#jiti = createJiti(pathToFileURL(root + sep).href, {
      interopDefault: false,
      // Nothing is written in the user's project, or left stale after an edit.
      fsCache: false,
      tsconfigPaths: true,
    });
  }

  /** A path as messages show it: from the project's folder. */
  show(path: string): string {
    const from = relative(this.root, path);
    return from === "" ? "." : from.split(sep).join("/");
  }

  load(path: string): Promise<Module> {
    return this.#jiti.import<Module>(path);
  }

  /** The project's core. Loaded like its config, so both share one copy. */
  async core(): Promise<{ core: Core; internal: CoreInternal; node: CoreNode }> {
    if (!packageJson(this.root, "@spectarum/core")) {
      throw new CliError(
        `@spectarum/core is not installed in ${this.root}. Run this in your test project's folder, or install it: npm install --save-dev @spectarum/core`,
      );
    }
    const [core, internal, node] = await Promise.all([
      this.load("@spectarum/core"),
      this.load("@spectarum/core/internal"),
      this.load("@spectarum/core/node"),
    ]);
    return {
      core: core as unknown as Core,
      internal: internal as unknown as CoreInternal,
      node: node as unknown as CoreNode,
    };
  }

  /** The config file: the one given, else `spectarum.config.ts` in the project's folder. */
  configFile(given?: string): string {
    return this.#file(given, ["spectarum.config"], "config", "--config");
  }

  /** Whether the project's folder holds a `spectarum.config` file. */
  hasConfig(): boolean {
    return EXTENSIONS.some((extension) =>
      existsSync(join(this.root, `spectarum.config${extension}`)),
    );
  }

  /** The resources: the file given, else `resources/index.ts`, else `resources.ts`. */
  resourcesFile(given?: string): string {
    return this.#file(given, ["resources/index", "resources"], "resources", "--resources");
  }

  async config(path: string): Promise<SpectarumConfig> {
    const value = defaultOf(await this.load(path));
    if (typeof value !== "object" || value === null || !("platforms" in value)) {
      throw new CliError(
        `${this.show(path)} has no config: export it as the default (export default defineConfig({ … })).`,
      );
    }
    return value as SpectarumConfig;
  }

  /** The resources a file exports, by the names it exports them under. */
  async resources(path: string, isResource: (value: unknown) => boolean): Promise<Resources> {
    const module = await this.load(path);
    const nested = module.default;
    const from = {
      ...(typeof nested === "object" && nested !== null && !isResource(nested) ? nested : {}),
      ...module,
    };
    return Object.fromEntries(
      Object.entries(from).filter(([, value]) => isResource(value)),
    ) as Resources;
  }

  /** The suite files in the paths given (files or folders), else in the whole project. */
  suiteFiles(paths: readonly string[]): string[] {
    const files = new Set<string>();
    for (const given of paths.length > 0 ? paths : [this.root]) {
      const path = isAbsolute(given) ? given : resolve(this.root, given);
      if (!existsSync(path)) throw new CliError(`${given}: no such file or folder.`, 2);
      // A file is read whatever its name: an index that exports every suite, say.
      if (statSync(path).isDirectory()) for (const file of suitesUnder(path)) files.add(file);
      else files.add(path);
    }
    return [...files];
  }

  #file(given: string | undefined, names: readonly string[], what: string, flag: string): string {
    if (given !== undefined) {
      const path = isAbsolute(given) ? given : resolve(this.root, given);
      if (!existsSync(path)) throw new CliError(`${flag} ${given}: no such file.`, 2);
      return path;
    }
    for (const name of names) {
      for (const extension of EXTENSIONS) {
        const path = join(this.root, `${name}${extension}`);
        if (existsSync(path)) return path;
      }
    }
    throw new CliError(
      `No ${what} file in ${this.root}: looked for ${names.map((name) => `${name}.ts`).join(" and ")}. Run this in your test project's folder, or give the file with ${flag}.`,
    );
  }
}

function suitesUnder(folder: string): string[] {
  const files: string[] = [];
  const entries = readdirSync(folder, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : 1,
  );
  for (const entry of entries) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      if (!IGNORED.has(entry.name) && !entry.name.startsWith(".")) files.push(...suitesUnder(path));
    } else if (SUITE_FILE.test(entry.name)) files.push(path);
  }
  return files;
}

/** A module's default export, also from a CommonJS project, where it is wrapped once more. */
export function defaultOf(module: Module): unknown {
  const value = module.default;
  if (typeof value === "object" && value !== null && "default" in value && "__esModule" in value) {
    return (value as Module).default;
  }
  return value;
}

export interface PackageJson {
  readonly name: string;
  readonly version: string;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>;
}

/** An installed package's manifest, looked for as Node does: here, then in each folder above. */
export function packageJson(from: string, name: string): PackageJson | undefined {
  for (let folder = from; ; folder = dirname(folder)) {
    const path = join(folder, "node_modules", name, "package.json");
    if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as PackageJson;
    if (dirname(folder) === folder) return undefined;
  }
}
