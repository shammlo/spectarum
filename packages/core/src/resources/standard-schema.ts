/**
 * The Standard Schema interface (https://standardschema.dev), implemented by Zod,
 * Valibot, ArkType and others. Copied as the spec recommends, so Spectarum depends on
 * no schema library.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  /** What the library implements of the spec: its name, and how to validate a value. */
  readonly "~standard": StandardSchemaV1.Props<Input, Output>;
}

/** The Standard Schema spec's types: a validation's result, its issues, and type inference. */
export declare namespace StandardSchemaV1 {
  /** What a schema library puts under `~standard`. */
  export interface Props<Input = unknown, Output = Input> {
    /** The Standard Schema version: 1. */
    readonly version: 1;
    /** The library: `"zod"`, `"valibot"`. */
    readonly vendor: string;
    /** Checks a value, and returns it parsed or the issues found. */
    readonly validate: (value: unknown) => Result<Output> | Promise<Result<Output>>;
    /** The input and output types, for type inference only. */
    readonly types?: Types<Input, Output> | undefined;
  }

  /** What `validate` returns: the value, or the issues. */
  export type Result<Output> = SuccessResult<Output> | FailureResult;

  /** A value that passed. */
  export interface SuccessResult<Output> {
    /** The parsed value. */
    readonly value: Output;
    /** Always absent. */
    readonly issues?: undefined;
  }

  /** A value that failed. */
  export interface FailureResult {
    /** What was wrong with it. */
    readonly issues: ReadonlyArray<Issue>;
  }

  /** One problem with a value. */
  export interface Issue {
    /** What is wrong. */
    readonly message: string;
    /** Where it is, from the root. */
    readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined;
  }

  /** One step of an issue's path. */
  export interface PathSegment {
    /** The key at that step. */
    readonly key: PropertyKey;
  }

  /** A schema's input and output types. */
  export interface Types<Input = unknown, Output = Input> {
    /** What the schema accepts. */
    readonly input: Input;
    /** What it gives once parsed. */
    readonly output: Output;
  }

  /** The type a schema accepts. */
  export type InferInput<Schema extends StandardSchemaV1> = NonNullable<
    Schema["~standard"]["types"]
  >["input"];

  /** The type a schema gives once parsed. */
  export type InferOutput<Schema extends StandardSchemaV1> = NonNullable<
    Schema["~standard"]["types"]
  >["output"];
}
