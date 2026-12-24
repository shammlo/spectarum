import { executeCase, planCases } from "@spectarum/core/internal";
import { date, datetime, formSpec, time } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { formatLike } from "../src/dates.ts";
import { appium, formSuite, openForm } from "../src/index.ts";
import { type DateScreenOptions, dateScreen, fakeApp } from "./fake-app.ts";

const fast = { timeout: 500 };

function formFor(kind: DateScreenOptions["kind"], bounds: { min?: string; max?: string } = {}) {
  let field = (kind === "date" ? date() : kind === "time" ? time() : datetime()).required();
  if (bounds.min) field = field.min(bounds.min);
  if (bounds.max) field = field.max(bounds.max);
  return formSpec({
    name: "date form",
    fields: { when: field },
    submit: { name: "Save" },
    success: { text: "Saved" },
  });
}

async function filled(options: DateScreenOptions, value: string) {
  const screen = dateScreen(options);
  const { driver, calls } = fakeApp(screen.render);
  const form = await openForm(driver, formFor(options.kind), fast);
  await form.fill({ when: value });
  return { screen, calls, form };
}

describe("formatLike", () => {
  it("writes a value the way the hint spells a date or time", () => {
    expect(formatLike("dd/mm/yyyy", "date", "2024-03-05")).toBe("05/03/2024");
    expect(formatLike("Enter Date mm/dd/yyyy", "date", "2024-03-05")).toBe("03/05/2024");
    expect(formatLike("DD.MM.YY", "date", "2024-03-05")).toBe("05.03.24");
    expect(formatLike("HH:mm", "time", "21:07")).toBe("21:07");
    expect(formatLike("dd/mm/yyyy hh:mm", "datetime", "2024-03-05T21:07")).toBe("05/03/2024 21:07");
  });

  it("keeps the spec's form without a pattern, or with one that lacks a part", () => {
    expect(formatLike("Birthday", "date", "2024-03-05")).toBe("2024-03-05");
    expect(formatLike("", "date", "2024-03-05")).toBe("2024-03-05");
    expect(formatLike("dd/mm/yyyy", "datetime", "2024-03-05T21:07")).toBe("2024-03-05T21:07");
    expect(formatLike("dd/mm/yyyy", "date", "not a date")).toBe("not a date");
  });
});

describe("a date or time field", () => {
  it("types into a text field as its hint spells the date", async () => {
    const { screen, form } = await filled(
      { kind: "date", mode: "text", hint: "dd/mm/yyyy" },
      "2024-03-05",
    );
    expect(screen.state.text).toBe("05/03/2024");
    await form.submit();
    await form.expectAccepted();
  });

  it("picks a date in Android's dialog: the year from its list, the month by arrows, the day", async () => {
    const { screen, calls } = await filled({ kind: "date", mode: "android" }, "2024-03-05");
    expect(screen.state.value).toBe("2024-03-05");
    expect(screen.state.dialog).toBe("");
    expect(calls.clicks).toEqual(
      expect.arrayContaining(["when", "header-year", "year-2024", "day-2024-03-05", "ok"]),
    );
  });

  it("scrolls Android's year list to a year it does not show", async () => {
    const { screen, calls } = await filled({ kind: "date", mode: "android" }, "2009-11-30");
    expect(screen.state.value).toBe("2009-11-30");
    expect(calls.scrolls.length).toBeGreaterThan(0);
  });

  it("sets a time in Android's dialog, by keyboard, with AM or PM", async () => {
    const pm = await filled({ kind: "time", mode: "android" }, "21:07");
    expect(pm.screen.state).toMatchObject({ value: "21:07", hour: "09", minute: "07" });
    const am = await filled({ kind: "time", mode: "android" }, "00:30");
    expect(am.screen.state).toMatchObject({ value: "00:30", hour: "12", pm: false });
    const h24 = await filled({ kind: "time", mode: "android", h24: true }, "18:45");
    expect(h24.screen.state).toMatchObject({ value: "18:45", hour: "18" });
  });

  it("picks a datetime in Android's date dialog, then its time dialog", async () => {
    const { screen } = await filled({ kind: "datetime", mode: "android" }, "2027-01-15T08:05");
    expect(screen.state.value).toBe("2027-01-15T08:05");
  });

  it("types a date in Flutter's dialog as its hint spells it", async () => {
    const { screen, form } = await filled({ kind: "date", mode: "flutter" }, "2024-03-05");
    expect(screen.state.value).toBe("2024-03-05");
    await form.submit();
    await form.expectAccepted();
  });

  it("finds Flutter's toggle by its content description on Android before 9", async () => {
    const { screen } = await filled(
      { kind: "date", mode: "flutter", oldAndroid: true },
      "2024-03-05",
    );
    expect(screen.state.value).toBe("2024-03-05");
  });

  it("types Flutter's en_US mm/dd/yyyy when its field shows no format", async () => {
    const { screen } = await filled(
      { kind: "date", mode: "flutter", flutterHint: "" },
      "2024-03-05",
    );
    expect(screen.state.flutterText).toBe("03/05/2024");
    expect(screen.state.value).toBe("2024-03-05");
  });

  it("sets a time in Flutter's dialog by its text input, with AM or PM", async () => {
    const pm = await filled({ kind: "time", mode: "flutter" }, "19:05");
    expect(pm.screen.state).toMatchObject({ value: "19:05", hour: "7", minute: "05", dialog: "" });
    expect(pm.calls.clicks).toEqual(expect.arrayContaining(["time-switch", "flutter-PM"]));
    const am = await filled({ kind: "time", mode: "flutter" }, "00:30");
    expect(am.screen.state).toMatchObject({ value: "00:30", hour: "12", pm: false });
    const h24 = await filled({ kind: "time", mode: "flutter", h24: true }, "18:45");
    expect(h24.screen.state).toMatchObject({ value: "18:45", hour: "18" });
  });

  it("finds the toggle of Flutter's time dialog by its content description before Android 9", async () => {
    const { screen } = await filled({ kind: "time", mode: "flutter", oldAndroid: true }, "07:15");
    expect(screen.state.value).toBe("07:15");
  });

  it("picks a datetime in Flutter's date dialog, then its time dialog", async () => {
    const { screen } = await filled({ kind: "datetime", mode: "flutter" }, "2027-01-15T20:05");
    expect(screen.state.value).toBe("2027-01-15T20:05");
  });

  it("says so when Flutter's time dialog stays open", async () => {
    const screen = dateScreen({ kind: "time", mode: "flutter" });
    const { driver } = fakeApp(() =>
      screen
        .render()
        .map((view) => (view.key === "flutter-time-ok" ? { ...view, onClick: () => {} } : view)),
    );
    const form = await openForm(driver, formFor("time"), fast);
    await expect(form.fill({ when: "19:05" })).rejects.toThrow(/when: .*time dialog/);
  });

  it("types a date into Android's spinners: year, month by its name, day", async () => {
    const { screen, calls } = await filled({ kind: "date", mode: "spinner" }, "2027-03-05");
    expect(screen.state).toMatchObject({ value: "2027-03-05", dialog: "" });
    expect(calls.typed.map((t) => t.text)).toEqual(expect.arrayContaining(["2027", "Mar", "5"]));
  });

  it("types a time into Android's spinners, with AM or PM, or on a 24-hour clock", async () => {
    const pm = await filled({ kind: "time", mode: "spinner" }, "19:05");
    expect(pm.screen.state).toMatchObject({ value: "19:05", dialog: "" });
    const am = await filled({ kind: "time", mode: "spinner" }, "00:30");
    expect(am.screen.state.value).toBe("00:30");
    const h24 = await filled({ kind: "time", mode: "spinner", h24: true }, "18:45");
    expect(h24.screen.state.value).toBe("18:45");
  });

  it("picks a datetime in Android's spinners, the date then the time", async () => {
    const { screen } = await filled({ kind: "datetime", mode: "spinner" }, "2027-01-15T20:05");
    expect(screen.state.value).toBe("2027-01-15T20:05");
  });

  it("says so when the tap opens no picker it knows", async () => {
    const screen = dateScreen({ kind: "date", mode: "android" });
    const { driver } = fakeApp(() =>
      screen.render().map((view) => (view.key === "when" ? { ...view, onClick: () => {} } : view)),
    );
    const form = await openForm(driver, formFor("date"), fast);
    await expect(form.fill({ when: "2024-03-05" })).rejects.toThrow(
      /when: tapped the date field, but no picker opened/,
    );
  });
});

describe("a date picker with a range", () => {
  const bounds = { min: "2024-01-01", max: "2024-12-31" };

  it("refuses a disabled day, a year or a month beyond it", async () => {
    for (const value of ["2023-12-31", "2025-01-01", "2024-12-31"]) {
      const screen = dateScreen({ kind: "date", mode: "android", ...bounds, today: "2024-06-15" });
      const { driver } = fakeApp(screen.render);
      const form = await openForm(driver, formFor("date", bounds), fast);
      if (value === "2024-12-31") {
        await form.fill({ when: value });
        expect(screen.state.value).toBe(value);
      } else {
        await expect(form.fill({ when: value })).rejects.toMatchObject({
          name: "PickerRefusedError",
          field: "when",
        });
      }
    }
  });

  it("refuses a year or a date the spinners will not take", async () => {
    for (const [value, reason] of [
      ["2025-01-01", "the year spinner did not take 2025."],
      ["2024-02-30", "the day spinner did not take day 30."],
    ] as const) {
      const screen = dateScreen({ kind: "date", mode: "spinner", ...bounds, today: "2024-06-15" });
      const { driver } = fakeApp(screen.render);
      const form = await openForm(driver, formFor("date", bounds), fast);
      await expect(form.fill({ when: value })).rejects.toMatchObject({
        name: "PickerRefusedError",
        reason,
      });
    }
  });

  it("refuses a date Flutter's dialog says is out of range", async () => {
    const screen = dateScreen({ kind: "date", mode: "flutter", ...bounds });
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, formFor("date", bounds), fast);
    await expect(form.fill({ when: "2025-01-01" })).rejects.toMatchObject({
      name: "PickerRefusedError",
      reason: 'Flutter\'s date dialog stayed open after "01/01/2025": Out of range.',
    });
  });

  it("passes a min or max case that the picker will not take", async () => {
    const screen = dateScreen({ kind: "date", mode: "android", ...bounds, today: "2024-06-15" });
    const { driver } = fakeApp(screen.render);
    const app = appium({ connect: async () => driver, reset: () => screen.reset() });
    const suite = formSuite(formFor("date", bounds), { app, timeout: 300, errorTimeout: 300 });
    const results = [];
    for (const planned of planCases(suite)) results.push(await executeCase(planned, undefined));
    expect(
      results.map((r) => [r.titlePath.at(-1), r.status, (r.error as Error | undefined)?.message]),
    ).toEqual([
      ["submits a valid form", "passed", undefined],
      ["rejects missing when", "passed", undefined],
      ['rejects when of "2023-12-31"', "passed", undefined],
      ['rejects when of "2025-01-01"', "passed", undefined],
    ]);
    expect(results[2]?.steps.map((step) => step.title)).toContainEqual(
      expect.stringMatching(
        /^when refused "2023-12-31": the date picker's year list has no 2023\.$/,
      ),
    );
  });
});
