import { formSpec, select, text } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { openForm } from "../src/index.ts";
import { fakeApp, selectScreen } from "./fake-app.ts";

const countryForm = formSpec({
  name: "country form",
  fields: { country: select().required().options(["France", "Japan", "Brazil"]) },
  submit: { name: "Save" },
  success: { text: "Saved" },
});

const fast = { timeout: 500 };

describe("a select", () => {
  it("opens the list, taps the option, and sees the control show it", async () => {
    const screen = selectScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, countryForm, fast);
    await form.fill({ country: "Japan" });
    expect(screen.state).toMatchObject({ country: "Japan", open: false });
    expect(screen.state.taps).toEqual(["country", "Japan"]);
    await form.submit();
    await form.expectAccepted();
  });

  it("finds an option by its <field>-<option> id first", async () => {
    const screen = selectScreen({ ids: true });
    const { driver, calls } = fakeApp(screen.render);
    const form = await openForm(driver, countryForm, fast);
    await form.fill({ country: "Brazil" });
    expect(screen.state.country).toBe("Brazil");
    expect(calls.clicks).toContain("option-Brazil");
  });

  it("leaves a select alone when its option is already chosen", async () => {
    const screen = selectScreen();
    const { driver } = fakeApp(screen.render);
    screen.state.country = "France";
    const form = await openForm(driver, countryForm, fast);
    await form.fill({ country: "France" });
    expect(screen.state.taps).toEqual([]);
  });

  it("shows the error of a required select left empty", async () => {
    const screen = selectScreen();
    const { driver } = fakeApp(screen.render);
    const form = await openForm(driver, countryForm, fast);
    await form.fill({ country: null });
    await form.submit();
    const report = await form.expectRejected("country", undefined, 500);
    expect(report.text).toBe("Choose a country");
  });

  it("fills a field shown only for one choice", async () => {
    const screen = selectScreen();
    const { driver } = fakeApp(screen.render);
    const spec = formSpec({
      name: "country form",
      fields: {
        country: select().options(["France", "Japan", "Brazil"]),
        // Not on the fake screen: filling it would fail, so it must be left alone.
        region: text().when({ field: "country", is: "Brazil" }),
      },
    });
    const form = await openForm(driver, spec, fast);
    const filled = await form.fill({ country: "Japan" });
    expect(filled.find((f) => f.field === "region")).toMatchObject({ filled: false });
  });

  it("says which option it could not find in the open list", async () => {
    const screen = selectScreen();
    const { driver } = fakeApp(screen.render);
    const spec = formSpec({
      name: "country form",
      fields: { country: select().options(["France", "Peru"]) },
    });
    const form = await openForm(driver, spec, fast);
    await expect(form.fill({ country: "Peru" })).rejects.toThrow(
      /country › option "Peru": not found within 500 ms/,
    );
  });
});
