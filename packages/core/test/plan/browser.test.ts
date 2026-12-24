import { describe, expect, it } from "vitest";
import {
  BROWSER_PRESETS,
  browserMatrix,
  crudSuite,
  defineResource,
  suite,
  testCase,
} from "../../src/index.js";
import { browserProblems } from "../../src/internal.js";

const noop = testCase("does nothing", () => {});

describe("browser options", () => {
  it("accepts a window size, language, time zone, colour scheme and phone", () => {
    expect(
      browserProblems({
        viewport: { width: 390, height: 844 },
        locale: "ar-IQ",
        timezone: "Asia/Baghdad",
        colorScheme: "dark",
        mobile: true,
        userAgent: "StoreApp/2.1 (Android 14)",
      }),
    ).toEqual([]);
    const built = suite("forms", [noop], { browser: { locale: "ar" } });
    expect(built.browser).toEqual({ locale: "ar" });
  });

  it("names each bad value by its path", () => {
    expect(
      browserProblems({
        viewport: { width: 0, height: 800 },
        locale: "not a tag!",
        timezone: "Mars/Olympus",
        colorScheme: "blue",
        mobile: "yes",
        userAgent: "two\nlines",
        zoom: 2,
      }),
    ).toEqual([
      "browser.zoom: unknown option (expected viewport, locale, timezone, colorScheme, mobile, userAgent)",
      "browser.viewport: must be { width, height } in whole pixels above 0",
      'browser.locale: must be a language tag such as "ar" or "en-GB"',
      'browser.timezone: must be an IANA time zone such as "Asia/Baghdad" or "UTC"',
      'browser.colorScheme: must be "light" or "dark"',
      "browser.mobile: must be true or false",
      'browser.userAgent: must be a line of plain text such as "StoreApp/2.1 (Android 14)"',
    ]);
    expect(() => suite("forms", [noop], { browser: { timezone: "Nowhere" } as never })).toThrow(
      /Suite "forms": browser.timezone: must be an IANA time zone/,
    );
  });

  it("reads a matrix of presets and named browsers", () => {
    expect(browserMatrix(["mobile", "rtl"], "formSuite(x)")).toEqual([
      ["mobile", BROWSER_PRESETS.mobile],
      ["rtl", { locale: "ar" }],
    ]);
    expect(
      browserMatrix(
        { "small phone": { viewport: { width: 320, height: 568 } }, dark: "dark" },
        "x",
      ),
    ).toEqual([
      ["small phone", { viewport: { width: 320, height: 568 } }],
      ["dark", { colorScheme: "dark" }],
    ]);
    expect(() => browserMatrix(["watch" as never], "formSuite(x)")).toThrow(
      'formSuite(x): matrix.watch: no preset "watch" (presets: mobile, tablet, desktop, rtl, dark).',
    );
    expect(() => browserMatrix({ odd: { locale: 3 } as never }, "x")).toThrow(
      /matrix.odd.locale: must be a language tag/,
    );
    expect(() => browserMatrix([], "x")).toThrow(/matrix: name at least one browser/);
  });

  it("is a node option crudSuite passes on", () => {
    const things = defineResource({ platform: "admin", path: "/things", retrieve: true });
    expect(crudSuite(things, { browser: { locale: "en-GB" } }).browser).toEqual({
      locale: "en-GB",
    });
  });
});
