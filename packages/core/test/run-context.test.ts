import { describe, expect, it } from "vitest";
import { isSpectarumValue, RUN_ID_ENV, SEED_ENV } from "../src/index.js";
import { compactUnique, createRunContext, generateRunId, resolveRunId } from "../src/internal.js";

describe("run context", () => {
  it("generates values unique per call and per worker", () => {
    const w0 = createRunContext({ runId: "abc123", workerIndex: 0 });
    const w1 = createRunContext({ runId: "abc123", workerIndex: 1 });
    const values = [w0.unique(), w0.unique("sku"), w1.unique(), w1.unique("sku")];
    expect(values).toEqual([
      "sp-abc123-w0-1",
      "sp-abc123-w0-2-sku",
      "sp-abc123-w1-1",
      "sp-abc123-w1-2-sku",
    ]);
    expect(new Set(values).size).toBe(values.length);
  });

  it("continues the count in a second context of the same worker", () => {
    const first = createRunContext({ runId: "shared1", workerIndex: 0 });
    expect(first.unique()).toBe("sp-shared1-w0-1");
    const second = createRunContext({ runId: "shared1", workerIndex: 0 });
    expect(second.unique()).toBe("sp-shared1-w0-2");
    expect(createRunContext({ runId: "shared1", workerIndex: 1 }).unique()).toBe("sp-shared1-w1-1");
  });

  it("shares the run id through the environment", () => {
    const env: Record<string, string | undefined> = {};
    const first = resolveRunId(env);
    expect(env[RUN_ID_ENV]).toBe(first);
    expect(resolveRunId(env)).toBe(first);
    expect(createRunContext({ env, workerIndex: 3 }).runId).toBe(first);
  });

  it("generates short alphanumeric run ids", () => {
    const id = generateRunId(Date.UTC(2026, 11, 2));
    expect(id).toMatch(/^[a-z0-9]{12,14}$/);
  });

  it("validates inputs", () => {
    expect(() => createRunContext({ runId: "bad id" })).toThrow(/Invalid run id/);
    expect(() => createRunContext({ runId: "ok", workerIndex: -1 })).toThrow(/worker index/);
  });

  it("takes run ids a CI sets, and none that holds a path", () => {
    const ci = createRunContext({ runId: "8812734-2", workerIndex: 0 });
    expect(ci.unique()).toBe("sp-8812734z02-w0-1");
    expect(createRunContext({ runId: "build_7.1" }).runId).toBe("build_7.1");
    for (const runId of ["/../../home", "a/b", "..", "-x", ""]) {
      expect(() => createRunContext({ runId })).toThrow(/Invalid run id/);
    }
    expect(() => resolveRunId({ [RUN_ID_ENV]: "feature/x" })).toThrow(
      /Invalid SPECTARUM_RUN_ID "feature\/x"/,
    );
  });

  it("gives run ids that differ only in separators or case different values", () => {
    const ids = ["12-3", "1-23", "123", "12_3", "12.3", "z123", "Ab-1", "aB-1", "ab-1", "zuab-1"];
    const values = ids.map((runId) => createRunContext({ runId, workerIndex: 0 }).unique());
    // Compared as a case-insensitive unique column would compare them.
    expect(new Set(values.map((value) => value.toLowerCase())).size).toBe(ids.length);
    for (const [index, value] of values.entries()) {
      expect(value).toMatch(/^sp-[a-z0-9]+-w0-1$/);
      for (const [other, runId] of ids.entries()) {
        expect(isSpectarumValue(value, runId), `${value} from ${runId}`).toBe(other === index);
      }
    }
  });

  it("shapes a value for a field of letters and digits that any run recognizes", () => {
    const shard = createRunContext({ runId: "shard-2", workerIndex: 3 });
    const value = shard.unique("Lamp-x");
    const compact = compactUnique(value);
    expect(compact).toMatch(/^sp[a-z0-9]+w3n\d+[a-z0-9]{2}Lampx$/);
    for (const shaped of [compact, compact.toUpperCase(), `${compact}@example.test`]) {
      expect(isSpectarumValue(shaped), shaped).toBe(true);
      expect(isSpectarumValue(shaped, "shard-2"), shaped).toBe(true);
      expect(isSpectarumValue(shaped, "shard-20"), shaped).toBe(false);
      expect(isSpectarumValue(shaped, "shard2"), shaped).toBe(false);
    }
    // A value unique() did not make only loses its separators.
    expect(compactUnique("sp-1f2e3d-4-lamp")).toBe("sp1f2e3d4lamp");
    // Words and codes that start the same way do not pass the check.
    for (const word of ["Sparrow2", "SPW2N4", "spaw0n1", "sp12w3n45ab", "spoon"]) {
      expect(isSpectarumValue(word), word).toBe(false);
    }
  });

  it("recognizes generated values", () => {
    const run = createRunContext({ runId: "r1" });
    const value = run.unique();
    expect(isSpectarumValue(value)).toBe(true);
    expect(isSpectarumValue(value, "r1")).toBe(true);
    expect(isSpectarumValue(value, "r2")).toBe(false);
    expect(isSpectarumValue("Lamp")).toBe(false);
  });

  it("recognizes generated values in every shape a field may give them", () => {
    const value = createRunContext({ runId: "mabc12ff09aa", workerIndex: 2 }).unique("sku");
    const compact = value.replace(/[^A-Za-z0-9]/g, "");
    // As written, upper case, underscores, inside an email or a URL: whatever the run.
    for (const shaped of [
      value,
      value.toUpperCase(),
      value.replaceAll("-", "_"),
      `${value}@example.test`,
      `https://example.test/${value}`,
    ]) {
      expect(isSpectarumValue(shaped), shaped).toBe(true);
      expect(isSpectarumValue(shaped, "mabc12ff09aa"), shaped).toBe(true);
      expect(isSpectarumValue(shaped, "other1"), shaped).toBe(false);
    }
    // With its separators simply removed, it has nothing to tell it from a word, so only its own
    // run knows it (`compactUnique` gives the shape every run knows).
    for (const shaped of [compact, compact.toUpperCase()]) {
      expect(isSpectarumValue(shaped)).toBe(false);
      expect(isSpectarumValue(shaped, "mabc12ff09aa")).toBe(true);
      expect(isSpectarumValue(shaped, "other1")).toBe(false);
    }
    // A run id with separators is matched by its own spelling, and no other run id's.
    const ci = createRunContext({ runId: "77-3" }).unique();
    expect(isSpectarumValue(ci, "77-3")).toBe(true);
    expect(isSpectarumValue(ci, "7-73")).toBe(false);
    expect(isSpectarumValue(ci, "773")).toBe(false);
    for (const other of ["spoon", "SPX-200", "wasp-abc-w1-2", "sp-abc-x1-2", "sp-"]) {
      expect(isSpectarumValue(other), other).toBe(false);
    }
  });

  it("derives the seed from the run id, so every worker agrees", () => {
    const a = createRunContext({ runId: "abc123", workerIndex: 0, env: {} });
    const b = createRunContext({ runId: "abc123", workerIndex: 5, env: {} });
    const c = createRunContext({ runId: "xyz789", workerIndex: 0, env: {} });
    expect(a.seed).toBe(b.seed);
    expect(a.seed).not.toBe(c.seed);
  });

  it("replays a seed from the option or SPECTARUM_SEED", () => {
    expect(createRunContext({ runId: "abc123", seed: 42, env: {} }).seed).toBe(42);
    expect(createRunContext({ runId: "abc123", env: { [SEED_ENV]: "81723" } }).seed).toBe(81723);
    expect(() => createRunContext({ runId: "abc123", env: { [SEED_ENV]: "abc" } })).toThrow(
      'SPECTARUM_SEED must be a non-negative integer, got "abc".',
    );
  });
});
