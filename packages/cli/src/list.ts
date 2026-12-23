import type { PlanNode, PlannedCase } from "@spectarum/core";
import { CliError, count, firstLine, type Io, painter } from "./io.js";
import { type CoreInternal, defaultOf, Project } from "./project.js";

export interface ListOptions {
  readonly paths: readonly string[];
  readonly tags: readonly string[];
  readonly grep?: string | undefined;
  readonly summary: boolean;
  readonly json: boolean;
  readonly config?: string | undefined;
}

interface ListedFile {
  readonly file: string;
  readonly cases: readonly PlannedCase[];
}

/** Lists the tests the suites hold, sending nothing: `spectarum list`. */
export async function list(io: Io, options: ListOptions): Promise<number> {
  const project = new Project(io.cwd);
  const { internal, node } = await project.core();
  // A suite may read a variable as it loads; none is needed to list what most hold.
  node.loadEnv({ cwd: project.root, target: io.env });
  const files = project.suiteFiles(options.paths);
  if (files.length === 0) {
    throw new CliError(
      `No suites found: no file ending in .suite.ts in ${options.paths.join(", ") || project.root}. Name the files or folders to read: spectarum list suites/index.ts`,
    );
  }
  const config = await suiteDefaults(io, project, options.config);
  const filter = {
    ...(options.tags.length > 0 && { tags: options.tags }),
    ...(options.grep !== undefined && { grep: pattern(options.grep) }),
  };

  const listed: ListedFile[] = [];
  const failed: { file: string; error: string }[] = [];
  const seen = new Set<PlanNode>();
  for (const path of files) {
    const file = project.show(path);
    try {
      // An index exports the suites of other files again: each is listed once.
      const roots = suitesOf(await project.load(path), internal).filter((root) => !seen.has(root));
      for (const root of roots) seen.add(root);
      const cases = internal.planCases(internal.withDefaults(roots, config), filter);
      if (cases.length > 0) listed.push({ file, cases });
    } catch (error) {
      failed.push({ file, error: messageLines(error) });
    }
  }

  if (options.json) io.out(JSON.stringify(asJson(listed, failed), null, 2));
  else print(io, listed, options.summary);
  const { red } = painter(io.color);
  for (const { file, error } of failed) io.err(red(`${file} could not be read: ${error}`));
  if (failed.length > 0) return 1;
  if (listed.length === 0 && !options.json) {
    io.err(
      seen.size === 0
        ? `No suites are exported from ${files.map((file) => project.show(file)).join(", ")}.`
        : "No tests match.",
    );
    return 1;
  }
  return 0;
}

/** The config, for its `suites`. A project whose tests are only listed may have none yet. */
async function suiteDefaults(io: Io, project: Project, given: string | undefined) {
  try {
    return await project.config(project.configFile(given));
  } catch (error) {
    if (given !== undefined) throw error;
    if (project.hasConfig()) {
      io.err(
        `The config could not be read, so the checks its \`suites\` turn on are not listed: ${firstLine(error)}`,
      );
    }
    return undefined;
  }
}

/** Every line of a TypeError, which may name several suites; the first of any other error. */
function messageLines(error: unknown): string {
  return error instanceof Error && error.message.startsWith("The config's `suites`")
    ? error.message
    : firstLine(error);
}

/** The suites a module exports: on their own, in a list, or in a default export. */
export function suitesOf(
  module: Readonly<Record<string, unknown>>,
  { isSuite, isCase }: CoreInternal,
): PlanNode[] {
  const isNode = (value: unknown): value is PlanNode => isSuite(value) || isCase(value);
  const found = new Set<PlanNode>();
  for (const value of [defaultOf(module), ...Object.values(module)]) {
    const values = Array.isArray(value) ? value : [value];
    for (const each of values) if (isNode(each)) found.add(each);
  }
  return [...found];
}

function pattern(text: string): RegExp {
  try {
    return new RegExp(text, "i");
  } catch (error) {
    throw new CliError(`--grep ${text}: ${firstLine(error)}`, 2);
  }
}

function print(io: Io, listed: readonly ListedFile[], summary: boolean): void {
  const { bold, dim, yellow } = painter(io.color);
  for (const { file, cases } of listed) {
    io.out(`${bold(file)} ${dim(count(cases.length, "test"))}`);
    if (summary) io.out(`  ${tagCounts(cases)}`);
    else {
      let above: readonly string[] = [];
      for (const { titlePath, tags, status, skipReason } of cases) {
        const folders = titlePath.slice(0, -1);
        const shared = folders.findIndex((title, i) => title !== above[i]);
        // Each suite's title once, when the list enters it.
        if (shared !== -1) {
          for (let i = shared; i < folders.length; i++) io.out(`${indent(i + 1)}${folders[i]}`);
        }
        above = folders;
        const notes = [
          ...(tags.length > 0 ? [dim(tags.map((tag) => `@${tag}`).join(" "))] : []),
          // `skip: true` gives no reason of its own.
          ...(status === "skip"
            ? [yellow(skipReason === "skipped" ? "skipped" : `skipped: ${skipReason}`)]
            : []),
        ];
        io.out([`${indent(titlePath.length)}${titlePath.at(-1)}`, ...notes].join("  "));
      }
    }
    io.out("");
  }
  const all = listed.flatMap(({ cases }) => cases);
  if (all.length === 0) return;
  const skipped = all.filter(({ status }) => status === "skip").length;
  io.out(
    `${bold(count(all.length, "test"))} in ${count(listed.length, "file")}${skipped > 0 ? `, ${skipped} skipped` : ""}`,
  );
  if (!summary) io.out(dim(tagCounts(all)));
}

const indent = (depth: number) => "  ".repeat(depth);

/** `67 happy, 131 validation`, most first. A test with two tags counts under both. */
function tagCounts(cases: readonly PlannedCase[]): string {
  const counts = new Map<string, number>();
  for (const { tags } of cases) for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  const untagged = cases.filter(({ tags }) => tags.length === 0).length;
  return [
    ...[...counts].sort((a, b) => b[1] - a[1]).map(([tag, n]) => `${n} ${tag}`),
    ...(untagged > 0 ? [`${untagged} without a tag`] : []),
  ].join(", ");
}

function asJson(listed: readonly ListedFile[], failed: readonly { file: string; error: string }[]) {
  return {
    tests: listed.flatMap(({ file, cases }) =>
      cases.map(({ id, titlePath, tags, status, skipReason, needs }) => ({
        id,
        file,
        titlePath,
        tags,
        status,
        ...(skipReason !== undefined && { skipReason }),
        ...(needs !== undefined && { needs }),
      })),
    ),
    failed,
  };
}
