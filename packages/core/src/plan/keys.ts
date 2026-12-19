/**
 * Unknown keys in options are mistakes TypeScript catches but plain JavaScript, a cast or a spread
 * does not; silently ignored, they leave a test out without a word. This names them.
 */
export function rejectUnknown(
  where: string,
  value: unknown,
  allowed: Readonly<Record<string, unknown>>,
  hints: Readonly<Record<string, string>> = {},
): void {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const known = Object.keys(allowed);
  const problems = Object.keys(value)
    .filter((key) => !(key in allowed))
    .map((key) => {
      const hint = hints[key] ?? closest(key, known);
      return `\`${key}\`${hint ? `: ${hint}` : ""}`;
    });
  if (problems.length === 0) return;
  const listed = problems.join("; ");
  // A hint ends in a question mark; a full stop after it would read "?."
  const stop = listed.endsWith("?") ? "" : ".";
  throw new TypeError(
    `${where}: unknown ${problems.length === 1 ? "option" : "options"} ${listed}${stop} Known: ${known.join(", ")}.`,
  );
}

function closest(key: string, known: readonly string[]): string | undefined {
  let best: string | undefined;
  let score = Math.max(2, Math.floor(key.length / 3)) + 1;
  for (const candidate of known) {
    const d = distance(key.toLowerCase(), candidate.toLowerCase());
    if (d < score) [best, score] = [candidate, d];
  }
  return best ? `did you mean \`${best}\`?` : undefined;
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j] as number;
      row[j] = Math.min(
        (row[j] as number) + 1,
        (row[j - 1] as number) + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      previous = current;
    }
  }
  return row[b.length] as number;
}

/** The keys every node takes. */
export const NODE_KEYS = { tags: 1, only: 1, skip: 1, needs: 1, serial: 1, browser: 1 } as const;
