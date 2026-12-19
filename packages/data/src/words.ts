import type { Random } from "./random.js";

/** Plain words for text fields without a faker hint: readable in a failing request. */
const WORDS = [
  "amber",
  "anchor",
  "aspen",
  "atlas",
  "basil",
  "beacon",
  "birch",
  "bramble",
  "brook",
  "cedar",
  "cinder",
  "clover",
  "cobalt",
  "comet",
  "copper",
  "coral",
  "crest",
  "delta",
  "ember",
  "fable",
  "fern",
  "flint",
  "garnet",
  "glade",
  "granite",
  "harbor",
  "hazel",
  "heron",
  "indigo",
  "ivory",
  "juniper",
  "kestrel",
  "lagoon",
  "lantern",
  "linen",
  "maple",
  "marble",
  "meadow",
  "mosaic",
  "nimbus",
  "oak",
  "onyx",
  "orchid",
  "pebble",
  "pine",
  "quartz",
  "raven",
  "ridge",
  "saffron",
  "slate",
  "sorrel",
  "spruce",
  "summit",
  "thistle",
  "tide",
  "timber",
  "topaz",
  "tundra",
  "velvet",
  "willow",
] as const;

export function word(random: Random): string {
  return random.pick(WORDS);
}

/**
 * Capitalized words joined by spaces, between `min` and `max` characters. Whole words where the
 * range allows; cut to fit only when it does not (a `max` shorter than a word).
 */
export function text(random: Random, min: number, max: number): string {
  const target = random.int(min, max);
  let value = word(random);
  while (value.length < target) {
    const next = `${value} ${word(random)}`;
    if (next.length > max) break;
    value = next;
  }
  while (value.length < min) value += word(random);
  value = value.slice(0, max);
  if (value.endsWith(" ")) value = `${value.slice(0, -1)}x`;
  return value.charAt(0).toUpperCase() + value.slice(1);
}
