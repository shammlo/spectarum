import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type CaseContext, slug } from "@spectarum/core";

/** The session a case opened, once it has one: to save what the app showed when it failed. */
export interface Seen {
  driver?: WebdriverIO.Browser;
  /** Whether a video is being recorded, or why it is not. */
  video?: "recording" | { readonly failed: string };
  /** Masks secrets in the texts saved: a page source or a device log may hold what was typed. */
  mask?: (text: string) => string;
}

/** What a failing case saves, and where. */
export interface EvidenceOptions {
  /** The folder; `false` saves nothing. */
  readonly artifacts?: string | false | undefined;
  /** Whether to record a video of every case, kept for the ones that fail. */
  readonly video?: boolean | undefined;
}

/** Where failing cases save what the app showed, unless `artifacts` says otherwise. */
const ARTIFACTS = "test-results/appium";

/** The longest a recording runs, in seconds: Android's own limit is 3 minutes unless told. */
const VIDEO_LIMIT = 600;

/**
 * Notes the session a case runs in, and starts what a failure will need: a clean device log, so
 * the one saved is about this case, and the video. Neither ever fails the case.
 */
export async function watch(
  driver: WebdriverIO.Browser,
  seen: Seen,
  options: EvidenceOptions,
): Promise<void> {
  seen.driver = driver;
  if (options.artifacts === false) return;
  // Appium gives each log line once: reading the log now leaves only what comes after.
  await deviceLog(driver);
  if (!options.video) return;
  try {
    await driver.startRecordingScreen({ timeLimit: VIDEO_LIMIT, forceRestart: true });
    seen.video = "recording";
  } catch (error) {
    seen.video = { failed: String((error as Error)?.message ?? error).split("\n")[0] as string };
  }
}

/**
 * A case's body that, when it fails, saves a screenshot, the page source, the device's log and,
 * with `video`, a recording (`<artifacts>/<suite>/<case>.png`, `.xml`, `.log` and `.mp4`), and
 * adds their paths to the error, after the crash the log shows, if any.
 */
export function saving(
  options: EvidenceOptions,
  suiteTitle: string,
  caseTitle: string,
  body: (context: CaseContext, seen: Seen) => Promise<void>,
): (context: CaseContext) => Promise<void> {
  return async (context) => {
    const seen: Seen = {};
    try {
      await body(context, seen);
    } catch (error) {
      const dir = options.artifacts ?? ARTIFACTS;
      if (dir !== false && seen.driver) {
        const saved = await save(seen.driver, seen, join(dir, slug(suiteTitle)), slug(caseTitle));
        if (saved.length > 0 && error instanceof Error) error.message += `\n${saved.join("\n")}`;
      }
      throw error;
    }
    if (seen.video === "recording") await seen.driver?.stopRecordingScreen().catch(() => {});
  };
}

/** Saves what the app shows now, never throwing: the lines that say where each file is. */
async function save(
  driver: WebdriverIO.Browser,
  seen: Seen,
  dir: string,
  name: string,
): Promise<string[]> {
  const lines: string[] = [];
  try {
    await mkdir(dir, { recursive: true });
  } catch {
    return lines;
  }
  const log = await deviceLog(driver);
  const mask = seen.mask ?? ((text: string) => text);
  const crash = crashIn(log, appOf(driver));
  if (crash) lines.push(mask(crash));
  const files: { label: string; file: string; read(): Promise<string | Buffer | undefined> }[] = [
    {
      label: "Screenshot",
      file: `${name}.png`,
      read: async () => Buffer.from(await driver.takeScreenshot(), "base64"),
    },
    {
      label: "Page source",
      file: `${name}.xml`,
      read: async () => mask(await driver.getPageSource()),
    },
    {
      label: "Device log",
      file: `${name}.log`,
      read: async () => (log.length > 0 ? mask(`${log.join("\n")}\n`) : undefined),
    },
  ];
  if (seen.video === "recording") {
    files.push({
      label: "Video",
      file: `${name}.mp4`,
      read: async () => {
        const video = await driver.stopRecordingScreen();
        return video ? Buffer.from(video, "base64") : undefined;
      },
    });
  } else if (seen.video) {
    lines.push(`No video: ${seen.video.failed}`);
  }
  for (const { label, file, read } of files) {
    try {
      const path = join(dir, file);
      const contents = await read();
      if (contents === undefined) continue;
      await writeFile(path, contents);
      lines.push(`${label}: ${path}`);
    } catch {
      // A session that is gone has nothing to show.
    }
  }
  return lines;
}

/** The app under test, from the session's capabilities. */
function appOf(driver: WebdriverIO.Browser): string | undefined {
  const caps = (driver.capabilities ?? {}) as Record<string, unknown>;
  const app = caps["appium:appPackage"] ?? caps.appPackage;
  return typeof app === "string" ? app : undefined;
}

/** The device's log since it was last read, line by line; empty when it cannot be read. */
async function deviceLog(driver: WebdriverIO.Browser): Promise<string[]> {
  if (driver.isIOS) return [];
  try {
    const entries = (await driver.getLogs("logcat")) as { message?: unknown }[];
    return entries.map((entry) => String(entry.message ?? ""));
  } catch {
    return [];
  }
}

/** What a log line says, without its time, process and tag: `E AndroidRuntime: <this>`. */
function saidBy(line: string, tag: string): string | undefined {
  const at = new RegExp(`\\b[A-Z][ /]${tag}\\s*(?:\\(\\s*\\d+\\))?\\s*: ?(.*)$`).exec(line);
  return at?.[1];
}

/**
 * How the app crashed, from the device's log: an uncaught exception, a native crash, or the app
 * not responding; else an exception Flutter logged and went on after. `undefined` when the log
 * shows none. Another app's crash is left out when `app` is known.
 */
export function crashIn(lines: readonly string[], app: string | undefined): string | undefined {
  for (const [i, line] of lines.entries()) {
    if (saidBy(line, "AndroidRuntime")?.startsWith("FATAL EXCEPTION")) {
      const said = lines
        .slice(i + 1, i + 12)
        .map((next) => saidBy(next, "AndroidRuntime"))
        .filter((next) => next !== undefined);
      const process = /^Process: ([^,\s]+)/.exec(said[0] ?? "")?.[1];
      if (app && process && process.split(":")[0] !== app) continue;
      const reason = said.find((next) => next.trim() !== "" && !/^(Process|PID): /.test(next));
      return `The app crashed: ${reason?.trim() ?? "an uncaught exception"}`;
    }
    const native = /\bsignal \d+ \((SIG[A-Z]+)\)/.exec(line);
    if (native && saidBy(line, "DEBUG") !== undefined) {
      const near = lines.slice(Math.max(0, i - 8), i).join("\n");
      if (app && !near.includes(app)) continue;
      return `The app crashed: ${native[1]} in native code`;
    }
    const anr = /\bANR in ([\w.]+)/.exec(line);
    if (anr && (!app || anr[1] === app)) {
      const reason = lines
        .slice(i + 1, i + 5)
        .map((next) => /\bReason: (.+)$/.exec(next)?.[1])
        .find((next) => next !== undefined);
      return `The app stopped responding${reason ? `: ${reason}` : ""}`;
    }
  }
  for (const line of lines) {
    const dart = /Unhandled Exception: (.+)$/.exec(saidBy(line, "flutter") ?? "");
    if (dart) return `The app logged an unhandled exception: ${dart[1]}`;
  }
  return undefined;
}
