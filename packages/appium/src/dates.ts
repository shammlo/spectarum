import type { FieldValue } from "@spectarum/ui";
import type { FillContext } from "./controls.js";
import { FormError, PickerRefusedError, show, sleep } from "./errors.js";
import { textOf } from "./field-errors.js";
import { focus, isShown, query } from "./find.js";
import { byDescription, byName, byText, editable, type Platform } from "./selectors.js";

/** A date, a time, or both, as numbers. */
export interface Moment {
  readonly year?: number;
  readonly month?: number;
  readonly day?: number;
  readonly hour?: number;
  readonly minute?: number;
}

const FORMATS = {
  date: /^(\d{4})-(\d{2})-(\d{2})$/,
  time: /^(\d{2}):(\d{2})$/,
  datetime: /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/,
} as const;

/** A spec's value (`2024-01-31`, `09:00`, `2024-01-31T09:00`) as numbers, or `undefined`. */
export function momentOf(kind: string, value: string): Moment | undefined {
  const parts = FORMATS[kind as keyof typeof FORMATS]?.exec(value);
  if (!parts) return undefined;
  const [a = 0, b = 0, c = 0, d = 0, e = 0] = parts.slice(1).map(Number);
  if (kind === "time") return { hour: a, minute: b };
  if (kind === "date") return { year: a, month: b, day: c };
  return { year: a, month: b, day: c, hour: d, minute: e };
}

/** A run of letters that spells a date or time: `dd/mm/yyyy`, `MM-DD-YYYY`, `HH:mm`. */
const PATTERN =
  /[dmyh]{1,4}(?:[^\sa-z0-9]{1,2}[dmyh]{1,4})+(?:,?\s+[dmyh]{1,4}(?:[^\sa-z0-9]{1,2}[dmyh]{1,4})+)?/i;

/**
 * The value written the way a hint spells its pattern: `31/01/2024` for `dd/mm/yyyy`,
 * `01/31/2024` for Flutter's `mm/dd/yyyy`. `mm` after an hour is the minutes. Without such a hint,
 * or one that lacks a part the value has, the spec's own form.
 */
export function formatLike(hint: string | null | undefined, kind: string, value: string): string {
  const moment = momentOf(kind, value);
  const found = hint ? PATTERN.exec(hint) : null;
  if (!moment || !found) return value;
  const pattern = found[0];
  const parts: Record<string, number | undefined> = {};
  let afterHour = false;
  let missing = false;
  const text = pattern.replace(/[dmyh]+/gi, (token) => {
    const letter = token[0]?.toLowerCase();
    if (letter === "h") afterHour = true;
    const part =
      letter === "y"
        ? moment.year
        : letter === "d"
          ? moment.day
          : letter === "h"
            ? moment.hour
            : afterHour
              ? moment.minute
              : moment.month;
    parts[letter === "m" && afterHour ? "minute" : (letter as string)] = part;
    if (part === undefined) {
      missing = true;
      return token;
    }
    const digits = String(part);
    return letter === "y" && token.length === 2
      ? digits.slice(-2)
      : digits.padStart(Math.min(token.length, letter === "y" ? 4 : 2), "0");
  });
  // A time for a date-only pattern, or a date for a time-only one, cannot be written.
  const wants = Object.keys(moment).length;
  if (missing || Object.keys(parts).length < wants) return value;
  return text;
}

/** Android's own resource ids, exactly. */
function androidId(id: string): string {
  return `android=new UiSelector().resourceIdMatches("android:id/${id}")`;
}

/** The first element shown that a selector finds now, without waiting. */
async function shown(
  scope: WebdriverIO.Browser | WebdriverIO.Element,
  selector: string,
): Promise<WebdriverIO.Element | undefined> {
  for (const element of await query(scope, selector)) {
    if (await isShown(element)) return element;
  }
  return undefined;
}

/**
 * Flutter's button between a picker's calendar or dial and its text fields: "Switch to input"
 * and "Switch to calendar" on the date picker, "Switch to text input mode" and "Switch to dial
 * picker mode" on the time picker. Flutter gives Android its tooltip as the tooltip text (API 28
 * and up), else at the end of the content description.
 */
function flutterToggle(
  mode: "input" | "calendar" | "text input mode" | "dial picker mode",
): string[] {
  return [
    byDescription(new RegExp(`^Switch to ${mode}$`), "android"),
    `//*[@tooltip-text="Switch to ${mode}"]`,
  ];
}

/** The first element shown that any selector finds now. */
async function shownAny(
  driver: WebdriverIO.Browser,
  selectors: readonly string[],
): Promise<WebdriverIO.Element | undefined> {
  for (const selector of selectors) {
    const element = await shown(driver, selector);
    if (element) return element;
  }
  return undefined;
}

type Picker =
  | "android-date"
  | "android-time"
  | "spinner-date"
  | "spinner-time"
  | "flutter-date"
  | "flutter-time";

/** Which picker is open now, if one this package drives is. */
async function openPicker(
  driver: WebdriverIO.Browser,
  platform: Platform,
): Promise<Picker | undefined> {
  if (platform !== "android") return undefined;
  if (
    (await shown(driver, androidId("date_picker_header_year"))) ||
    (await shown(driver, androidId("month_view")))
  ) {
    return "android-date";
  }
  if (
    (await shown(driver, androidId("toggle_mode"))) ||
    (await shown(driver, androidId("input_hour")))
  ) {
    return "android-time";
  }
  // Spinners (datePickerMode="spinner", timePickerMode="spinner"): a NumberPicker per part.
  if ((await shown(driver, androidId("year"))) && (await shown(driver, androidId("day")))) {
    return "spinner-date";
  }
  if ((await shown(driver, androidId("hour"))) && (await shown(driver, androidId("minute")))) {
    return "spinner-time";
  }
  // Flutter's toggle between its calendar and its text field, whichever it shows.
  if (
    (await shownAny(driver, flutterToggle("input"))) ||
    (await shownAny(driver, flutterToggle("calendar")))
  ) {
    return "flutter-date";
  }
  if (
    (await shownAny(driver, flutterToggle("text input mode"))) ||
    (await shownAny(driver, flutterToggle("dial picker mode")))
  ) {
    return "flutter-time";
  }
  return undefined;
}

async function waitForPicker(
  driver: WebdriverIO.Browser,
  platform: Platform,
  timeout: number,
): Promise<Picker | undefined> {
  const deadline = Date.now() + timeout;
  for (;;) {
    const picker = await openPicker(driver, platform);
    if (picker || Date.now() >= deadline) return picker;
    await sleep(100);
  }
}

/** What a date picker's calendar calls each month, in English and the device's language. */
async function monthNames(driver: WebdriverIO.Browser): Promise<string[][]> {
  const locales = ["en"];
  try {
    const info = (await driver.execute("mobile: deviceInfo")) as { locale?: string } | undefined;
    if (info?.locale) locales.unshift(info.locale.replace("_", "-"));
  } catch {
    // Not every server reports the locale; English is Android's own default.
  }
  const names: string[][] = Array.from({ length: 12 }, () => []);
  for (const locale of locales) {
    for (const style of ["long", "short"] as const) {
      for (let month = 0; month < 12; month++) {
        const at = new Date(Date.UTC(2000, month, 15));
        try {
          for (const options of [{ month: style }, { day: "numeric", month: style }] as const) {
            const parts = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" })
              .formatToParts(at)
              .filter((p) => p.type === "month")
              .map((p) => p.value.replace(/\.$/, ""));
            for (const name of parts) {
              if (!names[month]?.includes(name)) names[month]?.push(name);
            }
          }
        } catch {
          // An unknown locale: English still reads.
        }
      }
    }
  }
  return names;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A day of Android's calendar: each is described `dd MMMM yyyy` (`05 March 2024`, then
 * ` selected` on the chosen one), in the device's language.
 */
function dayPattern(names: string[][], moment: Moment): RegExp {
  const month = (names[(moment.month as number) - 1] ?? []).map(escapeRegex).join("|");
  return new RegExp(`^0?${moment.day}\\s+(?:${month})\\.?\\s+${moment.year}\\b`, "i");
}

/** The month and year a description of a day names, as a number to compare: `year * 12 + month`. */
function monthOf(names: string[][], description: string): number | undefined {
  const parts = /^\d{1,2}\s+(.+?)\.?\s+(\d{4})\b/.exec(description);
  if (!parts) return undefined;
  const name = (parts[1] as string).toLowerCase();
  const month = names.findIndex((list) => list.some((n) => n.toLowerCase() === name));
  return month < 0 ? undefined : Number(parts[2]) * 12 + month;
}

/** Taps Android's year list until it shows the year, scrolling it towards the year. */
async function chooseYear(driver: WebdriverIO.Browser, year: number, key: string): Promise<void> {
  const header = await shown(driver, androidId("date_picker_header_year"));
  if (!header || (await header.getText()).trim() === String(year)) return;
  await header.click();
  let before = "";
  for (let step = 0; step < 40; step++) {
    const list = await shown(driver, androidId("date_picker_year_picker"));
    if (!list) {
      await sleep(100);
      continue;
    }
    const years: { element: WebdriverIO.Element; year: number }[] = [];
    for (const element of await query(list, byText(/^\d{4}$/, "android"))) {
      years.push({ element, year: Number((await element.getText()).trim()) });
    }
    const hit = years.find((y) => y.year === year);
    if (hit) {
      await hit.element.click();
      return;
    }
    // The list is at its end once a scroll changes nothing. What the gesture itself answers says
    // "no further" for this list after every scroll.
    const now = years.map((y) => y.year).join();
    if (now === before) break;
    before = now;
    await driver.execute("mobile: scrollGesture", {
      elementId: list.elementId,
      direction: year < Math.min(...years.map((y) => y.year)) ? "up" : "down",
      percent: 0.75,
    });
  }
  throw new PickerRefusedError(key, `the date picker's year list has no ${year}.`);
}

function yearMonth(month: number): string {
  return `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`;
}

/** Drives Android's date dialog: the year from its list, the month by its arrows, then the day. */
async function androidDate(
  driver: WebdriverIO.Browser,
  moment: Moment,
  key: string,
): Promise<void> {
  await chooseYear(driver, moment.year as number, key);
  const names = await monthNames(driver);
  const target = dayPattern(names, moment);
  const wanted = (moment.year as number) * 12 + (moment.month as number) - 1;
  for (let step = 0; step < 30; step++) {
    let shownMonth: number | undefined;
    for (const day of await query(driver, byDescription(/^\d{1,2}\s+\S.*\d{4}/, "android"))) {
      const description = (await day.getAttribute("content-desc")) ?? "";
      if (target.test(description)) {
        if ((await day.getAttribute("enabled")) === "false") {
          throw new PickerRefusedError(key, `the date picker shows ${description} disabled.`);
        }
        await day.click();
        await confirm(driver, key);
        return;
      }
      shownMonth ??= monthOf(names, description);
    }
    // Unread months (a language Intl does not know): step forward a year's worth, then back.
    const forward = shownMonth === undefined ? step < 12 : shownMonth < wanted;
    const arrow = await shown(driver, androidId(forward ? "next" : "prev"));
    // Android hides the arrow at the picker's first or last month.
    if (!arrow) {
      if (shownMonth === undefined) break;
      throw new PickerRefusedError(
        key,
        `the date picker goes no ${forward ? "later" : "earlier"} than ${yearMonth(shownMonth)}.`,
      );
    }
    await arrow.click();
    // As many taps as there are months to go, then one look: a look reads every day shown.
    for (let left = Math.abs(wanted - (shownMonth ?? wanted)) - 1; left > 0; left--) {
      const next = await shown(driver, androidId(forward ? "next" : "prev"));
      if (!next) break;
      await next.click();
    }
    await sleep(150);
  }
  throw new FormError(
    `${key}: the date picker shows no day ${target}. Its days are read in English or the device's language; give the field a fill() for another calendar.`,
  );
}

/** Drives Android's time dialog in its keyboard mode: hour, minute, then AM or PM on a 12-hour clock. */
async function androidTime(
  driver: WebdriverIO.Browser,
  moment: Moment,
  key: string,
): Promise<void> {
  if (!(await shown(driver, androidId("input_hour")))) {
    const toggle = await shown(driver, androidId("toggle_mode"));
    await toggle?.click();
  }
  const hourField = await waitFor(driver, androidId("input_hour"), key, "hour field");
  const minuteField = await waitFor(driver, androidId("input_minute"), key, "minute field");
  const hour = moment.hour as number;
  const amPm = await shown(driver, androidId("am_pm_spinner"));
  await hourField.setValue(String(amPm ? hour % 12 || 12 : hour).padStart(2, "0"));
  await minuteField.setValue(String(moment.minute).padStart(2, "0"));
  if (amPm) {
    const pm = hour >= 12;
    const showing = (await query(amPm, byText(/\S/, "android")))[0];
    const now = showing ? await showing.getText() : "";
    if (/p/i.test(now) !== pm) {
      await amPm.click();
      const choice = await waitFor(
        driver,
        byText(pm ? /^\s*p\.?\s?m\.?\s*$/i : /^\s*a\.?\s?m\.?\s*$/i, "android"),
        key,
        pm ? "PM" : "AM",
      );
      await choice.click();
    }
  }
  await confirm(driver, key);
}

/** Drives Flutter's date dialog in its keyboard mode, typing the date as its hint spells it. */
/** The text field of one of Android's NumberPickers, found by the picker's own id. */
async function spinnerInput(
  driver: WebdriverIO.Browser,
  id: string,
  key: string,
): Promise<WebdriverIO.Element> {
  const spinner = await waitFor(driver, androidId(id), key, `${id} spinner`);
  const [input] = await query(spinner, androidId("numberpicker_input"));
  if (!input) throw new FormError(`${key}: the ${id} spinner has no text field to type in.`);
  return input;
}

/**
 * Types each candidate into a spinner until it holds one that `holds` accepts. A NumberPicker
 * takes typed text only once its field loses focus, so the field `next` is tapped after each
 * try; a value it does not offer leaves the old one. Returns what it holds in the end.
 */
async function spin(
  driver: WebdriverIO.Browser,
  id: string,
  next: string,
  candidates: readonly string[],
  holds: (text: string) => boolean,
  key: string,
): Promise<string> {
  let text = "";
  for (const candidate of candidates) {
    const input = await spinnerInput(driver, id, key);
    await input.setValue(candidate);
    await (await spinnerInput(driver, next, key)).click();
    text = (await textOf(await spinnerInput(driver, id, key))).trim();
    if (holds(text)) return text;
  }
  return text;
}

/**
 * Sets Android's spinner date picker: the year, then the month (by number or by name, as it
 * shows them), then the day, each typed into its NumberPicker. A part it will not take, out of
 * its range, is a picker that refuses the date.
 */
async function spinnerDate(
  driver: WebdriverIO.Browser,
  moment: Moment,
  key: string,
): Promise<void> {
  const { year, month, day } = moment as Required<Moment>;
  const shownYear = await spin(
    driver,
    "year",
    "day",
    [String(year)],
    (t) => Number(t) === year,
    key,
  );
  if (Number(shownYear) !== year) {
    throw new PickerRefusedError(key, `the year spinner did not take ${year}.`);
  }
  const names = await monthNames(driver);
  const current = (await textOf(await spinnerInput(driver, "month", key))).trim();
  const byName = [...(names[month - 1] ?? [])].sort((a, b) => a.length - b.length);
  const candidates = /^\d+$/.test(current) ? [String(month), pad(month)] : byName;
  const isMonth = (text: string) =>
    Number(text) === month || byName.some((n) => n.toLowerCase() === text.toLowerCase());
  const shownMonth = await spin(driver, "month", "year", candidates, (t) => isMonth(t), key);
  if (!isMonth(shownMonth)) {
    throw new PickerRefusedError(key, `the month spinner did not take month ${month} of ${year}.`);
  }
  const shownDay = await spin(driver, "day", "year", [String(day)], (t) => Number(t) === day, key);
  if (Number(shownDay) !== day) {
    throw new PickerRefusedError(key, `the day spinner did not take day ${day}.`);
  }
  await confirm(driver, key);
}

/**
 * Sets Android's spinner time picker: the hour (1 to 12 beside an AM/PM spinner, else 0 to 23),
 * the minute, then AM or PM, typed as the device's locale or English names them.
 */
async function spinnerTime(
  driver: WebdriverIO.Browser,
  moment: Moment,
  key: string,
): Promise<void> {
  const hour = moment.hour as number;
  const minute = moment.minute as number;
  const twelve = (await shown(driver, androidId("amPm"))) !== undefined;
  const wanted = twelve ? hour % 12 || 12 : hour;
  const shownHour = await spin(
    driver,
    "hour",
    "minute",
    [String(wanted)],
    (t) => Number(t) === wanted,
    key,
  );
  const shownMinute = await spin(
    driver,
    "minute",
    "hour",
    [pad(minute)],
    (t) => Number(t) === minute,
    key,
  );
  if (Number(shownHour) !== wanted || Number(shownMinute) !== minute) {
    throw new FormError(
      `${key}: the time spinners show ${shownHour}:${shownMinute}, not ${pad(hour)}:${pad(minute)}.`,
    );
  }
  if (twelve) {
    const pm = hour >= 12;
    const names = await dayPeriods(driver, pm);
    const half = await spin(driver, "amPm", "hour", names, (t) => names.includes(t), key);
    if (!names.includes(half)) {
      throw new FormError(
        `${key}: the AM/PM spinner shows ${show(half)}, not ${pm ? "PM" : "AM"}.`,
      );
    }
  }
  await confirm(driver, key);
}

/** How the device's locale, then English, writes AM or PM. */
async function dayPeriods(driver: WebdriverIO.Browser, pm: boolean): Promise<string[]> {
  const locales = ["en"];
  try {
    const info = (await driver.execute("mobile: deviceInfo")) as { locale?: string } | undefined;
    if (info?.locale) locales.unshift(info.locale.replace("_", "-"));
  } catch {
    // English is Android's own default.
  }
  const names: string[] = [];
  for (const locale of locales) {
    try {
      const at = new Date(Date.UTC(2000, 0, 1, pm ? 15 : 3));
      const part = new Intl.DateTimeFormat(locale, {
        hour: "numeric",
        hour12: true,
        timeZone: "UTC",
      })
        .formatToParts(at)
        .find((p) => p.type === "dayPeriod")?.value;
      if (part && !names.includes(part)) names.push(part);
    } catch {
      // An unknown locale.
    }
  }
  return names;
}

async function flutterDate(
  driver: WebdriverIO.Browser,
  moment: Moment,
  key: string,
): Promise<void> {
  const before = new Set(
    (await query(driver, editable("android"))).map((element) => element.elementId),
  );
  const toggle = await shownAny(driver, flutterToggle("input"));
  await toggle?.click();
  const deadline = Date.now() + 2000;
  let input: WebdriverIO.Element | undefined;
  while (!input && Date.now() < deadline) {
    const fields = await query(driver, editable("android"));
    input = fields.find((f) => !before.has(f.elementId)) ?? fields.at(-1);
    if (!input) await sleep(100);
  }
  if (!input) throw new FormError(`${key}: Flutter's date dialog showed no field to type in.`);
  const date = `${moment.year}-${pad(moment.month)}-${pad(moment.day)}`;
  // Flutter shows the format as the field's hint (`Enter Date, mm/dd/yyyy`); an app with no
  // localizations of its own is en_US, which is mm/dd/yyyy.
  const hint = await hintOf(input);
  const typed = formatLike(PATTERN.test(hint) ? hint : "mm/dd/yyyy", "date", date);
  await focus(driver, input);
  await input.setValue(typed);
  await confirm(driver, key);
  if (await closes(driver, "flutter-date")) return;
  // Flutter keeps the dialog open under a message: "Out of range." or "Invalid format."
  let message = "";
  for (const selector of byName(/out of range|invalid/i, "android")) {
    const [said] = await query(driver, selector);
    if (said) message = (await textOf(said)).trim().replace(/\.$/, "");
    if (message) break;
  }
  const reason = `Flutter's date dialog stayed open after ${show(typed)}${message ? `: ${message}` : ""}`;
  if (/range/i.test(message)) throw new PickerRefusedError(key, `${reason}.`);
  throw new FormError(`${key}: ${reason}. Give the field a fill() if it takes another format.`);
}

/**
 * Drives Flutter's time dialog in its keyboard mode: the "Hour" and "Minute" fields, then AM or PM
 * on a 12-hour clock, then OK.
 */
async function flutterTime(
  driver: WebdriverIO.Browser,
  moment: Moment,
  key: string,
): Promise<void> {
  const toggle = await shownAny(driver, flutterToggle("text input mode"));
  await toggle?.click();
  const deadline = Date.now() + 2000;
  let hourField: WebdriverIO.Element | undefined;
  let minuteField: WebdriverIO.Element | undefined;
  while ((!hourField || !minuteField) && Date.now() < deadline) {
    const fields: { element: WebdriverIO.Element; name: string }[] = [];
    for (const element of await query(driver, editable("android"))) {
      if (await isShown(element)) fields.push({ element, name: await hintOf(element) });
    }
    // Flutter names them "Hour" and "Minute"; else the dialog's two fields, in that order.
    hourField = fields.find((f) => /hour/i.test(f.name))?.element ?? fields.at(-2)?.element;
    minuteField = fields.find((f) => /minute/i.test(f.name))?.element ?? fields.at(-1)?.element;
    if (!hourField || !minuteField || hourField.elementId === minuteField.elementId) {
      hourField = minuteField = undefined;
      await sleep(100);
    }
  }
  if (!hourField || !minuteField) {
    throw new FormError(`${key}: Flutter's time dialog showed no hour and minute fields.`);
  }
  const hour = moment.hour as number;
  const am = await shownAny(driver, byName(/^AM$/i, "android", false));
  const pm = await shownAny(driver, byName(/^PM$/i, "android", false));
  const twelve = am !== undefined && pm !== undefined;
  await focus(driver, hourField);
  await hourField.setValue(String(twelve ? hour % 12 || 12 : hour));
  await focus(driver, minuteField);
  await minuteField.setValue(pad(moment.minute));
  if (twelve) {
    const half = hour >= 12 ? pm : am;
    if ((await half.getAttribute("checked")) !== "true") await half.click();
  }
  await confirm(driver, key);
  if (await closes(driver, "flutter-time")) return;
  throw new FormError(
    `${key}: Flutter's time dialog stayed open after ${pad(hour)}:${pad(moment.minute)}; it may not take that time.`,
  );
}

/** Waits for a picker to close: false when it is still open after two seconds. */
async function closes(driver: WebdriverIO.Browser, picker: Picker): Promise<boolean> {
  for (let waited = 0; waited < 2000; waited += 100) {
    if ((await openPicker(driver, "android")) !== picker) return true;
    await sleep(100);
  }
  return false;
}

function pad(n: number | undefined): string {
  return String(n).padStart(2, "0");
}

async function waitFor(
  driver: WebdriverIO.Browser,
  selectors: string | readonly string[],
  key: string,
  what: string,
): Promise<WebdriverIO.Element> {
  for (let waited = 0; waited <= 2000; waited += 100) {
    for (const selector of typeof selectors === "string" ? [selectors] : selectors) {
      const element = await shown(driver, selector);
      if (element) return element;
    }
    await sleep(100);
  }
  throw new FormError(`${key}: the picker showed no ${what}.`);
}

/** Taps a dialog's OK: `android:id/button1`, else a button that reads OK (Flutter's). */
async function confirm(driver: WebdriverIO.Browser, key: string): Promise<void> {
  const ok = await waitFor(
    driver,
    [androidId("button1"), ...byName(/^OK$/i, "android", false)],
    key,
    "OK button",
  );
  await ok.click();
}

/** A text field's hint: Android's `hint`, else the text it shows while empty. */
export async function hintOf(control: WebdriverIO.Element): Promise<string> {
  const read = async (name: string) => {
    try {
      return await control.getAttribute(name);
    } catch {
      return null;
    }
  };
  const hint = await read("hint");
  if (hint) return hint;
  if ((await read("showing-hint")) === "true") {
    try {
      return await control.getText();
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Fills a date, time or datetime field. A text field is typed in, the value written as its hint
 * spells a date (`dd/mm/yyyy`), else as the spec gives it (`2024-01-31`). Any other control is
 * tapped, and the picker it opens is driven: Android's date and time dialogs, one after the other
 * for a datetime, and Flutter's date and time dialogs.
 */
function isTime(picker: Picker | undefined): picker is Picker {
  return picker === "android-time" || picker === "spinner-time" || picker === "flutter-time";
}

export async function fillDate(
  control: WebdriverIO.Element,
  value: FieldValue,
  context: FillContext,
  typeText: (control: WebdriverIO.Element, value: FieldValue) => Promise<void>,
  isText: (control: WebdriverIO.Element) => Promise<WebdriverIO.Element | undefined>,
): Promise<void> {
  const { key, def, driver, platform, timeout } = context;
  if (value !== null && typeof value !== "string") {
    throw new FormError(`${key}: a ${def.kind} field takes text, got ${show(value)}.`);
  }
  const field = await isText(control);
  if (field) {
    const written = value === null ? null : formatLike(await hintOf(field), def.kind, value);
    await typeText(field, written);
    // A text field that opens a picker when focused: the picker decides.
    const picker = value === null ? undefined : await openPicker(driver, platform);
    if (!picker) return;
  }
  if (value === null) return;
  const moment = momentOf(def.kind, value);
  // A value no picker can hold (a case's malformed date): only a text field could take it.
  if (!moment) {
    throw new FormError(
      `${key}: ${show(value)} is not a ${def.kind} a picker can show; it takes ${def.kind === "time" ? "HH:mm" : def.kind === "date" ? "YYYY-MM-DD" : "YYYY-MM-DDTHH:mm"}.`,
    );
  }
  if (!field) await control.click();
  let picker = await waitForPicker(driver, platform, Math.min(timeout, 5000));
  if (!picker) {
    throw new FormError(
      `${key}: tapped the ${def.kind} field, but no picker opened that this package drives (Android's or Flutter's date or time dialog, or Android's spinners). Give the field a fill().`,
    );
  }
  if (moment.year !== undefined) {
    if (picker === "flutter-date") {
      await flutterDate(driver, moment, key);
    } else if (picker === "android-date" || picker === "spinner-date") {
      await (picker === "android-date" ? androidDate : spinnerDate)(driver, moment, key);
      if (!(await closes(driver, picker))) {
        throw new FormError(`${key}: Android's date dialog stayed open after OK.`);
      }
    } else {
      throw new FormError(`${key}: a ${def.kind} field opened a time picker, not a date picker.`);
    }
    if (moment.hour === undefined) return;
    // A datetime: apps open the time picker once the date is picked.
    picker = await waitForPicker(driver, platform, 3000);
    if (!isTime(picker)) {
      throw new FormError(
        `${key}: picked the date, but no time picker followed it; give the datetime field a fill().`,
      );
    }
  } else if (!isTime(picker)) {
    throw new FormError(`${key}: a time field opened a date picker, not a time picker.`);
  }
  if (picker === "flutter-time") {
    await flutterTime(driver, moment, key);
    return;
  }
  await (picker === "spinner-time" ? spinnerTime : androidTime)(driver, moment, key);
  if (!(await closes(driver, picker))) {
    throw new FormError(
      `${key}: Android's time dialog stayed open after OK; it may not take ${show(value)}.`,
    );
  }
}
