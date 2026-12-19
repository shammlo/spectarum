import type { FieldError } from "./errors.ts";

export interface FieldSpec {
  /** `date` is a `YYYY-MM-DD` string; `list` an array of `choices`, sent as JSON or, in a
   * multipart body, as one comma-separated string. */
  readonly type: "string" | "number" | "integer" | "boolean" | "date" | "list";
  readonly required?: boolean;
  readonly nullable?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly min?: number;
  readonly max?: number;
  readonly pattern?: { readonly regex: RegExp; readonly message: string };
  readonly choices?: readonly string[];
  readonly default?: unknown;
}

export type ObjectSpec = Readonly<Record<string, FieldSpec>>;

export interface ValidationResult {
  readonly value: Record<string, unknown>;
  readonly errors: FieldError[];
}

/**
 * Validates a JSON body against a flat spec, collecting every error (not just the first),
 * the way most real frameworks do. With `partial`, missing fields are allowed (PATCH).
 */
export function validateObject(
  body: unknown,
  spec: ObjectSpec,
  options: { partial?: boolean; basePath?: readonly (string | number)[] } = {},
): ValidationResult {
  const basePath = options.basePath ?? [];
  const errors: FieldError[] = [];
  const value: Record<string, unknown> = {};

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    errors.push({
      path: [...basePath, "non_field_errors"],
      code: "invalid",
      message: "Invalid data. Expected a dictionary.",
    });
    return { value, errors };
  }
  const input = body as Record<string, unknown>;

  for (const [name, field] of Object.entries(spec)) {
    const path = [...basePath, name];
    const present = Object.hasOwn(input, name) && input[name] !== undefined;

    if (!present) {
      if (options.partial) continue;
      if (field.required) {
        errors.push({ path, code: "required", message: "This field is required." });
      } else if (field.default !== undefined) {
        // A copy: records must not share a default list.
        value[name] = Array.isArray(field.default) ? [...field.default] : field.default;
      } else if (field.nullable) {
        value[name] = null;
      }
      continue;
    }

    const raw = input[name];
    if (raw === null) {
      if (field.nullable) value[name] = null;
      else errors.push({ path, code: "null", message: "This field may not be null." });
      continue;
    }

    const error = checkField(raw, field);
    if (error) errors.push({ path, ...error });
    else value[name] = normalize(raw, field);
  }

  return { value, errors };
}

function checkField(raw: unknown, field: FieldSpec): Omit<FieldError, "path"> | undefined {
  switch (field.type) {
    case "string": {
      if (typeof raw !== "string") {
        return { code: "invalid", message: "Not a valid string." };
      }
      const trimmed = raw.trim();
      if (trimmed.length === 0) {
        return { code: "blank", message: "This field may not be blank." };
      }
      if (field.maxLength !== undefined && trimmed.length > field.maxLength) {
        return {
          code: "max_length",
          message: `Ensure this field has no more than ${field.maxLength} characters.`,
        };
      }
      if (field.minLength !== undefined && trimmed.length < field.minLength) {
        return {
          code: "min_length",
          message: `Ensure this field has at least ${field.minLength} characters.`,
        };
      }
      if (field.choices && !field.choices.includes(trimmed)) {
        return { code: "invalid_choice", message: `"${trimmed}" is not a valid choice.` };
      }
      if (field.pattern && !field.pattern.regex.test(trimmed)) {
        return { code: "invalid", message: field.pattern.message };
      }
      return undefined;
    }
    case "number":
    case "integer": {
      const num = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
      if (typeof num !== "number" || !Number.isFinite(num)) {
        return field.type === "integer"
          ? { code: "not_an_integer", message: "A valid integer is required." }
          : { code: "not_a_number", message: "A valid number is required." };
      }
      if (field.type === "integer" && !Number.isInteger(num)) {
        return { code: "not_an_integer", message: "A valid integer is required." };
      }
      if (field.min !== undefined && num < field.min) {
        return {
          code: "min_value",
          message: `Ensure this value is greater than or equal to ${field.min}.`,
        };
      }
      if (field.max !== undefined && num > field.max) {
        return {
          code: "max_value",
          message: `Ensure this value is less than or equal to ${field.max}.`,
        };
      }
      return undefined;
    }
    case "date": {
      if (typeof raw !== "string" || !isDate(raw.trim())) {
        return {
          code: "invalid",
          message: "Date has wrong format. Use one of these formats instead: YYYY-MM-DD.",
        };
      }
      return undefined;
    }
    case "list": {
      const items = listItems(raw);
      if (!items) return { code: "not_a_list", message: "Expected a list of items." };
      const wrong = items.find((item) => !field.choices?.includes(item));
      if (wrong !== undefined) {
        return { code: "invalid_choice", message: `"${wrong}" is not a valid choice.` };
      }
      return undefined;
    }
    case "boolean":
      return typeof raw === "boolean"
        ? undefined
        : { code: "invalid", message: "Must be a valid boolean." };
  }
}

function normalize(raw: unknown, field: FieldSpec): unknown {
  if (field.type === "string" || field.type === "date") return (raw as string).trim();
  if (field.type === "number" || field.type === "integer") return Number(raw);
  // In the choices' order, each once.
  if (field.type === "list") {
    const items = listItems(raw) ?? [];
    return (field.choices ?? []).filter((choice) => items.includes(choice));
  }
  return raw;
}

/** A list field's items: a JSON array of strings, or a form's comma-separated string. */
function listItems(raw: unknown): string[] | undefined {
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) return raw;
  return undefined;
}

/** A real calendar day as `YYYY-MM-DD`: 2026-02-30 is not. */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}
