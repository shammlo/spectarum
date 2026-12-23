import { executeCase, planCases } from "@spectarum/core/internal";
import { color, file, formSpec } from "@spectarum/ui";
import { describe, expect, it } from "vitest";
import { appium, formSuite, openForm } from "../src/index.ts";
import { fakeApp, fileScreen, type View } from "./fake-app.ts";

const fast = { timeout: 500 };

const avatarForm = (field = file().required()) =>
  formSpec({
    name: "avatar form",
    fields: { avatar: field },
    submit: { name: "Save" },
    success: { text: "Saved" },
  });

describe("a file field", () => {
  it("puts the file in Download, opens the picker, and picks it there by its name", async () => {
    const screen = fileScreen();
    const { driver, calls } = fakeApp(screen.render, { onPush: screen.onPush });
    const form = await openForm(driver, avatarForm(), fast);
    await form.fill({ avatar: new File(["a picture"], "me.png", { type: "image/png" }) });
    expect(screen.state.device).toEqual({ "/sdcard/Download/me.png": 9 });
    expect(screen.state.picked).toEqual(["me.png"]);
    expect(calls.clicks).toEqual(expect.arrayContaining(["avatar", "roots", "root-downloads"]));
    await form.submit();
    await form.expectAccepted();
  });

  it("picks a picture out of a grid, which names it with its size and time", async () => {
    const screen = fileScreen({ grid: true });
    const { driver } = fakeApp(screen.render, { onPush: screen.onPush });
    const form = await openForm(driver, avatarForm(), fast);
    const png = (name: string) => new File(["x"], name, { type: "image/png" });
    screen.onPush("/sdcard/Download/me.png.png", "eA==");
    await form.fill({ avatar: png("me.png") });
    expect(screen.state.picked).toEqual(["me.png"]);
  });

  it("takes a path, and picks several files with a long press and Select", async () => {
    const screen = fileScreen({ multiple: true });
    const { driver, calls } = fakeApp(screen.render, { onPush: screen.onPush });
    const form = await openForm(driver, avatarForm(file().multiple()), fast);
    await form.fill({
      avatar: ["package.json", new File(["b"], "b.txt", { type: "text/plain" })],
    });
    expect(screen.state.picked).toEqual(["package.json", "b.txt"]);
    expect(calls.clicks).toContain("long file-package.json");
  });

  const notes = () => new File(["x"], "notes.txt", { type: "text/plain" });
  const pictures = () => avatarForm(file().accept(["image/png"]));

  it.each([
    [
      "leaves out while it lists one of an accepted type",
      {},
      /lists .+\.png, .+ but not notes\.txt/,
    ],
    ["shows disabled", { greys: true }, /shows notes\.txt disabled/],
  ])("refuses a file the picker %s", async (_, options, message) => {
    const screen = fileScreen({ accept: [".png"], ...options });
    const { driver } = fakeApp(screen.render, { onPush: screen.onPush });
    const form = await openForm(driver, pictures(), fast);
    await expect(form.fill({ avatar: notes() })).rejects.toMatchObject({
      name: "PickerRefusedError",
      field: "avatar",
      message: expect.stringMatching(message),
    });
  });

  it.each([
    ["lists no file just pushed", { unlisted: true }, /does not list .+, nor .+\.png/],
    ["does not open", { noPicker: true }, /file picker did not open/],
  ])("fails the accept case when the picker %s", async (_, options, message) => {
    const screen = fileScreen(options);
    const { driver } = fakeApp(screen.render, { onPush: screen.onPush });
    const app = appium({ connect: async () => driver });
    const suite = formSuite(pictures(), { app, valid: false, timeout: 300, artifacts: false });
    const results = [];
    for (const planned of planCases(suite)) results.push(await executeCase(planned, undefined));
    expect(results).toMatchObject([
      { status: "failed", error: { message: expect.stringMatching(message) } },
    ]);
  });

  describe("in Android's photo picker", () => {
    /** The picker shows what Android has indexed, newest first, and never says a name. */
    const photoApp = (options: { several?: boolean; empty?: boolean } = {}) => {
      const state = { open: false, scanned: [] as string[], chosen: [] as string[], picked: "" };
      const box = (y: number) => ({ x: 0, y, width: 300, height: 60 });
      const views = (): View[] =>
        state.open
          ? [
              {
                key: "tabs",
                className: "android.view.View",
                resourceId: "com.android.providers.media.module:id/tab_layout",
                rect: box(1000),
              },
              ...(options.empty ? [] : ["old", ...state.scanned]).reverse().map((name, i) => ({
                key: name,
                className: "android.view.View",
                desc: `Photo taken on Dec 21, 2026, 3:0${i}:00 PM`,
                rect: box(i * 70),
                onClick: () => {
                  state.chosen.push(name);
                  if (options.several) return;
                  state.picked = name;
                  state.open = false;
                },
              })),
              ...(options.several && state.chosen.length > 0
                ? [
                    {
                      key: "add",
                      className: "android.widget.Button",
                      text: `Add (${state.chosen.length})`,
                      rect: box(900),
                      onClick: () => {
                        state.picked = state.chosen.join(", ");
                        state.open = false;
                      },
                    },
                  ]
                : []),
            ]
          : [
              {
                key: "avatar",
                className: "android.widget.Button",
                resourceId: "avatar",
                text: state.picked || "Choose",
                rect: box(0),
                onClick: () => {
                  state.open = true;
                },
              },
            ];
      const { driver } = fakeApp(views, {
        onPush: () => {},
        onScan: (path) => state.scanned.push(path.split("/").at(-1) as string),
      });
      return { driver, state };
    };
    const png = (name: string) => new File(["x"], name, { type: "image/png" });

    it("picks the newest, one or several", async () => {
      const one = photoApp();
      await (await openForm(one.driver, avatarForm(), fast)).fill({ avatar: png("me.png") });
      expect(one.state.picked).toBe("me.png");
      const two = photoApp({ several: true });
      const form = await openForm(two.driver, avatarForm(file().multiple()), fast);
      await form.fill({ avatar: [png("a.png"), png("b.png")] });
      expect(two.state.picked).toBe("b.png, a.png");
    });

    it("has Android index a picture whose name the shell would read otherwise", async () => {
      const { driver, state } = photoApp();
      const form = await openForm(driver, avatarForm(), fast);
      await form.fill({ avatar: png("sam's $(me) 1.png") });
      expect(state.picked).toBe("sam's $(me) 1.png");
    });

    it("says that the photo picker is empty, not that none opened", async () => {
      const { driver } = photoApp({ empty: true });
      const form = await openForm(driver, avatarForm(), fast);
      await expect(form.fill({ avatar: png("me.png") })).rejects.toThrow(
        /photo picker shows 0 pictures, and 1 were to be picked/,
      );
    });

    it("refuses a file that is no picture", async () => {
      const { driver } = photoApp();
      const form = await openForm(driver, pictures(), fast);
      await expect(form.fill({ avatar: notes() })).rejects.toMatchObject({
        name: "PickerRefusedError",
        message: expect.stringContaining("pictures and videos only, not notes.txt"),
      });
    });
  });

  it("does not call a missing file refused when the spec accepts any type", async () => {
    const screen = fileScreen({ accept: [".png"] });
    const { driver } = fakeApp(screen.render, { onPush: screen.onPush });
    const form = await openForm(driver, avatarForm(), fast);
    await expect(form.fill({ avatar: notes() })).rejects.toMatchObject({
      name: "FormError",
      message: expect.stringContaining("does not list notes.txt (put in /sdcard/Download)"),
    });
  });

  it("runs the required, accept and maxSize cases", async () => {
    const screen = fileScreen({ accept: [".png"], maxSize: 1000 });
    const { driver } = fakeApp(screen.render, { onPush: screen.onPush });
    const app = appium({
      connect: async () => driver,
      reset: () => Object.assign(screen.state, { picker: "", picked: [], error: "", done: false }),
    });
    const spec = avatarForm(file().required().accept(["image/png"]).maxSize(1000));
    const suite = formSuite(spec, { app, timeout: 300, errorTimeout: 300 });
    const results = [];
    for (const planned of planCases(suite)) results.push(await executeCase(planned, undefined));
    expect(
      results.map((r) => [r.titlePath.at(-1), r.status, (r.error as Error | undefined)?.message]),
    ).toEqual([
      ["submits a valid form", "passed", undefined],
      ["rejects missing avatar", "passed", undefined],
      ["rejects avatar of type text/plain", "passed", undefined],
      [expect.stringMatching(/over 1000 B|over 1 KB|over/), "passed", undefined],
    ]);
  });
});

describe("a colour field", () => {
  it("is typed into as text", async () => {
    let typed = "";
    const views = (): View[] => [
      {
        key: "accent",
        className: "android.widget.EditText",
        resourceId: "accent",
        text: typed || undefined,
        rect: { x: 0, y: 0, width: 600, height: 60 },
        onText: (text) => {
          typed = text;
        },
      },
    ];
    const { driver } = fakeApp(views);
    const form = await openForm(
      driver,
      formSpec({ name: "theme", fields: { accent: color() }, submit: { name: "Save" } }),
      fast,
    );
    await form.fill({ accent: "#3d3df5" });
    expect(typed).toBe("#3d3df5");
  });
});
