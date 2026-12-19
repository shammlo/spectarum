export type MutableEnv = Record<string, string | undefined>;

const fallbackEnv: MutableEnv = {};

/**
 * The host's environment variables: `process.env` in Node, or a module-local store
 * where `process` does not exist (browsers), so isomorphic code never crashes.
 */
export function hostEnv(): MutableEnv {
  const host = globalThis as { process?: { env: MutableEnv } };
  return host.process?.env ?? fallbackEnv;
}
