import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { JsonSchema } from "../../src/data/schema.js";
import {
  UNKNOWN_ID,
  UNKNOWN_UUID,
  unknownIdFor,
  unknownReference,
} from "../../src/plan/invalid.js";

const field = (schema: z.ZodType) =>
  (z.toJSONSchema(z.object({ id: schema })) as unknown as { properties: { id: JsonSchema } })
    .properties.id;

describe("unknownIdFor", () => {
  it("is a UUID of the version the id's schema accepts, so the API answers not found", () => {
    expect(unknownIdFor(field(z.uuid()))).toBe(UNKNOWN_UUID);
    expect(unknownIdFor(field(z.uuidv4()))).toBe(UNKNOWN_UUID);
    const v7 = unknownIdFor(field(z.uuidv7()));
    expect(v7).toBe("00000000-0000-7000-8000-000000000000");
    expect(z.uuidv7().safeParse(v7).success).toBe(true);
    expect(z.uuidv6().safeParse(unknownIdFor(field(z.uuidv6()))).success).toBe(true);
  });

  it("is a number for other ids", () => {
    expect(unknownIdFor(field(z.int()))).toBe(UNKNOWN_ID);
    expect(unknownIdFor(undefined)).toBe(UNKNOWN_ID);
  });
});

describe("unknownReference", () => {
  it("picks an id of the kind a schema describes", () => {
    expect(unknownReference("ownerId", z.uuidv7()).data).toEqual({
      ownerId: "00000000-0000-7000-8000-000000000000",
    });
    expect(unknownReference("ownerId").data).toEqual({ ownerId: UNKNOWN_ID });
    expect(unknownReference("ownerId", "missing").data).toEqual({ ownerId: "missing" });
  });
});
