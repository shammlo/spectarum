import { slug, type TestCase, testCase } from "@spectarum/core";

/** The cases, with those `skip` names (by title or id) skipped for the reason it gives. */
export function withSkips(
  nodes: readonly TestCase[],
  skip: Readonly<Record<string, string>> | undefined,
  where: string,
): TestCase[] {
  if (!skip) return [...nodes];
  const byKey = new Map<string, number>();
  nodes.forEach((node, i) => {
    byKey.set(node.title, i);
    byKey.set(slug(node.title), i);
  });
  const reasons = new Map<number, string>();
  for (const [key, reason] of Object.entries(skip)) {
    const at = byKey.get(key);
    if (at === undefined) {
      throw new TypeError(
        `${where}: skip names no case "${key}" (cases: ${nodes.map((n) => n.title).join(", ")}).`,
      );
    }
    reasons.set(at, reason);
  }
  return nodes.map((node, i) => {
    const reason = reasons.get(i);
    if (reason === undefined) return node;
    return testCase(node.title, node.body, { ...(node.tags && { tags: node.tags }), skip: reason });
  });
}
