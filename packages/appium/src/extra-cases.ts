import type { FormSpec, Where } from "@spectarum/ui";
import { toLocates } from "@spectarum/ui/internal";
import type { FormDriver } from "./driver.js";
import { FormAcceptedError, FormError, show, sleep, UnsupportedError } from "./errors.js";
import { find, selectorWay, shownNow, toastWith, wayOf } from "./find.js";
import { byName, type TextMatch } from "./selectors.js";

export const OFFLINE_CASE = "shows an error when offline";
export const ROTATE_CASE = "keeps its values when rotated";
export const BACKGROUND_CASE = "keeps its values in the background";
export const UNSAVED_CASE = "warns before leaving with unsaved changes";

/** The form is submitted with the device offline: the app must say so, and not show success. */
export interface OfflineOptions {
  /** What the app shows, on the screen or in a toast: `/no connection/i`. */
  readonly text: string | RegExp;
  /**
   * Submits again once the device is back online, without filling the form again, and expects it
   * to be accepted. Defaults to `true`.
   */
  readonly retry?: boolean;
}

/** The app is left for another and opened again, with the form filled. */
export interface BackgroundOptions {
  /** How long the app is away. Defaults to 3 seconds. */
  readonly seconds?: number;
}

/**
 * Leaving a form with changes must ask first. `true` presses Android's Back and expects a dialog
 * of the system's; `leave` taps something of the app's instead (a Cancel button, a tab), and
 * `text` is what the app asks, for a dialog of its own (Flutter's, a React Native view).
 */
export interface UnsavedChangesOptions {
  readonly leave?: Where;
  readonly text?: string | RegExp;
}

/** The suite options that each add a case. */
export interface ExtraCases {
  readonly offline?: OfflineOptions | undefined;
  readonly rotate?: boolean | undefined;
  readonly background?: boolean | BackgroundOptions | undefined;
  readonly unsavedChanges?: boolean | UnsavedChangesOptions | undefined;
}

type Step = <T>(title: string, body: () => Promise<T>) => Promise<T>;

const isText = (value: unknown) => typeof value === "string" || value instanceof RegExp;

/** What is wrong with the extra cases' options, one line each. */
export function extraCaseProblems(options: ExtraCases): string[] {
  const problems: string[] = [];
  const check = (name: string, given: unknown, known: readonly string[]) => {
    if (typeof given !== "object" || given === null) {
      problems.push(`${name}: must be { ${known.join(", ")} }`);
      return {};
    }
    for (const key of Object.keys(given)) {
      if (!known.includes(key)) {
        problems.push(`${name}.${key}: unknown option (expected ${known.join(" or ")})`);
      }
    }
    return given as Record<string, unknown>;
  };
  const { offline, rotate, background, unsavedChanges } = options;
  if (offline !== undefined && (offline as unknown) !== false) {
    const { text, retry } = check("offline", offline, ["text", "retry"]);
    if (!isText(text)) {
      problems.push("offline.text: what the app shows with no connection, such as /offline/i");
    }
    if (retry !== undefined && typeof retry !== "boolean") {
      problems.push("offline.retry: must be true or false");
    }
  }
  if (rotate !== undefined && typeof rotate !== "boolean") {
    problems.push("rotate: must be true or false");
  }
  if (background !== undefined && typeof background !== "boolean") {
    const { seconds } = check("background", background, ["seconds"]);
    if (seconds !== undefined && !(typeof seconds === "number" && seconds > 0)) {
      problems.push("background.seconds: a number of seconds above 0");
    }
  }
  if (unsavedChanges !== undefined && typeof unsavedChanges !== "boolean") {
    const { leave, text } = check("unsavedChanges", unsavedChanges, ["leave", "text"]);
    if (leave !== undefined) {
      try {
        toLocates(leave as Where, "unsavedChanges.leave");
      } catch (error) {
        problems.push((error as Error).message.replace(/\.$/, ""));
      }
    }
    if (text !== undefined && !isText(text)) {
      problems.push("unsavedChanges.text: must be a string or a pattern");
    }
  }
  return problems;
}

/** Whether a text shows now, in a view or a toast. */
async function says(form: FormDriver, text: TextMatch): Promise<boolean> {
  const way = selectorWay(show(text), byName(text, form.platform));
  if (await shownNow(form.driver, [way])) return true;
  return form.platform === "android" && (await toastWith(form.driver, text)) !== undefined;
}

async function until(holds: () => Promise<boolean>, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await holds()) return true;
    if (Date.now() >= deadline) return false;
    await sleep(250);
  }
}

/** Fills the form, submits it with the network off, and expects the app to say so. */
export async function offlineCase(
  form: FormDriver,
  spec: FormSpec,
  options: OfflineOptions,
  step: Step,
): Promise<void> {
  const { driver } = form;
  if (form.platform !== "android") {
    throw new UnsupportedError(`${spec.name}: the offline case needs Android.`);
  }
  await step("fill", () => form.fill());
  const before = (await driver.execute("mobile: getConnectivity")) as {
    wifi?: boolean;
    data?: boolean;
  };
  let failure: { error: unknown } | undefined;
  try {
    await step("go offline", () =>
      driver.execute("mobile: setConnectivity", { wifi: false, data: false }),
    );
    const already = await says(form, options.text);
    await step("submit", () => form.submit());
    // A banner that showed before the submit says nothing of it: give success time to show.
    if (already) await sleep(1000);
    await step(`expect ${show(options.text)}`, async () => {
      const shown = await until(() => says(form, options.text), 15_000);
      const accepted = await form.acceptedBy();
      if (accepted) {
        throw new FormAcceptedError(
          `${spec.name}: the device was offline, yet the form was accepted: ${accepted}.`,
        );
      }
      if (!shown) {
        throw new FormError(
          `${spec.name}: submitted with the device offline, and the app did not show ${show(options.text)}.`,
        );
      }
    });
  } catch (error) {
    failure = { error };
  }
  // The next cases need the network, whatever happened here.
  try {
    await step("go back online", () =>
      driver.execute("mobile: setConnectivity", {
        wifi: before.wifi ?? true,
        data: before.data ?? true,
      }),
    );
  } catch (error) {
    const left = `${spec.name}: the device's network could not be turned back on, so the cases after this one are offline too: ${(error as Error).message}`;
    if (!failure) throw new FormError(left);
    if (failure.error instanceof Error) failure.error.message += `\n${left}`;
  }
  if (failure) throw failure.error;
  if (options.retry === false) {
    // A moment for the connection to come back before the next case starts the app.
    await sleep(3000);
    return;
  }
  await step("submit again, and expect the form to accept it", async () => {
    for (let attempt = 1; ; attempt++) {
      // The connection takes a few seconds to come back.
      await sleep(3000);
      await form.submit();
      try {
        await form.expectAccepted();
        return;
      } catch (error) {
        if (attempt === 2 || !(await says(form, options.text))) throw error;
      }
    }
  });
}

/** What changed in the fields between two looks: only fields both could read. */
function lost(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  return [...before]
    .filter(([key, held]) => after.get(key) !== held)
    .map(([key, held]) =>
      after.has(key)
        ? `${key} held ${show(held)} and now holds ${show(after.get(key))}`
        : `${key} is no longer on the screen`,
    );
}

async function keepsValues(
  form: FormDriver,
  spec: FormSpec,
  step: Step,
  what: string,
  disturb: () => Promise<unknown>,
  restore: () => Promise<unknown> = async () => {},
): Promise<void> {
  await step("fill", () => form.fill());
  const before = await step("read the fields", () => form.held());
  try {
    await step(what, disturb);
    await step("expect the same values", async () => {
      let changes: string[] = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        // The screen may still be drawn anew.
        await sleep(500);
        changes = lost(before, await form.held());
        if (changes.length === 0) return;
      }
      throw new FormError(
        `${spec.name}: the form lost what was typed after it ${what === ROTATE ? "was rotated" : "was in the background"}:\n${changes.map((c) => `  - ${c}`).join("\n")}`,
      );
    });
  } finally {
    await restore();
  }
  // Also the fields that could not be read: an empty one that is required fails here.
  await step("submit", () => form.submit());
  await step("expect the form to accept it", () => form.expectAccepted());
}

const ROTATE = "rotate to landscape";

/** Fills the form, rotates the device, and expects the fields to hold the same, then submits. */
export async function rotateCase(form: FormDriver, spec: FormSpec, step: Step): Promise<void> {
  const { driver } = form;
  const rotate = async () => {
    try {
      await driver.setOrientation("LANDSCAPE");
    } catch (error) {
      throw new FormError(
        `${spec.name}: the app did not rotate to landscape. If it is locked to portrait, leave out rotate: true. (${(error as Error).message.split("\n")[0]})`,
      );
    }
    if ((await driver.getOrientation()) !== "LANDSCAPE") {
      throw new FormError(
        `${spec.name}: the app stayed in portrait. If it is locked to it, leave out rotate: true.`,
      );
    }
  };
  // The next cases expect the device as it was, also when the app refused to turn.
  const upright = () => driver.setOrientation("PORTRAIT").catch(() => {});
  await keepsValues(form, spec, step, ROTATE, rotate, upright);
}

/** Fills the form, leaves the app and comes back, and expects the fields to hold the same. */
export async function backgroundCase(
  form: FormDriver,
  spec: FormSpec,
  options: BackgroundOptions,
  step: Step,
): Promise<void> {
  const seconds = options.seconds ?? 3;
  await keepsValues(form, spec, step, `leave the app for ${seconds} s`, () =>
    form.driver.execute("mobile: backgroundApp", { seconds }),
  );
}

/** What Android's own dialogs are known by: their title, message and buttons. */
const DIALOG =
  'android=new UiSelector().resourceIdMatches("(android:id/(alertTitle|message|button1|button2)|.+:id/alertTitle)")';

/** Fills the form, then leaves it, and expects to be asked first. */
export async function unsavedChangesCase(
  form: FormDriver,
  spec: FormSpec,
  options: UnsavedChangesOptions,
  step: Step,
): Promise<void> {
  const { driver, platform } = form;
  const { leave, text } = options;
  if (platform !== "android" && (leave === undefined || text === undefined)) {
    throw new UnsupportedError(
      `${spec.name}: iOS has no Back button or dialog ids; give unsavedChanges its leave and text.`,
    );
  }
  await step("fill", () => form.fill());
  const asks = async () => {
    const selectors = text === undefined ? [DIALOG] : byName(text, platform);
    return (await shownNow(driver, [selectorWay("the question", selectors)])) !== undefined;
  };
  if (await asks()) {
    throw new FormError(
      `${spec.name}: ${text === undefined ? "a dialog" : show(text)} shows before the form is left, so it cannot say what leaving does.`,
    );
  }
  await step(leave === undefined ? "press Back" : "leave the form", async () => {
    if (leave === undefined) {
      await driver.back();
      return;
    }
    const ways = toLocates(leave, "unsavedChanges.leave").map((locate, i) =>
      wayOf(locate, platform, `unsavedChanges.leave[${i}]`),
    );
    const { element } = await find(driver, ways, `${spec.name} › leave`, 10_000);
    await element.click();
  });
  await step("expect to be asked first", async () => {
    if (await until(asks, 5000)) return;
    throw new FormError(
      text === undefined
        ? `${spec.name}: leaving with unsaved changes showed no dialog of Android's. If the app asks in a dialog of its own, say what it asks: unsavedChanges: { text: /discard/i }.`
        : `${spec.name}: leaving with unsaved changes did not show ${show(text)}.`,
    );
  });
}
