import type { FormDriver } from "@spectarum/appium";

/** A value as the apps' "Visit booked" screen writes it. */
function written(field: string, value: unknown): string {
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (Array.isArray(value)) return [...value].sort().join(", ");
  // Android's photo picker keeps a picture's name to itself: its size says which was picked.
  if (value instanceof File) {
    return field === "photo" ? `${value.size} bytes` : `${value.name}, ${value.size} bytes`;
  }
  return String(value);
}

/**
 * Fails unless the "Visit booked" screen lists every value as it was filled: a form that shows
 * success may still have been given another day than the one the spec picked.
 */
export async function expectBooked(form: FormDriver): Promise<void> {
  const source = await form.driver.getPageSource();
  const wrong: string[] = [];
  for (const { field, value, filled } of form.values) {
    if (!filled || value === null) continue;
    const line = `${field}: ${written(field, value)}`;
    if (!source.includes(`"${line}"`)) {
      const shown = new RegExp(`"(${field}: [^"]*)"`).exec(source)?.[1] ?? "nothing";
      wrong.push(`${line} (the screen shows ${shown})`);
    }
  }
  if (wrong.length > 0) throw new Error(`Booked with other values:\n  - ${wrong.join("\n  - ")}`);
}
