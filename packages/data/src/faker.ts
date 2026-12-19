import type { FakerLike } from "./generate.js";

let installed: Promise<FakerLike | undefined> | undefined;

/**
 * The faker for `faker` hints: the one given, else `@faker-js/faker` when it is installed (an
 * optional peer, loaded once and only when needed), else none. `false` never loads it.
 */
export function loadFaker(given?: FakerLike | false): Promise<FakerLike | undefined> {
  if (given === false) return Promise.resolve(undefined);
  if (given) return Promise.resolve(given);
  installed ??= import("@faker-js/faker").then(
    (module) => module.faker as FakerLike,
    () => undefined,
  );
  return installed;
}
