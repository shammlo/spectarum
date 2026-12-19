import type { DataSource } from "@spectarum/core";
import { loadFaker } from "./faker.js";
import { type FakerLike, generate } from "./generate.js";

/** What `schemaData` takes: how the runners generate payloads from schemas. */
export interface SchemaDataOptions {
  /**
   * The faker for `faker` hints. Defaults to `@faker-js/faker`; `false`
   * never loads it.
   */
  readonly faker?: FakerLike | false;
  /** Fill optional fields too (`"include"`, the default) or leave them out. */
  readonly optional?: "include" | "omit";
}

/**
 * Generates valid bodies from schemas: each resource's `create: { body }`, and the bodies of
 * actions. Put it in the config:
 *
 * ```ts
 * export default defineConfig({ platforms: { … }, data: schemaData() });
 * ```
 *
 * A resource's `sample`, `dependsOn` and per-call overrides win field by field.
 */
export function schemaData(options: SchemaDataOptions = {}): DataSource {
  return {
    async generate(schema, context) {
      const loaded = await loadFaker(options.faker);
      return generate(schema, {
        seed: context.seed,
        unique: context.unique,
        omit: context.omit,
        label: context.name,
        ...(loaded && { faker: loaded }),
        ...(options.optional && { optional: options.optional }),
      }) as Record<string, unknown>;
    },
  };
}
