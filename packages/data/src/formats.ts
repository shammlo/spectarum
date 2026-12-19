import type { Random } from "./random.js";
import { word } from "./words.js";

const hex = (random: Random, length: number): string =>
  Array.from({ length }, () => random.int(0, 15).toString(16)).join("");
const pad = (value: number, length = 2): string => String(value).padStart(length, "0");

function date(random: Random): Date {
  const start = Date.UTC(2020, 0, 1);
  const end = Date.UTC(2030, 11, 31);
  return new Date(start + Math.floor(random.next() * (end - start)));
}

/** A value for a JSON Schema `format`, or `undefined` for a format it does not know. */
export function formatValue(format: string, random: Random): string | undefined {
  switch (format) {
    case "email":
    case "idn-email":
      return `${word(random)}.${word(random)}${random.int(1, 999)}@example.test`;
    case "uri":
    case "url":
    case "iri":
    case "uri-reference":
    case "iri-reference":
      return `https://example.test/${word(random)}/${random.int(1, 9999)}`;
    case "hostname":
    case "idn-hostname":
      return `${word(random)}.example.test`;
    case "uuid":
    case "guid":
      return `${hex(random, 8)}-${hex(random, 4)}-4${hex(random, 3)}-${random.pick(["8", "9", "a", "b"])}${hex(random, 3)}-${hex(random, 12)}`;
    case "date":
      return date(random).toISOString().slice(0, 10);
    case "date-time":
    case "datetime":
      return `${date(random).toISOString().slice(0, 19)}Z`;
    case "time":
      return `${pad(random.int(0, 23))}:${pad(random.int(0, 59))}:${pad(random.int(0, 59))}`;
    case "duration":
      return `P${random.int(1, 30)}D`;
    case "ipv4":
      return `10.${random.int(0, 255)}.${random.int(0, 255)}.${random.int(1, 254)}`;
    case "ipv6":
      return `fd00:${Array.from({ length: 7 }, () => hex(random, 4)).join(":")}`;
    case "byte":
    case "base64":
      return Buffer.from(`${word(random)} ${word(random)}`).toString("base64");
    default:
      return undefined;
  }
}
