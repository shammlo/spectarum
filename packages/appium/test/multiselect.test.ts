import { executeCase, planCases } from "@spectarum/core/internal";
import { formSpec, multiselect } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { appium, formSuite, openForm } from "../src/index.ts";
import { fakeApp, multiScreen } from "./fake-app.ts";

const alertsForm = formSpec({
  name: "alerts form",
  fields: { alerts: multiselect().required().options(["Email", "SMS", "Push"]) },
  submit: { name: "Save" },
  success: { text: "Saved" },
});

const fast = { timeout: 500 };

describe("a multiselect", () => {
  it("ticks the options it names and unticks the others", async () => {
    const screen = multiScreen();
    screen.state.chosen = ["Push"];
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, alertsForm, fast);
    await form.fill({ alerts: ["Email", "SMS"] });
    expect(screen.state.chosen.sort()).toEqual(["Email", "SMS"]);
    await form.submit();
    await form.expectAccepted();
  });

  it("finds an option by its <field>-<option> id first", async () => {
    const screen = multiScreen({ ids: true });
    const { driver, calls } = fakeApp(screen.render);
    const form = await openForm(driver, alertsForm, fast);
    await form.fill({ alerts: ["SMS"] });
    expect(screen.state.chosen).toEqual(["SMS"]);
    expect(calls.selectors.some((s) => s.includes("alerts-sms"))).toBe(true);
  });

  it("opens a list that the control shows, sets it, and taps OK", async () => {
    const screen = multiScreen({ dialog: true });
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, alertsForm, fast);
    await form.fill({ alerts: ["Email", "Push"] });
    expect(screen.state).toMatchObject({ open: false });
    expect(screen.state.chosen.sort()).toEqual(["Email", "Push"]);
  });

  it("runs the required case: nothing ticked shows the error", async () => {
    const screen = multiScreen();
    const { driver } = fakeApp(screen.render);
    const app = appium({
      connect: async () => driver,
      reset: () => Object.assign(screen.state, { chosen: [], error: "", done: false }),
    });
    const suite = formSuite(alertsForm, { app, timeout: 300, errorTimeout: 300 });
    const results = [];
    for (const planned of planCases(suite)) results.push(await executeCase(planned, undefined));
    expect(results.map((r) => [r.titlePath.at(-1), r.status])).toEqual([
      ["submits a valid form", "passed"],
      ["rejects missing alerts", "passed"],
    ]);
  });

  it("needs its options listed in the spec", async () => {
    const screen = multiScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(
      driver,
      formSpec({ ...alertsForm, fields: { alerts: multiselect().options(() => ["Email"]) } }),
      fast,
    );
    await expect(form.fill({ alerts: ["Email"] })).rejects.toThrow(/needs its options listed/);
  });
});
