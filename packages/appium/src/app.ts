import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { closeAtEnd } from "@spectarum/core/internal";
import type { remote } from "webdriverio";
import { FormError } from "./errors.js";

/** What WebdriverIO's `remote()` takes: the Appium server and the capabilities. */
export type RemoteOptions = Parameters<typeof remote>[0];

/**
 * An app under test: the WebdriverIO session it runs in, opened once and shared by the cases of a
 * suite, with the app restarted before each case after the first.
 */
export interface MobileApp {
  /**
   * The session, with the app fresh: started on the first call, restarted after. With
   * `{ launch: false }` the app is stopped and left so, for a deep link to start it: a link sent
   * to an app still starting is lost, as React Native drops one that comes before its JavaScript
   * runs.
   */
  open(options?: OpenOptions): Promise<WebdriverIO.Browser>;
  /**
   * Ends the session, if one opened. `register` and `test` from `@spectarum/vitest` do it when the
   * test file ends; call it yourself with another `test`, or for a session `connect` made.
   */
  close(): Promise<void>;
}

/** How `MobileApp.open()` leaves the app. */
export interface OpenOptions {
  /** `false` stops the app and leaves it stopped, for a deep link to start. Defaults to `true`. */
  readonly launch?: boolean;
}

/** What `appium()` takes: where the session comes from, and how a case gets a fresh app. */
export interface AppiumOptions {
  /**
   * The Android app to test: its `.apk` file, from the folder the tests run in. It is all an app on
   * your own emulator needs: the server is `http://127.0.0.1:4723`, where `appium` listens, and the
   * app is given the permissions it asks for. `remote` changes any of it.
   */
  readonly apk?: string;
  /**
   * The Appium server and capabilities, given to WebdriverIO's `remote()`, for what `apk` does not
   * say: another server, a device farm, more capabilities. Without `apk`, it needs them all:
   * `{ port: 4723, capabilities: { platformName: "Android", "appium:automationName": "UiAutomator2", … } }`.
   */
  readonly remote?: RemoteOptions;
  /** Makes the session yourself instead, e.g. to reuse one your tests already have. */
  readonly connect?: () => Promise<WebdriverIO.Browser>;
  /**
   * What each case after the first does to start from a fresh app. `"restart"` (the default)
   * stops and starts the app, `"clear"` also erases what it stored (a login, a draft), `"none"`
   * leaves it as the last case left it, and a function does your own reset, such as opening a
   * deep link. With `"clear"`, Android takes back the permissions the app was given; they are
   * given again when the capabilities have `appium:autoGrantPermissions`.
   */
  readonly reset?: "restart" | "clear" | "none" | ((driver: WebdriverIO.Browser) => unknown);
  /**
   * The app to restart: its Android package or iOS bundle id. Defaults to the one Appium reads from
   * the app, or the capabilities' `appium:appPackage` or `appium:bundleId`.
   */
  readonly appId?: string;
  /**
   * Several devices or emulators, one per Vitest worker, so test files run on them side by side.
   * Each entry is capabilities merged into `remote`'s, such as `{ "appium:udid": "emulator-5556" }`;
   * worker n (Vitest's `VITEST_POOL_ID`) takes entry n. Each device also gets its own
   * UiAutomator2 `appium:systemPort` (8200 and up) or iOS `appium:wdaLocalPort` (8100 and up),
   * unless its entry gives one. Set Vitest's `maxWorkers` to the number of devices at most.
   */
  readonly devices?: readonly Readonly<Record<string, unknown>>[];
}

type Capabilities = Record<string, unknown>;

/** A capability, read from plain capabilities or from W3C `alwaysMatch`. */
function capability(source: { capabilities?: unknown } | undefined, name: string): unknown {
  const caps = source?.capabilities as Capabilities | undefined;
  if (!caps) return undefined;
  const always = caps.alwaysMatch as Record<string, unknown> | undefined;
  return caps[`appium:${name}`] ?? caps[name] ?? always?.[`appium:${name}`] ?? always?.[name];
}

/** An `.apk` named by an address or a farm's id (`https://…`, `bs://…`), not a file here. */
const ELSEWHERE = /^[a-z][\w+.-]+:/i;

/** What an app on your own emulator needs, with what `remote` says over it. */
function withApk(apk: string, remote: RemoteOptions | undefined): RemoteOptions {
  const given = ((remote as { capabilities?: Capabilities } | undefined)?.capabilities ??
    {}) as Capabilities;
  const always = given.alwaysMatch as Capabilities | undefined;
  const merged = {
    platformName: "Android",
    "appium:automationName": "UiAutomator2",
    "appium:app": ELSEWHERE.test(apk) ? apk : resolve(apk),
    "appium:autoGrantPermissions": true,
    "appium:newCommandTimeout": 300,
    ...(always ?? given),
  };
  return {
    hostname: "127.0.0.1",
    port: 4723,
    // WebdriverIO logs each failed request; the failures of a case say what matters.
    logLevel: "silent",
    // A machine without a device takes 20 seconds to say so, each time. The count is for every
    // request of the session, so a device farm keeps WebdriverIO's own, for a network that drops.
    ...(ELSEWHERE.test(apk) ? {} : { connectionRetryCount: 1 }),
    ...remote,
    capabilities: always ? { ...given, alwaysMatch: merged } : merged,
  } as RemoteOptions;
}

/** Why a session does not start on a machine new to Appium, and what to do about it. */
const NOT_STARTED: readonly (readonly [RegExp, string])[] = [
  [
    /unable to connect to|ECONNREFUSED/i,
    "No Appium server answers. Start one in another terminal, and leave it running: appium",
  ],
  [
    /could not find a driver for automationName/i,
    "Appium has no driver for Android yet. Install it, then start Appium again: appium driver install uiautomator2",
  ],
  [
    /could not find a connected android device/i,
    "No Android device is connected. Start an emulator from Android Studio's Device Manager, and check that this lists it: adb devices",
  ],
  [
    /neither ANDROID_HOME nor ANDROID_SDK_ROOT/i,
    "Appium does not know where the Android SDK is. Set ANDROID_HOME to its folder (Android Studio shows it under SDK Manager) in the terminal that runs appium, and start appium again.",
  ],
];

/** Something is missing on this machine: every case would fail the same way, after the same wait. */
class SetupError extends FormError {}

/** The error of a session that did not start, with what to do when it is a usual one. */
function notStarted(error: unknown): unknown {
  const message = String((error as { message?: unknown } | undefined)?.message ?? error);
  const known = NOT_STARTED.find(([pattern]) => pattern.test(message));
  if (!known) return error;
  return new SetupError(`appium(): ${known[1]}\n\nWhat Appium said: ${message}`);
}

/** The worker's device merged into `remote`'s capabilities, with a port of its own. */
function onDevice(
  remote: RemoteOptions | undefined,
  devices: readonly Readonly<Record<string, unknown>>[],
): RemoteOptions {
  if (!remote) {
    throw new TypeError(
      "appium(): devices goes with apk or remote: connect makes its own session.",
    );
  }
  if (devices.length === 0) throw new TypeError("appium(): devices is empty: list at least one.");
  const worker = Number(process.env.VITEST_POOL_ID ?? 1);
  const device = devices[worker - 1];
  if (!device) {
    throw new TypeError(
      `appium(): worker ${worker} has no device: devices lists ${devices.length}. Set Vitest's maxWorkers to ${devices.length} or fewer.`,
    );
  }
  const caps = (remote as { capabilities?: Record<string, unknown> }).capabilities ?? {};
  const always = caps.alwaysMatch as Record<string, unknown> | undefined;
  const merged = { ...(always ?? caps), ...device };
  const ios = String(merged.platformName ?? "").toLowerCase() === "ios";
  const port = ios ? "appium:wdaLocalPort" : "appium:systemPort";
  if (merged[port] === undefined) merged[port] = (ios ? 8100 : 8200) + worker - 1;
  const capabilities = always ? { ...caps, alwaysMatch: merged } : merged;
  return { ...remote, capabilities } as RemoteOptions;
}

/**
 * What an error says when the session is gone: Appium ended it (as after `newCommandTimeout`),
 * UiAutomator2's server on the device crashed, or the Appium server went away.
 */
const GONE =
  /invalid session id|session is either terminated or not started|instrumentation process is not running|ECONNREFUSED|ECONNRESET|socket hang up/i;

function isGone(error: unknown): boolean {
  const { name, message } = (error ?? {}) as { name?: unknown; message?: unknown };
  return GONE.test(`${String(name)} ${String(message ?? error)}`);
}

/**
 * Whether the session still answers. The orientation is a cheap question that Appium passes on to
 * the device, so a crash there shows too. An error that says something else is not a lost session.
 */
async function answers(driver: WebdriverIO.Browser): Promise<boolean> {
  try {
    await driver.getOrientation();
    return true;
  } catch (error) {
    return !isGone(error);
  }
}

/**
 * An app reached through an Appium server, for `formSuite`. The session starts when the first
 * case runs, and every case after it restarts the app, so each starts on its first screen. A
 * session that is gone when a case starts is replaced by a new one.
 *
 * @example
 * export const app = appium({ apk: "./app-release.apk" });
 */
export function appium(options: AppiumOptions): MobileApp {
  /**
   * Presses Back on what another app opened over the app under test, such as a file picker a
   * case left open. Android keeps it in the app's own task, so it would come back with the app
   * when that starts again.
   */
  const uncover = async (driver: WebdriverIO.Browser) => {
    const appId = appIdOf(driver);
    if (driver.isIOS || !appId) return;
    try {
      for (let presses = 0; presses < 4; presses++) {
        if ((await driver.execute("mobile: getCurrentPackage")) === appId) return;
        await driver.back();
      }
    } catch {
      // A session that has ended, or cannot tell: starting the app says so.
    }
  };
  const { apk } = options;
  if ((apk === undefined && !options.remote) === !options.connect) {
    throw new TypeError(
      'appium(): give the app to test, such as { apk: "./app-release.apk" }; or remote (the Appium server and capabilities), or connect on its own.',
    );
  }
  const asked = apk === undefined ? options.remote : withApk(apk, options.remote);
  const remoteOptions = options.devices ? onDevice(asked, options.devices) : asked;
  const reset = options.reset ?? "restart";
  let session: Promise<WebdriverIO.Browser> | undefined;
  let closed = () => {};
  let missing: SetupError | undefined;
  let opened = false;
  const connect = async () => {
    if (options.connect) return options.connect();
    if (missing) throw missing;
    if (apk !== undefined && !ELSEWHERE.test(apk) && !existsSync(apk)) {
      throw new SetupError(
        `appium(): there is no app at ${resolve(apk)}. Build the app first, or correct apk: it is read from the folder the tests run in.`,
      );
    }
    const { remote } = await import("webdriverio");
    try {
      const driver = await remote(remoteOptions as RemoteOptions);
      opened = true;
      closed();
      closed = closeAtEnd(() => app.close());
      return driver;
    } catch (error) {
      const why = notStarted(error);
      // Once a session has opened, the machine has all it needs: this is a drop, and may pass.
      if (why instanceof SetupError && !opened) missing = why;
      throw why;
    }
  };
  const start = () => {
    // A failed connect is not kept: the next case tries again.
    session = connect().catch((error: unknown) => {
      session = undefined;
      throw error;
    });
    return session;
  };
  const appIdOf = (driver: WebdriverIO.Browser) =>
    options.appId ??
    ([remoteOptions, driver]
      .flatMap((from) => [capability(from, "appPackage"), capability(from, "bundleId")])
      .find((id) => typeof id === "string") as string | undefined);
  const freshen = async (driver: WebdriverIO.Browser, launch: boolean) => {
    if (reset === "none") return;
    if (typeof reset === "function") {
      await reset(driver);
      return;
    }
    const appId = appIdOf(driver);
    if (!appId) {
      throw new FormError(
        'appium(): restarting the app between cases needs its id: give appId, or "appium:appPackage" (Android) or "appium:bundleId" (iOS) in the capabilities.',
      );
    }
    await uncover(driver);
    await driver.terminateApp(appId);
    if (reset === "clear") {
      await driver.execute("mobile: clearApp", driver.isIOS ? { bundleId: appId } : { appId });
      if (!driver.isIOS && capability(remoteOptions, "autoGrantPermissions") === true) {
        await driver.execute("mobile: changePermissions", {
          action: "grant",
          appPackage: appId,
          permissions: "all",
        });
      }
    }
    if (launch) await driver.activateApp(appId);
  };
  const app: MobileApp = {
    async open(how: OpenOptions = {}) {
      const launch = how.launch !== false;
      // A new session starts the app itself: nothing to reset, unless a link is to start it.
      const begin = async () => {
        const driver = await start();
        const appId = appIdOf(driver);
        if (!launch && appId) await driver.terminateApp(appId);
        return driver;
      };
      if (!session) return begin();
      const driver = await session;
      if (await answers(driver)) {
        try {
          await freshen(driver, launch);
          return driver;
        } catch (error) {
          if (!isGone(error)) throw error;
        }
      }
      // The session is gone. End what Appium may still hold of it, such as the device's port, and
      // start another, so one crash does not fail every case after it.
      session = undefined;
      await driver.deleteSession().catch(() => {});
      return begin();
    },
    async close() {
      const current = session;
      session = undefined;
      closed();
      // A session that never opened has nothing to end; the case that opened it failed already.
      const driver = await current?.catch(() => undefined);
      if (driver === undefined) return;
      await uncover(driver);
      await driver.deleteSession();
    },
  };
  return app;
}
