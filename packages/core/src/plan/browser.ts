/**
 * The browser a suite's cases run in, for runners that give a page: its window size, language,
 * time zone and colour scheme. Playwright applies it with `test.use`, so each case gets a fresh
 * context with these settings. Inherited by child suites, which can override any of it.
 */
export interface BrowserOptions {
  /** The window size, in CSS pixels: `{ width: 390, height: 844 }`. */
  readonly viewport?: { readonly width: number; readonly height: number };
  /** The browser's language (`navigator.language`, `Accept-Language`): `"ar"`, `"en-GB"`. */
  readonly locale?: string;
  /** The time zone dates are shown in: `"Asia/Baghdad"`, `"UTC"`. */
  readonly timezone?: string;
  /** The colour scheme the page sees (`prefers-color-scheme`): `"light"` or `"dark"`. */
  readonly colorScheme?: "light" | "dark";
  /** A phone: a mobile user agent's meta viewport and touch events. Chromium and WebKit only. */
  readonly mobile?: boolean;
  /**
   * What the browser says it is, in `User-Agent` and `navigator.userAgent`: an app's own webview,
   * say, or a browser the site treats differently. Defaults to the browser's.
   */
  readonly userAgent?: string;
}

/** Ready-made browsers for a suite's `matrix`. */
export const BROWSER_PRESETS = Object.freeze({
  mobile: Object.freeze({ viewport: Object.freeze({ width: 390, height: 844 }), mobile: true }),
  tablet: Object.freeze({ viewport: Object.freeze({ width: 820, height: 1180 }), mobile: true }),
  desktop: Object.freeze({ viewport: Object.freeze({ width: 1440, height: 900 }) }),
  rtl: Object.freeze({ locale: "ar" }),
  dark: Object.freeze({ colorScheme: "dark" as const }),
}) satisfies Readonly<Record<string, BrowserOptions>>;

/** A ready-made browser's name: `mobile`, `tablet`, `desktop`, `rtl` or `dark`. */
export type BrowserPreset = keyof typeof BROWSER_PRESETS;

/**
 * Browsers to run every case in, each as a suite of its own named after it: preset names
 * (`["mobile", "rtl"]`), or browsers by name (`{ "small phone": { viewport: … } }`).
 */
export type BrowserMatrix =
  | readonly BrowserPreset[]
  | Readonly<Record<string, BrowserOptions | BrowserPreset>>;

const BROWSER_KEYS = new Set([
  "viewport",
  "locale",
  "timezone",
  "colorScheme",
  "mobile",
  "userAgent",
]);

/** What is wrong with a `browser` option, one line each; empty when nothing is. */
export function browserProblems(value: unknown, at = "browser"): string[] {
  if (value === undefined) return [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return [`${at}: must be an object such as { locale: "ar", timezone: "UTC" }`];
  }
  const problems: string[] = [];
  const browser = value as Record<string, unknown>;
  for (const key of Object.keys(browser)) {
    if (!BROWSER_KEYS.has(key)) {
      problems.push(`${at}.${key}: unknown option (expected ${[...BROWSER_KEYS].join(", ")})`);
    }
  }
  const { viewport, locale, timezone, colorScheme, mobile, userAgent } = browser;
  if (viewport !== undefined) {
    const size = viewport as { width?: unknown; height?: unknown } | null;
    const whole = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0;
    if (typeof size !== "object" || size === null || !whole(size.width) || !whole(size.height)) {
      problems.push(`${at}.viewport: must be { width, height } in whole pixels above 0`);
    }
  }
  if (locale !== undefined && !validLocale(locale)) {
    problems.push(`${at}.locale: must be a language tag such as "ar" or "en-GB"`);
  }
  if (timezone !== undefined && !validTimezone(timezone)) {
    problems.push(`${at}.timezone: must be an IANA time zone such as "Asia/Baghdad" or "UTC"`);
  }
  if (colorScheme !== undefined && colorScheme !== "light" && colorScheme !== "dark") {
    problems.push(`${at}.colorScheme: must be "light" or "dark"`);
  }
  if (mobile !== undefined && typeof mobile !== "boolean") {
    problems.push(`${at}.mobile: must be true or false`);
  }
  if (
    userAgent !== undefined &&
    (typeof userAgent !== "string" || !/^[\x20-\x7e]+$/.test(userAgent))
  ) {
    problems.push(
      `${at}.userAgent: must be a line of plain text such as "StoreApp/2.1 (Android 14)"`,
    );
  }
  return problems;
}

/** The matrix's browsers by name, presets read; throws a TypeError naming each problem. */
export function browserMatrix(
  matrix: BrowserMatrix,
  where: string,
): ReadonlyArray<readonly [string, BrowserOptions]> {
  const entries: [string, unknown][] = Array.isArray(matrix)
    ? matrix.map((name) => [String(name), name])
    : typeof matrix === "object" && matrix !== null
      ? Object.entries(matrix)
      : [];
  const problems: string[] = [];
  if (entries.length === 0) {
    problems.push(`matrix: name at least one browser, e.g. ["mobile", "rtl"]`);
  }
  const browsers = entries.map(([name, value]): [string, BrowserOptions] => {
    if (typeof value === "string") {
      const preset = (BROWSER_PRESETS as Record<string, BrowserOptions>)[value];
      if (!preset) {
        problems.push(
          `matrix.${name}: no preset "${value}" (presets: ${Object.keys(BROWSER_PRESETS).join(", ")})`,
        );
      }
      return [name, preset ?? {}];
    }
    problems.push(...browserProblems(value, `matrix.${name}`));
    return [name, value as BrowserOptions];
  });
  if (problems.length > 0) throw new TypeError(`${where}: ${problems.join("; ")}.`);
  return browsers;
}

function validLocale(value: unknown): boolean {
  if (typeof value !== "string" || value === "") return false;
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}

function validTimezone(value: unknown): boolean {
  if (typeof value !== "string" || value === "") return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
