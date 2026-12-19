/**
 * A seeded source of randomness. The same seed always gives the same values, and `fork` gives an
 * independent stream per label, so adding a field to a schema does not change the others.
 */
export interface Random {
  /** The seed it was made from, as a string. */
  readonly seed: string;
  /** A number in [0, 1). */
  next(): number;
  /** An integer in [min, max], both included. */
  int(min: number, max: number): number;
  /** One of `items`, at random. Throws on an empty list. */
  pick<T>(items: readonly T[]): T;
  /** `true` with this probability: half the time by default. */
  chance(probability?: number): boolean;
  /** An independent stream for `label`, the same for every run of the same seed. */
  fork(label: string): Random;
}

/** A seeded source of randomness: the same `seed` always gives the same values. */
export function random(seed: string | number): Random {
  const key = String(seed);
  const next = sfc32(...hash128(key));
  const self: Random = {
    seed: key,
    next,
    int(min, max) {
      if (max < min) throw new RangeError(`int(${min}, ${max}): max is below min.`);
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(items) {
      if (items.length === 0) throw new RangeError("pick() needs at least one item.");
      return items[self.int(0, items.length - 1)] as (typeof items)[number];
    },
    chance(probability = 0.5) {
      return next() < probability;
    },
    fork(label) {
      return random(`${key}/${label}`);
    },
  };
  return self;
}

/** cyrb128: four 32-bit seeds from a string. */
function hash128(text: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** sfc32: a small, fast generator with good statistical quality. */
function sfc32(a: number, b: number, c: number, d: number): () => number {
  let [s0, s1, s2, s3] = [a, b, c, d];
  return () => {
    s0 >>>= 0;
    s1 >>>= 0;
    s2 >>>= 0;
    s3 >>>= 0;
    let t = (s0 + s1) | 0;
    s0 = s1 ^ (s1 >>> 9);
    s1 = (s2 + (s2 << 3)) | 0;
    s2 = (s2 << 21) | (s2 >>> 11);
    s3 = (s3 + 1) | 0;
    t = (t + s3) | 0;
    s2 = (s2 + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}
