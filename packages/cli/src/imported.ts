import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CliError, firstLine } from "./io.js";

/**
 * What `spectarum import` wrote last, kept in the project beside the config. The next
 * `import --update` sets it against the document to know what changed there, and against the files
 * to know what changed here. To be committed, as a lockfile is.
 */
export const IMPORTED = "spectarum.import.json";

const ABOUT =
  "What spectarum import wrote, so that --update keeps your changes. Commit it; do not edit it.";

interface Written {
  readonly platform: string;
  readonly code: string;
}

export class Imported {
  readonly #path: string;
  readonly #files: Map<string, Written>;

  constructor(root: string) {
    this.#path = join(root, IMPORTED);
    this.#files = new Map(existsSync(this.#path) ? read(this.#path) : []);
  }

  get(file: string): string | undefined {
    return this.#files.get(file)?.code;
  }

  set(file: string, platform: string, code: string): void {
    this.#files.set(file, { platform, code });
  }

  files(platform: string): string[] {
    return [...this.#files].filter(([, own]) => own.platform === platform).map(([file]) => file);
  }

  save(): void {
    if (this.#files.size === 0) return;
    // Lines, so that a change to it reads as one in a review.
    const files = Object.fromEntries(
      [...this.#files]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([file, { platform, code }]) => [file, { platform, code: code.split("\n") }]),
    );
    writeFileSync(this.#path, `${JSON.stringify({ about: ABOUT, files }, null, 2)}\n`);
  }
}

function read(path: string): [string, Written][] {
  try {
    const { files } = JSON.parse(readFileSync(path, "utf8")) as {
      files: Record<string, { platform: string; code: readonly string[] }>;
    };
    return Object.entries(files).map(([file, { platform, code }]) => [
      file,
      { platform, code: code.join("\n") },
    ]);
  } catch (error) {
    throw new CliError(
      `${IMPORTED} cannot be read: ${firstLine(error)}. Restore it from git, or delete it: --update then leaves the files written so far alone.`,
    );
  }
}

/** Brings the document's changes into a file, keeping what was changed in it by hand. */
export function mergeInto(
  mine: string,
  { base, next, source }: { readonly base: string; readonly next: string; readonly source: string },
): { readonly code: string; readonly conflicts: number } {
  // A checkout on Windows may have turned every line's end: that is no change.
  const windows = mine.includes("\r\n");
  const own = windows ? mine.replaceAll("\r\n", "\n") : mine;
  const back = (code: string) => (windows ? code.replaceAll("\n", "\r\n") : code);
  if (own === base) return { code: back(next), conflicts: 0 };
  if (next === base || own === next) return { code: mine, conflicts: 0 };
  const { stdout, status } = git({ own, base, next }, ["own", "base", "next"], (paths) => [
    ...["merge-file", "-p", "-L", "yours", "-L", "last import", "-L", source],
    ...paths,
  ]);
  if (status === null || status > 127) throw new CliError("git merge-file failed.");
  return { code: back(stdout), conflicts: status };
}

/** The lines that differ, `- old` and `+ new`. */
export function changedLines(before: string, after: string): string[] {
  if (before === after) return [];
  const { stdout } = git({ before, after }, ["before", "after"], (paths) => [
    ...["diff", "--no-index", "--no-color", "--no-ext-diff", "-U0"],
    ...paths,
  ]);
  return stdout
    .split("\n")
    .filter((line) => /^[-+]/.test(line) && !/^(---|\+\+\+) /.test(line))
    .map((line) => `${line[0]} ${line.slice(1)}`)
    .filter((line) => line.trim().length > 1);
}

/** Runs git on some texts, in files of their own. */
function git(
  texts: Readonly<Record<string, string>>,
  names: readonly string[],
  args: (paths: readonly string[]) => readonly string[],
): { readonly stdout: string; readonly status: number | null } {
  const folder = mkdtempSync(join(tmpdir(), "spectarum-import-"));
  try {
    for (const [name, text] of Object.entries(texts)) writeFileSync(join(folder, name), text);
    const { error, stdout, status } = spawnSync("git", [...args(names)], {
      cwd: folder,
      encoding: "utf8",
    });
    if (error) {
      throw new CliError(
        `--update needs git, to put the document's changes and yours together: ${firstLine(error)}`,
      );
    }
    return { stdout, status };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
