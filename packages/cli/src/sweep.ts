import type { SweepReport } from "@spectarum/core";
import { CliError, count, type Io, painter } from "./io.js";
import { Project, type Resources } from "./project.js";

export interface SweepOptions {
  readonly config?: string | undefined;
  readonly resources?: string | undefined;
  /** Delete what is found. Without it, it is only listed. */
  readonly delete: boolean;
  /** `30m`, `2h`, `1d`; `0` for every run, one still going included. */
  readonly olderThan?: string | undefined;
  /** Only this run's records, however recent. */
  readonly run?: string | undefined;
  /** Only these resources, by the names they are exported under. */
  readonly only: readonly string[];
  readonly json: boolean;
}

const HOUR = 3_600_000;
const UNITS: Readonly<Record<string, number>> = { m: 60_000, h: HOUR, d: 24 * HOUR };

/** Lists the records earlier runs left behind, and with `--delete` removes them: `spectarum sweep`. */
export async function sweep(io: Io, options: SweepOptions): Promise<number> {
  const age = options.olderThan ?? (options.run === undefined ? "1h" : "0");
  const olderThan = duration(age);

  const project = new Project(io.cwd);
  const { core, internal, node } = await project.core();
  node.loadEnv({ cwd: project.root, target: io.env });
  const config = core.resolveConfig(await project.config(project.configFile(options.config)), {
    env: io.env,
  });
  const path = project.resourcesFile(options.resources);
  const resources = pick(await project.resources(path, internal.isResource), options.only);

  const { bold, dim, green, red, yellow } = painter(io.color);
  const platforms = new Set(Object.values(resources).map(({ platform }) => platform));
  const targets = Object.values(config.platforms)
    .filter(({ name }) => platforms.has(name))
    .map(({ name, baseUrl }) => `${name} (${baseUrl})`);
  const whose = [
    options.run === undefined ? "test runs" : `run ${options.run}`,
    ...(olderThan > 0 ? [`started over ${age} ago`] : []),
  ].join(" ");
  // Said first: a wrong variable shows here, before anything is read or deleted.
  if (!options.json) {
    io.out(`${bold(targets.join(", "))}: records left by ${whose}`);
    io.out("");
  }

  let report: SweepReport;
  try {
    report = await core.sweep(config, resources, {
      dryRun: !options.delete,
      transport: node.nodeTransport(),
      ...(options.run !== undefined && { runId: options.run }),
      ...(olderThan > 0 && { olderThan }),
    });
  } catch (error) {
    throw new CliError(config.redactor.redact(error instanceof Error ? error.message : `${error}`));
  }
  const redact = (text: string) => config.redactor.redact(text);
  const { found, results, skipped, unread, ok } = report;
  const left = results.filter(({ outcome }) => outcome === "left-behind");

  if (options.json) {
    io.out(redact(JSON.stringify({ deleted: options.delete, ...report }, null, 2)));
    return ok ? 0 : 1;
  }
  for (const { resource, id, marked } of found) io.out(`  ${resource} ${id}  ${dim(marked)}`);
  if (found.length > 0) io.out("");
  for (const { label, status, reason } of left) {
    io.out(red(redact(`${label} is still there: ${reason ?? status ?? "not deleted"}`)));
  }
  for (const { resource, reason } of unread) {
    io.out(red(redact(`${resource} was not read to the end: ${reason}`)));
  }
  if (skipped.length > 0) {
    io.out(
      dim(
        `Not looked at: ${skipped.map(({ resource, reason }) => `${resource} (${reason})`).join(", ")}`,
      ),
    );
  }
  if (found.length === 0) io.out(ok ? green("Nothing left behind.") : "Nothing found.");
  else if (options.delete) {
    // Deleting a parent may have taken its children along: those are gone as well.
    const gone = `${count(results.length - left.length, "record")} deleted`;
    io.out(left.length === 0 ? green(`${gone}.`) : `${gone}, ${left.length} still there.`);
  } else {
    io.out(yellow(`${count(found.length, "record")} found. Nothing was deleted: add --delete.`));
  }
  return ok ? 0 : 1;
}

function duration(text: string): number {
  if (text === "0") return 0;
  const [, amount, unit] = /^(\d+)([mhd])$/.exec(text) ?? [];
  if (!amount || !unit) {
    throw new CliError(`--older-than ${text}: write it as 30m, 2h or 1d, or 0 for every run.`, 2);
  }
  return Number(amount) * (UNITS[unit] as number);
}

function pick(resources: Resources, only: readonly string[]): Resources {
  if (only.length === 0) return resources;
  return Object.fromEntries(
    only.map((name) => {
      const resource = resources[name];
      if (!resource) {
        throw new CliError(
          `--resource ${name}: no such resource. There are ${Object.keys(resources).join(", ")}.`,
          2,
        );
      }
      return [name, resource];
    }),
  );
}
