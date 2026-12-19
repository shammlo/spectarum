import type { StandardSchemaV1 } from "../resources/standard-schema.js";
import { type JsonSchema, jsonSchemaOf, resolve } from "./schema.js";

/** One branch of a discriminated union body: its discriminator value and its object schema. */
export interface UnionBranch {
  /** The value the discriminator holds in this branch. */
  readonly value: string | number | boolean;
  /** The branch as a whole document: its own keys, with the root's `$defs`. */
  readonly schema: JsonSchema;
}

/** A body that is one of several objects, told apart by one field (`type`, `kind`…). */
export interface BodyUnion {
  /** The field that tells the branches apart. */
  readonly discriminator: string;
  /** Each branch, by its discriminator value. */
  readonly branches: readonly UnionBranch[];
}

/**
 * The branches of a discriminated union (`z.discriminatedUnion("kind", […])`, or any
 * `anyOf`/`oneOf` of objects whose one field is a different constant in each), or `undefined`
 * for any other schema.
 */
export function bodyUnionOf(document: JsonSchema): BodyUnion | undefined {
  const root = resolve(document, document).schema;
  const key = Array.isArray(root.oneOf) ? "oneOf" : Array.isArray(root.anyOf) ? "anyOf" : undefined;
  if (key === undefined) return undefined;
  const { [key]: list, $defs, definitions, ...rest } = root;
  const defs = {
    ...(document.$defs !== undefined && { $defs: document.$defs }),
    ...(document.definitions !== undefined && { definitions: document.definitions }),
    ...($defs !== undefined && { $defs }),
    ...(definitions !== undefined && { definitions }),
  };
  const branches = (list as JsonSchema[]).map(
    (branch): JsonSchema => ({ ...rest, ...resolve(branch, document).schema, ...defs }),
  );
  if (branches.length < 2 || branches.some((branch) => typeof branch.properties !== "object")) {
    return undefined;
  }
  const propertiesOf = (branch: JsonSchema) => branch.properties as Record<string, JsonSchema>;
  const constOf = (node: JsonSchema | undefined): unknown => {
    if (node === undefined) return undefined;
    const plain = resolve(node, document).schema;
    if ("const" in plain) return plain.const;
    return Array.isArray(plain.enum) && plain.enum.length === 1 ? plain.enum[0] : undefined;
  };
  const candidates = Object.keys(propertiesOf(branches[0] as JsonSchema));
  for (const discriminator of candidates) {
    const values = branches.map((branch) => constOf(propertiesOf(branch)[discriminator]));
    const scalar = values.every(
      (value) =>
        typeof value === "string" || typeof value === "number" || typeof value === "boolean",
    );
    if (!scalar || new Set(values).size !== values.length) continue;
    return {
      discriminator,
      branches: branches.map((schema, index) => ({
        value: values[index] as string | number | boolean,
        schema,
      })),
    };
  }
  return undefined;
}

/**
 * The branch of a union body that `values` choose by their discriminator, as a schema a data
 * source reads like any other; the schema itself when it is no union or `values` choose none.
 * So a payload whose case sets `kind: "pickup"` is generated as a pickup, not a mix.
 */
export function branchSchema(
  schema: StandardSchemaV1,
  values: Readonly<Record<string, unknown>>,
): StandardSchemaV1 {
  let document: JsonSchema | undefined;
  try {
    document = jsonSchemaOf(schema);
  } catch {
    return schema;
  }
  const union = document && bodyUnionOf(document);
  if (!union || !Object.hasOwn(values, union.discriminator)) return schema;
  const chosen = union.branches.find((branch) => branch.value === values[union.discriminator]);
  if (!chosen) return schema;
  const standard = schema["~standard"];
  return {
    "~standard": {
      ...standard,
      jsonSchema: { input: () => ({ ...chosen.schema }), output: () => ({ ...chosen.schema }) },
    },
  } as StandardSchemaV1;
}
