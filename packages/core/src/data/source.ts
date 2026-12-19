import type { StandardSchemaV1 } from "../resources/standard-schema.js";

/** What a data source gets for one payload. */
export interface DataContext {
  /** What the payload is for in reports: `products`, or `changePassword` for an action's body. */
  readonly name: string;
  /** Derived from the run seed and the test, so a test's data does not depend on its worker. */
  readonly seed: string;
  /** Run-unique values for unique fields: `sp-<run>-w<worker>-<n>`. */
  readonly unique: (label?: string) => string;
  /** Fields set elsewhere (`sample`, `dependsOn`, overrides, path parameters): leave them out. */
  readonly omit: readonly string[];
}

/**
 * Makes valid bodies from a schema: create payloads for resources without (or with a partial)
 * `sample`, and the bodies of actions. Set it as `data` in the config, e.g. `data: schemaData()`
 * from `@spectarum/data`.
 */
export interface DataSource {
  /** A valid body for `schema`, seeded from `context`. */
  generate(
    schema: StandardSchemaV1,
    context: DataContext,
  ): Readonly<Record<string, unknown>> | Promise<Readonly<Record<string, unknown>>>;
}

/** What `@spectarum/data` exports that the default data source needs. */
export interface DataModule {
  schemaData(): DataSource;
}

/**
 * The data source runners use when the config sets no `data`: `schemaData()` from
 * `@spectarum/data`, loaded the first time a payload is generated. `load` imports the package from
 * the runner's own location, where it is an optional peer. When it is not installed, generating
 * fails with what to do instead.
 */
export function installedData(load: () => Promise<DataModule>): DataSource {
  let source: Promise<DataSource | undefined> | undefined;
  return {
    async generate(schema, context) {
      source ??= load().then(
        (module) => module.schemaData(),
        () => undefined,
      );
      const loaded = await source;
      if (!loaded) {
        throw new Error(
          `${context.name}: generating test data from its schema needs @spectarum/data. Install it, or give ${context.name} a \`sample\`.`,
        );
      }
      return loaded.generate(schema, context);
    },
  };
}
