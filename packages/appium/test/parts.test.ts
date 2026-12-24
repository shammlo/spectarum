import { resolve } from "node:path";
import { closeOpened } from "@spectarum/core/internal";
import { email, formSpec } from "@spectarum/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appium } from "../src/index.ts";
import { screenTexts, textsBelow } from "../src/screen.ts";
import { byDescription, byId, editableByText, fullPattern, textMatches } from "../src/selectors.ts";
import { fieldWays, openWays, submitWays } from "../src/strategies.ts";
import { fakeApp } from "./fake-app.ts";

const remoteCalls: unknown[] = [];
let nextDriver: WebdriverIO.Browser | undefined;
let failWith: Error | undefined;
vi.mock("webdriverio", () => ({
  remote: async (options: unknown) => {
    remoteCalls.push(options);
    if (failWith) throw failWith;
    return nextDriver;
  },
}));

afterEach(() => {
  failWith = undefined;
});

describe("selectors", () => {
  it("finds an id by accessibility id, then by resource id with or without the package", () => {
    expect(byId("email", "android")).toEqual([
      "~email",
      'android=new UiSelector().resourceIdMatches("(.+:id/)?email")',
    ]);
    expect(byId("plan.team", "android")[1]).toBe(
      'android=new UiSelector().resourceIdMatches("(.+:id/)?plan\\.team")',
    );
    expect(byId("email", "ios")).toEqual(["~email"]);
  });

  it("turns strings and patterns into whole-text Java patterns", () => {
    expect(fullPattern("Save")).toBe("(?is).*Save.*");
    expect(fullPattern("a.b", true)).toBe("(?s)(?:a\\.b)");
    // Ends in ")", never in a backslash the server would take as escaping the closing quote.
    expect(fullPattern("C:\\", true)).toBe("(?s)(?:C:\\\\)");
    expect(fullPattern(/^Email$/i)).toBe("(?is).*(?:^Email$).*");
    expect(fullPattern(/saved/)).toBe("(?s).*(?:saved).*");
    expect(fullPattern(/^a$/mu)).toBe("(?ms).*(?:^a$).*");
  });

  it("escapes only quotes, as the UiAutomator2 server un-escapes only quotes", () => {
    expect(byDescription('Say "hi"', "android")).toBe(
      'android=new UiSelector().descriptionMatches("(?is).*Say \\"hi\\".*")',
    );
    // A backslash reaches Java as it is: `\d`, not `\\d`.
    expect(editableByText(/\d+/, "android")).toBe(
      'android=new UiSelector().className("android.widget.EditText").textMatches("(?s).*(?:\\d+).*")',
    );
    expect(byDescription("Email", "ios")).toBe(
      '-ios predicate string:label MATCHES "(?is).*Email.*"',
    );
  });

  it("sends a label, a button name and an open name as Java reads them", async () => {
    const spec = formSpec({
      fields: { email: email() },
      open: { name: "New category" },
      submit: { name: "Save category" },
    });
    const { driver, calls } = fakeApp(() => []);
    for (const way of [
      ...fieldWays("email", spec.fields.email as never, "android"),
      ...openWays(spec, "android"),
      ...submitWays(spec, "android"),
    ]) {
      await way.all(driver);
    }
    expect(calls.selectors).toEqual(
      expect.arrayContaining([
        'android=new UiSelector().className("android.widget.EditText").textMatches("(?is).*(?:^\\s*Email\\s*(?:\\*|\\(required\\))?\\s*$).*")',
        'android=new UiSelector().textMatches("(?is).*(?:^\\s*New\\s+category\\s*(?:\\*|\\(required\\))?\\s*$).*")',
        'android=new UiSelector().descriptionMatches("(?is).*(?:^\\s*Save\\s+category\\s*(?:\\*|\\(required\\))?\\s*$).*")',
      ]),
    );
  });

  it("matches text the way the selectors do", () => {
    expect(textMatches("Account created", "account")).toBe(true);
    expect(textMatches("Account created", "account", true)).toBe(false);
    expect(textMatches("Saved", /^saved$/i)).toBe(true);
  });
});

describe("page source", () => {
  const source = `<?xml version="1.0"?><hierarchy>
    <android.widget.TextView class="android.widget.TextView" text="Email" bounds="[20,0][700,30]" displayed="true"/>
    <android.widget.EditText class="android.widget.EditText" text="a@b.co" bounds="[20,40][700,100]" displayed="true"/>
    <android.widget.TextView class="android.widget.TextView" text="Enter a &quot;valid&quot; email" bounds="[20,110][700,140]" displayed="true"/>
    <android.widget.TextView class="android.widget.TextView" text="Hidden" bounds="[20,110][700,140]" displayed="false"/>
    <android.widget.EditText class="android.widget.EditText" text="" bounds="[20,180][700,240]" displayed="true"/>
    <android.widget.TextView class="android.widget.TextView" text="Too far" bounds="[20,250][700,280]" displayed="true"/>
  </hierarchy>`;

  it("reads every shown text with its box", () => {
    const texts = screenTexts(source);
    expect(texts.map((t) => t.text)).toEqual([
      "Email",
      "a@b.co",
      'Enter a "valid" email',
      "",
      "Too far",
    ]);
    expect(texts[0]?.rect).toEqual({ x: 20, y: 0, width: 680, height: 30 });
  });

  it("reads XCUITest's boxes", () => {
    const texts = screenTexts(
      '<XCUIElementTypeStaticText type="XCUIElementTypeStaticText" label="Saved" x="10" y="20" width="100" height="30" visible="true"/>',
    );
    expect(texts).toEqual([
      { text: "Saved", rect: { x: 10, y: 20, width: 100, height: 30 }, control: false },
    ]);
  });

  it("finds the texts below a field, up to the next control", () => {
    const below = textsBelow(screenTexts(source), { x: 20, y: 40, width: 680, height: 60 });
    expect(below.map((t) => t.text)).toEqual(['Enter a "valid" email']);
  });
});

describe("appium()", () => {
  it("connects once and restarts the app before each case after the first", async () => {
    const { driver, calls } = fakeApp(() => []);
    let connects = 0;
    const app = appium({
      connect: async () => {
        connects++;
        return driver;
      },
      appId: "dev.spectarum.demo",
    });
    await app.open();
    await app.open();
    await app.open();
    expect(connects).toBe(1);
    expect(calls.restarts).toEqual([
      "terminate dev.spectarum.demo",
      "activate dev.spectarum.demo",
      "terminate dev.spectarum.demo",
      "activate dev.spectarum.demo",
    ]);
    await app.close();
    expect(calls.restarts.at(-1)).toBe("delete");
  });

  it.each([
    [true, ["terminate", "clear", "grant all", "activate"]],
    [false, ["terminate", "clear", "activate"]],
  ])("erases the app's data with reset: clear (autoGrantPermissions: %s)", async (grants, want) => {
    const did: string[] = [];
    const { driver } = fakeApp(() => [], {
      scripts: {
        clearApp: ({ appId }) => did.push(appId === "com.demo" ? "clear" : `clear ${appId}`),
        changePermissions: ({ action, permissions }) => did.push(`${action} ${permissions}`),
      },
    });
    driver.terminateApp = async () => void did.push("terminate");
    driver.activateApp = async () => void did.push("activate");
    nextDriver = driver;
    const app = appium({
      reset: "clear",
      remote: {
        capabilities: {
          platformName: "Android",
          "appium:appPackage": "com.demo",
          "appium:autoGrantPermissions": grants,
        },
      },
    });
    await app.open();
    expect(did).toEqual([]);
    await app.open();
    expect(did).toEqual(want);
  });

  it("leaves a picker a case left open, before the app restarts and as the session ends", async () => {
    let over = 0;
    const did: string[] = [];
    const { driver } = fakeApp(() => [], {
      scripts: { getCurrentPackage: () => (over > 0 ? "com.android.documentsui" : "com.demo") },
    });
    driver.back = async () => {
      over--;
      did.push("back");
    };
    driver.terminateApp = async () => void did.push("terminate");
    driver.activateApp = async () => void did.push("activate");
    driver.deleteSession = async () => void did.push("delete");
    const app = appium({ connect: async () => driver, appId: "com.demo" });
    await app.open();
    over = 2;
    await app.open();
    expect(did).toEqual(["back", "back", "terminate", "activate"]);
    did.length = 0;
    over = 1;
    await app.close();
    expect(did).toEqual(["back", "delete"]);
  });

  it("connects with remote() and reads the app id from the capabilities", async () => {
    const { driver, calls } = fakeApp(() => []);
    remoteCalls.length = 0;
    nextDriver = driver;
    const remote = {
      port: 4723,
      capabilities: {
        alwaysMatch: { platformName: "Android", "appium:appPackage": "com.demo" },
        firstMatch: [{}],
      },
    };
    const app = appium({ remote });
    await app.open();
    await app.open();
    expect(remoteCalls).toEqual([remote]);
    expect(calls.restarts).toEqual(["terminate com.demo", "activate com.demo"]);
  });

  it("gives each Vitest worker its own device and port", async () => {
    const { driver } = fakeApp(() => []);
    nextDriver = driver;
    const devices = [{ "appium:udid": "emulator-5554" }, { "appium:udid": "emulator-5556" }];
    const remote = {
      port: 4723,
      capabilities: { platformName: "Android", "appium:appPackage": "com.demo" },
    };
    const before = process.env.VITEST_POOL_ID;
    try {
      remoteCalls.length = 0;
      process.env.VITEST_POOL_ID = "2";
      await appium({ remote, devices }).open();
      expect(remoteCalls[0]).toEqual({
        port: 4723,
        capabilities: {
          platformName: "Android",
          "appium:appPackage": "com.demo",
          "appium:udid": "emulator-5556",
          "appium:systemPort": 8201,
        },
      });
      // W3C capabilities: the device goes into alwaysMatch; a port of its own is kept; iOS
      // gets WebDriverAgent's port.
      remoteCalls.length = 0;
      process.env.VITEST_POOL_ID = "1";
      const w3c = {
        capabilities: { alwaysMatch: { platformName: "iOS" }, firstMatch: [{}] },
      };
      await appium({ remote: w3c, devices: [{ "appium:udid": "A1" }] }).open();
      await appium({
        remote,
        devices: [{ "appium:udid": "B", "appium:systemPort": 8300 }],
      }).open();
      expect(remoteCalls.map((call) => (call as typeof w3c).capabilities)).toEqual([
        {
          alwaysMatch: { platformName: "iOS", "appium:udid": "A1", "appium:wdaLocalPort": 8100 },
          firstMatch: [{}],
        },
        expect.objectContaining({ "appium:udid": "B", "appium:systemPort": 8300 }),
      ]);
      process.env.VITEST_POOL_ID = "3";
      expect(() => appium({ remote, devices })).toThrow(
        /worker 3 has no device: devices lists 2. Set Vitest's maxWorkers to 2 or fewer/,
      );
      expect(() => appium({ remote, devices: [] })).toThrow(/devices is empty/);
      expect(() => appium({ connect: async () => driver, devices })).toThrow(
        /devices goes with apk or remote/,
      );
    } finally {
      if (before === undefined) delete process.env.VITEST_POOL_ID;
      else process.env.VITEST_POOL_ID = before;
    }
  });

  it.each([
    ["restart", "invalid session id"],
    ["none", "A session is either terminated or not started"],
    ["function", "the instrumentation process is not running (probably crashed)"],
  ] as const)("starts another session when the last is gone (reset: %s)", async (how, gone) => {
    const old = fakeApp(() => []);
    const next = fakeApp(() => []);
    const drivers = [old.driver, next.driver];
    const resets: unknown[] = [];
    const app = appium({
      connect: async () => drivers.shift() as WebdriverIO.Browser,
      appId: "dev.spectarum.demo",
      reset: how === "function" ? (driver) => resets.push(driver) : how,
    });
    await app.open();
    old.driver.getOrientation = async () => {
      throw new Error(gone);
    };
    await expect(app.open()).resolves.toBe(next.driver);
    // The old one is ended; the new one starts the app itself, and is kept for the next case.
    expect(old.calls.restarts).toEqual(["delete"]);
    expect(next.calls.restarts).toEqual([]);
    expect(resets).toEqual([]);
    await expect(app.open()).resolves.toBe(next.driver);
  });

  it("starts another session when the last goes during the restart", async () => {
    const old = fakeApp(() => []);
    const next = fakeApp(() => []);
    const drivers = [old.driver, next.driver];
    const app = appium({
      connect: async () => drivers.shift() as WebdriverIO.Browser,
      appId: "dev.spectarum.demo",
    });
    await app.open();
    old.driver.terminateApp = async () => {
      throw new Error("socket hang up");
    };
    await expect(app.open()).resolves.toBe(next.driver);
  });

  it("keeps the session when a reset fails for another reason", async () => {
    const { driver } = fakeApp(() => []);
    let connects = 0;
    const app = appium({
      connect: async () => {
        connects++;
        return driver;
      },
      reset: () => {
        throw new Error("no such screen");
      },
    });
    await app.open();
    await expect(app.open()).rejects.toThrow(/no such screen/);
    await expect(app.open()).rejects.toThrow(/no such screen/);
    expect(connects).toBe(1);
  });

  it("says what is missing to restart the app", async () => {
    const { driver } = fakeApp(() => []);
    Object.assign(driver, { capabilities: {} });
    const app = appium({ connect: async () => driver });
    await app.open();
    await expect(app.open()).rejects.toThrow(/needs its id: give appId, or "appium:appPackage"/);
  });

  it("connects again after a failed connect, and closes without one", async () => {
    const { driver, calls } = fakeApp(() => []);
    let tries = 0;
    const app = appium({
      connect: async () => {
        if (++tries === 1) throw new Error("Appium is not up yet");
        return driver;
      },
      appId: "dev.spectarum.demo",
    });
    await expect(app.open()).rejects.toThrow(/not up yet/);
    // The case after the failed one starts the session, on a fresh app: no restart.
    await expect(app.open()).resolves.toBe(driver);
    expect(calls.restarts).toEqual([]);
    await app.close();
    const never = appium({
      connect: async () => {
        throw new Error("no server");
      },
    });
    await expect(never.open()).rejects.toThrow(/no server/);
    await expect(never.close()).resolves.toBeUndefined();
  });

  it("takes the app or a session of your own, not both", () => {
    expect(() => appium({})).toThrow(/give the app to test, such as \{ apk: /);
    expect(() => appium({ apk: "a.apk", connect: async () => ({}) as never })).toThrow(
      /or connect on its own/,
    );
  });

  describe("with apk", () => {
    // Any file that exists stands for the app.
    const apk = "package.json";

    it("needs nothing else: the server, the driver, and the app's id as Appium reads it", async () => {
      const { driver, calls } = fakeApp(() => []);
      Object.assign(driver, { capabilities: { appPackage: "com.read.from.apk" } });
      remoteCalls.length = 0;
      nextDriver = driver;
      const app = appium({ apk });
      await app.open();
      await app.open();
      expect(remoteCalls).toEqual([
        {
          hostname: "127.0.0.1",
          port: 4723,
          logLevel: "silent",
          connectionRetryCount: 1,
          capabilities: {
            platformName: "Android",
            "appium:automationName": "UiAutomator2",
            "appium:app": resolve(apk),
            "appium:autoGrantPermissions": true,
            "appium:newCommandTimeout": 300,
          },
        },
      ]);
      expect(calls.restarts).toEqual(["terminate com.read.from.apk", "activate com.read.from.apk"]);
    });

    it("lets remote change any of it, and leaves a farm's app id alone", async () => {
      nextDriver = fakeApp(() => []).driver;
      remoteCalls.length = 0;
      await appium({
        apk: "bs://abc123",
        remote: {
          hostname: "farm.example",
          capabilities: { "appium:autoGrantPermissions": false, "appium:deviceName": "Pixel 8" },
        },
      }).open();
      await appium({ apk, remote: { capabilities: { alwaysMatch: {}, firstMatch: [{}] } } }).open();
      expect(remoteCalls[0]).toMatchObject({
        hostname: "farm.example",
        capabilities: {
          "appium:app": "bs://abc123",
          "appium:autoGrantPermissions": false,
          "appium:deviceName": "Pixel 8",
        },
      });
      // A farm is over a network that may drop a request: WebdriverIO's own retries stay.
      expect(remoteCalls[0]).not.toHaveProperty("connectionRetryCount");
      expect(remoteCalls[1]).toMatchObject({
        connectionRetryCount: 1,
        capabilities: { alwaysMatch: { "appium:app": resolve(apk) }, firstMatch: [{}] },
      });
    });

    it("says where it looked for an app that is not built", async () => {
      await expect(appium({ apk: "app/missing.apk" }).open()).rejects.toThrow(
        `there is no app at ${resolve("app/missing.apk")}. Build the app first`,
      );
    });

    it.each([
      [
        'Unable to connect to "http://127.0.0.1:4723/", make sure browser driver is running',
        /No Appium server answers.*: appium$/m,
      ],
      [
        "Could not find a driver for automationName 'UiAutomator2' and platformName 'Android'",
        /appium driver install uiautomator2/,
      ],
      [
        "Could not find a connected Android device in 20000ms",
        /No Android device is connected.*adb devices/,
      ],
      [
        "Neither ANDROID_HOME nor ANDROID_SDK_ROOT environment variable was exported.",
        /Set ANDROID_HOME/,
      ],
    ])("says what to do about: %s", async (said, todo) => {
      failWith = new Error(said);
      const error = await appium({ apk })
        .open()
        .then(
          () => undefined,
          (e: Error) => e,
        );
      expect(error?.message).toMatch(todo);
      expect(error?.message).toContain(said);
    });

    it("does not wait again for what the machine lacks", async () => {
      failWith = new Error("Could not find a connected Android device in 20000ms");
      remoteCalls.length = 0;
      const app = appium({ apk });
      await expect(app.open()).rejects.toThrow(/No Android device/);
      await expect(app.open()).rejects.toThrow(/No Android device/);
      expect(remoteCalls).toHaveLength(1);
    });

    it("tries again when Appium drops out after a session has opened", async () => {
      const old = fakeApp(() => []);
      nextDriver = old.driver;
      const app = appium({ apk });
      await app.open();
      old.driver.getOrientation = async () => {
        throw new Error("ECONNREFUSED");
      };
      failWith = new Error('Unable to connect to "http://127.0.0.1:4723/"');
      await expect(app.open()).rejects.toThrow(/No Appium server answers/);
      failWith = undefined;
      const back = fakeApp(() => []);
      nextDriver = back.driver;
      await expect(app.open()).resolves.toBe(back.driver);
    });

    it("leaves any other error as it is", async () => {
      const own = new Error("The device is on fire");
      failWith = own;
      await expect(appium({ apk }).open()).rejects.toBe(own);
    });

    it("is closed when the test file ends, unless it was closed before", async () => {
      const first = fakeApp(() => []);
      nextDriver = first.driver;
      await appium({ apk }).open();
      const second = fakeApp(() => []);
      nextDriver = second.driver;
      const closed = appium({ apk });
      await closed.open();
      await closed.close();
      await closeOpened();
      expect(first.calls.restarts).toEqual(["delete"]);
      expect(second.calls.restarts).toEqual(["delete"]);
      // A session of your own is yours to end.
      const own = fakeApp(() => []);
      await appium({ connect: async () => own.driver }).open();
      await closeOpened();
      expect(own.calls.restarts).toEqual([]);
    });
  });

  it("runs a reset of your own", async () => {
    const { driver } = fakeApp(() => []);
    const resets: string[] = [];
    const app = appium({ connect: async () => driver, reset: () => resets.push("link") });
    await app.open();
    await app.open();
    expect(resets).toEqual(["link"]);
  });
});
