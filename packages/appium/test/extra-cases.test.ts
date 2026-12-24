import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCase, planCases } from "@spectarum/core/internal";
import { checkbox, formSpec, text } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { a11yProblems } from "../src/a11y.ts";
import { crashIn } from "../src/evidence.ts";
import { appium, type FormSuiteOptions, formSuite, openForm } from "../src/index.ts";
import { fakeApp, signupScreen, type View } from "./fake-app.ts";

const noteForm = formSpec({
  name: "note form",
  fields: { title: text().required(), terms: checkbox({ label: "Terms" }).required() },
  submit: { name: "Save" },
  success: { text: "Note saved" },
});

type Faults = {
  /** Loses what was typed when the device turns, or when the app comes back. */
  forgets?: "rotate" | "background";
  /** Shows success with no connection. */
  optimistic?: boolean;
  /** Says nothing with no connection. */
  silent?: boolean;
  /** The device's network cannot be turned back on. */
  stuck?: boolean;
  /** Leaves without asking. */
  leaves?: boolean;
  /** Its success and offline messages are toasts. */
  toasts?: boolean;
};

/** A note form that knows whether the device is online, in a dialog-asking app. */
function noteApp(faults: Faults = {}) {
  const fresh = { title: "", terms: false, done: false, message: "", asking: false, home: false };
  const state = { ...fresh };
  const device = { wifi: true, data: true, turns: [] as string[], away: 0 };
  const box = (y: number) => ({ x: 20, y, width: 680, height: 60 });
  const label = (key: string, value: string, y: number, resourceId?: string): View => ({
    key,
    className: "android.widget.TextView",
    text: value,
    ...(resourceId && { resourceId }),
    rect: box(y),
  });
  const render = (): View[] => {
    if (state.home) return [label("home", "Home", 0)];
    if (state.asking) return [label("ask", "Discard changes?", 300, "android:id/alertTitle")];
    if (state.done) return faults.toasts ? [] : [label("ok", "Note saved", 0)];
    return [
      {
        key: "title",
        className: "android.widget.EditText",
        resourceId: "title",
        text: state.title || undefined,
        rect: box(0),
        onText: (value) => {
          state.title = value;
        },
      },
      {
        key: "terms",
        className: "android.widget.CheckBox",
        resourceId: "terms",
        checkable: true,
        checked: state.terms,
        rect: box(80),
        onClick: () => {
          state.terms = !state.terms;
        },
      },
      ...(state.message && !faults.toasts ? [label("message", state.message, 160)] : []),
      {
        key: "submit",
        className: "android.widget.Button",
        resourceId: "submit",
        text: "Save",
        rect: box(240),
        onClick: () => {
          if (!state.title || !state.terms) state.message = "Fill everything in";
          else if (device.wifi || faults.optimistic) state.done = true;
          else if (!faults.silent) state.message = "You are offline";
        },
      },
    ];
  };
  const forget = (when: Faults["forgets"]) => {
    if (faults.forgets === when) state.title = "";
  };
  const { driver, calls } = fakeApp(render, {
    toast: () =>
      faults.toasts ? (state.done ? "Note saved" : state.message || undefined) : undefined,
    onBack: () => {
      if (faults.leaves) state.home = true;
      else state.asking = true;
    },
    onRotate: (to) => {
      device.turns.push(to);
      if (to === "LANDSCAPE") forget("rotate");
    },
    scripts: {
      getConnectivity: () => ({ wifi: device.wifi, data: device.data }),
      setConnectivity: (to) => {
        if (faults.stuck && to.wifi) throw new Error("svc wifi failed");
        return Object.assign(device, to);
      },
      backgroundApp: ({ seconds }) => {
        device.away = Number(seconds);
        forget("background");
      },
      getDisplayDensity: () => 160,
    },
  });
  const app = appium({ connect: async () => driver, reset: () => Object.assign(state, fresh) });
  return { app, device, driver, calls, state };
}

async function runOne(
  options: Partial<FormSuiteOptions>,
  app: ReturnType<typeof appium>,
  spec = noteForm,
) {
  const suite = formSuite(spec, {
    app,
    generated: false,
    timeout: 400,
    artifacts: false,
    ...options,
  });
  const [planned, ...more] = planCases(suite);
  expect(more).toEqual([]);
  const result = await executeCase(planned as never, undefined);
  return {
    title: result.titlePath.at(-1),
    status: result.status,
    message: (result.error as Error | undefined)?.message ?? "",
  };
}

const LONG = { timeout: 30_000 };

describe.concurrent("the offline case", () => {
  it.each([
    ["on the screen", {}],
    ["in a toast", { toasts: true }],
  ])("reads the message %s, and submits again online", LONG, async (_, faults) => {
    const { app, device } = noteApp(faults);
    const result = await runOne({ offline: { text: /offline/i } }, app);
    expect(result).toEqual({
      title: "shows an error when offline",
      status: "passed",
      message: "",
    });
    expect(device).toMatchObject({ wifi: true, data: true });
  });

  it(
    "fails an app that shows success, and one that says nothing; the network is back",
    LONG,
    async () => {
      const happy = noteApp({ optimistic: true });
      const quiet = noteApp({ silent: true });
      const [wrong, silent] = await Promise.all([
        runOne({ offline: { text: /offline/i } }, happy.app),
        runOne({ offline: { text: /offline/i } }, quiet.app),
      ]);
      expect(wrong.message).toMatch(/device was offline, yet the form was accepted/);
      expect(silent.message).toMatch(/did not show \/offline\/i/);
      expect(happy.device.wifi && quiet.device.wifi).toBe(true);
    },
  );
});

it("says when the network could not be turned back on", LONG, async () => {
  const { app } = noteApp({ optimistic: true, stuck: true });
  const { message } = await runOne({ offline: { text: /offline/i } }, app);
  expect(message).toMatch(/yet the form was accepted[\s\S]*could not be turned back on.*svc wifi/);
});

describe.concurrent("the rotate and background cases", () => {
  it("pass when the form holds its values, and turn the device back", LONG, async () => {
    const turned = noteApp();
    const left = noteApp();
    expect(await runOne({ rotate: true }, turned.app)).toMatchObject({
      title: "keeps its values when rotated",
      status: "passed",
    });
    expect(turned.device.turns).toEqual(["LANDSCAPE", "PORTRAIT"]);
    expect(await runOne({ background: { seconds: 5 } }, left.app)).toMatchObject({
      title: "keeps its values in the background",
      status: "passed",
    });
    expect(left.device.away).toBe(5);
  });

  it.each([
    [
      "rotate",
      { rotate: true },
      /lost what was typed after it was rotated:\n {2}- title held ".+" and now holds ""/,
    ],
    [
      "background",
      { background: true },
      /lost what was typed after it was in the background:\n {2}- title/,
    ],
  ] as const)("fail an app that forgets: %s", LONG, async (forgets, options, message) => {
    const { app, device } = noteApp({ forgets });
    const result = await runOne(options, app);
    expect(result.message).toMatch(message);
    if (forgets === "rotate") expect(device.turns.at(-1)).toBe("PORTRAIT");
  });
});

describe.concurrent("the unsaved changes case", () => {
  it("expects a dialog after Back, or the text of the app's own", LONG, async () => {
    const title = "warns before leaving with unsaved changes";
    expect(await runOne({ unsavedChanges: true }, noteApp().app)).toMatchObject({
      title,
      status: "passed",
    });
    const own = await runOne({ unsavedChanges: { text: /discard/i } }, noteApp().app);
    expect(own.status).toBe("passed");
    const gone = await runOne({ unsavedChanges: true }, noteApp({ leaves: true }).app);
    expect(gone.message).toMatch(/showed no dialog of Android's.*unsavedChanges: \{ text/);
  });
});

describe("the accessibility case", () => {
  const xml = (views: string) =>
    `<hierarchy><android.widget.ScrollView class="android.widget.ScrollView" scrollable="true" bounds="[0,0][1080,2000]">${views}</android.widget.ScrollView></hierarchy>`;
  const control = (attributes: string, inside = "", bounds = "[100,100][300,300]") =>
    `<android.view.View class="android.view.View" clickable="true" enabled="true" bounds="${bounds}" ${attributes}>${inside}</android.view.View>`;

  it("finds controls with no name and small ones, and takes a name from inside", () => {
    const check = (views: string, options = {}) => a11yProblems(xml(views), 320, options);
    expect(check(control('content-desc="Close"'))).toEqual([]);
    const named = '<v class="v" text="Save" bounds="[110,110][200,200]"/>';
    expect(check(control("", named))).toEqual([]);
    expect(check(control('resource-id="app:id/close"'))).toEqual([
      expect.stringMatching(/View with the id "close" has no name/),
    ]);
    // 60 px at 320 dpi is 30 dp.
    const small = control('text="i"', "", "[100,100][300,160]");
    expect(check(small)).toEqual([expect.stringMatching(/"i" is 100×30 dp, smaller than 48×48/)]);
    expect(check(small, { minSize: 24 })).toEqual([]);
    expect(check(small, { minSize: false })).toEqual([]);
    expect(check(small, { ignore: ["i"] })).toEqual([]);
    // Cut off by the scroll view's edge: its size is not known.
    expect(check(control('text="Next"', "", "[100,1980][300,2000]"))).toEqual([]);
  });

  it("fails a form with an unnamed checkbox", async () => {
    const { app } = noteApp();
    const result = await runOne({ a11y: true }, app);
    expect(result.title).toBe("has no accessibility problems");
    expect(result.message).toMatch(/EditText with the id "title" has no name/);
    expect(result.message).toMatch(/CheckBox with the id "terms" has no name/);
    const ignored = await runOne({ a11y: { ignore: ["title", "terms"] } }, noteApp().app);
    expect(ignored.status).toBe("passed");
  });
});

it("names what is wrong with the cases' options", () => {
  const { app } = noteApp();
  const make = (options: object) => () => formSuite(noteForm, { app, ...options } as never);
  expect(make({ offline: true })).toThrow(/offline: must be \{ text, retry \}/);
  expect(make({ offline: {} })).toThrow(/offline\.text: what the app shows/);
  expect(make({ background: { minutes: 1 } })).toThrow(/background\.minutes: unknown option/);
  expect(make({ unsavedChanges: { text: 1 } })).toThrow(/unsavedChanges\.text/);
  expect(make({ a11y: { size: 1 } })).toThrow(/a11y\.size: unknown option/);
});

describe("a toast", () => {
  it("is a sign of success, and an error the spec finds by its text", async () => {
    const { driver, state } = noteApp({ toasts: true });
    const spec = formSpec({
      name: "note form",
      fields: {
        title: text({ locate: { testId: "title" } }).required(),
        terms: checkbox({ label: "Terms", error: { text: "Fill everything in" } }).required(),
      },
      submit: { name: "Save" },
      success: { text: "Note saved" },
    });
    const form = await openForm(driver, spec, { timeout: 400 });
    await form.fill({ terms: false });
    await form.submit();
    const report = await form.expectRejected("terms");
    expect(report.readings.find((r) => r.found)).toEqual({
      rule: "a toast",
      found: true,
      text: "Fill everything in",
    });
    state.terms = true;
    await form.submit();
    await form.expectAccepted();
  });
});

describe("a failure's evidence", () => {
  const JAVA = [
    "12-21 21:00:00.000  1  1 I Other   : before",
    "12-21 21:00:00.100 42 42 E AndroidRuntime: FATAL EXCEPTION: main",
    "12-21 21:00:00.100 42 42 E AndroidRuntime: Process: dev.demo, PID: 42",
    "12-21 21:00:00.100 42 42 E AndroidRuntime: java.lang.IllegalStateException: no total",
    "12-21 21:00:00.100 42 42 E AndroidRuntime: \tat dev.demo.Main.save(Main.kt:12)",
  ];

  it("reads a crash from the device's log, and leaves out another app's", () => {
    expect(crashIn(JAVA, "dev.demo")).toBe(
      "The app crashed: java.lang.IllegalStateException: no total",
    );
    expect(crashIn(JAVA, "dev.other")).toBeUndefined();
    expect(
      crashIn(
        [
          "12-21 21:00:00.000 9 9 E ActivityManager: ANR in dev.demo (dev.demo/.Main)",
          "12-21 21:00:00.000 9 9 E ActivityManager: Reason: Input dispatching timed out",
        ],
        "dev.demo",
      ),
    ).toBe("The app stopped responding: Input dispatching timed out");
    expect(
      crashIn(
        [
          "12-21 21:00:00.000 9 9 F DEBUG   : pid: 42, tid: 42, name: main  >>> dev.demo <<<",
          "12-21 21:00:00.000 9 9 F DEBUG   : signal 11 (SIGSEGV), code 1 (SEGV_MAPERR)",
        ],
        "dev.demo",
      ),
    ).toBe("The app crashed: SIGSEGV in native code");
    expect(
      crashIn(
        ["12-21 21:00:00.000 9 9 E flutter : [ERROR:x.cc(1)] Unhandled Exception: Bad state: none"],
        "dev.demo",
      ),
    ).toBe("The app logged an unhandled exception: Bad state: none");
  });

  it.each([
    ["with a video", "an mp4"],
    ["on a device that cannot record", undefined],
  ])("saves the log and names the crash, %s", async (_, video) => {
    const dir = await mkdtemp(join(tmpdir(), "spectarum-"));
    const screen = signupScreen({});
    const log = ["an earlier case's line"];
    const { driver } = fakeApp(screen.render, { log, ...(video && { video }) });
    // The app crashes as the case goes on.
    const type = driver.isKeyboardShown.bind(driver);
    driver.isKeyboardShown = async () => {
      if (!log.length) log.push(...JAVA.map((l) => l.replace("dev.demo,", "dev.spectarum.demo,")));
      return type();
    };
    const missing = formSpec({
      name: "signup form",
      fields: { nothing: text() },
      submit: { name: "Go" },
      success: { text: "Done" },
    });
    const app = appium({ connect: async () => driver });
    const suite = formSuite(missing, { app, timeout: 100, artifacts: dir, video: true });
    const [planned] = planCases(suite);
    const result = await executeCase(planned as never, undefined);
    const message = (result.error as Error).message;
    expect(message).toMatch(/The app crashed: java\.lang\.IllegalStateException: no total/);
    const files = await readdir(join(dir, "signup-form"));
    const base = "submits-a-valid-form";
    expect(files.sort()).toEqual(
      [`${base}.log`, ...(video ? [`${base}.mp4`] : []), `${base}.png`, `${base}.xml`].sort(),
    );
    const saved = await readFile(join(dir, "signup-form", `${base}.log`), "utf8");
    expect(saved).not.toContain("an earlier case's line");
    if (video) {
      expect(await readFile(join(dir, "signup-form", `${base}.mp4`), "utf8")).toBe(video);
    } else {
      expect(message).toContain("No video: this device cannot record");
    }
  });

  it("stops the recording of a case that passes", async () => {
    const { driver, calls, state } = noteApp();
    driver.startRecordingScreen = async () => "";
    const app = appium({ connect: async () => driver, reset: () => Object.assign(state) });
    const dir = await mkdtemp(join(tmpdir(), "spectarum-"));
    const suite = formSuite(noteForm, {
      app,
      timeout: 300,
      artifacts: dir,
      video: true,
      fields: [],
    });
    const [planned] = planCases(suite);
    expect((await executeCase(planned as never, undefined)).status).toBe("passed");
    expect(calls.restarts).toContain("stop recording");
    expect(await readdir(dir)).toEqual([]);
  });
});
