import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { onTestFinished } from "vitest";
import { main } from "../src/main.js";

export const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));
const nodeModules = fileURLToPath(new URL("../node_modules", import.meta.url));

export interface Ran {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

/** Runs a command line in a folder, with only the variables given. */
export async function run(
  cwd: string,
  args: readonly string[],
  env: Record<string, string | undefined> = {},
): Promise<Ran> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, {
    cwd,
    env: { ...env },
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    color: false,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

/** A project of these files in a temporary folder, with what this package has installed. */
export function project(
  files: Readonly<Record<string, string>>,
  { install = true }: { install?: boolean } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), "spectarum-cli-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  if (install) symlinkSync(nodeModules, join(root, "node_modules"), "dir");
  return root;
}
