import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FieldDef, FieldValue, FormSpec } from "@spectarum/ui";
import { brokenConstraint, formValues } from "@spectarum/ui/internal";
import type { FillContext } from "./controls.js";
import { FormError, PickerRefusedError, show, sleep, UnsupportedError } from "./errors.js";
import { isShown, query } from "./find.js";
import { byDescription, byName, byText } from "./selectors.js";

/** Where files are put on the device for the picker to offer: the shared Download folder. */
export const DEVICE_FOLDER = "/sdcard/Download";

/** A file to pick: its name and its bytes. */
interface Picked {
  readonly name: string;
  readonly bytes: Uint8Array;
}

async function bytesOf(value: File | URL | string): Promise<Picked> {
  if (typeof value === "string") {
    return { name: basename(value), bytes: await readFile(resolve(value)) };
  }
  if (value instanceof URL) {
    const path = fileURLToPath(value);
    return { name: basename(path), bytes: await readFile(path) };
  }
  return { name: value.name, bytes: new Uint8Array(await value.arrayBuffer()) };
}

/** The first element shown that a selector finds now. */
async function shownNow(
  driver: WebdriverIO.Browser,
  selectors: readonly string[],
): Promise<WebdriverIO.Element | undefined> {
  for (const selector of selectors) {
    for (const element of await query(driver, selector)) {
      if (await isShown(element)) return element;
    }
  }
  return undefined;
}

/** Android's photo picker, by the ids of its own views: also when it has no picture to show. */
const PHOTO_PICKER =
  'android=new UiSelector().resourceIdMatches("com\\.(google\\.)?android\\.providers\\.media\\.module:id/.+")';

/**
 * Has Android index a file just pushed: a picture it has not is left out of the photo picker.
 * Appium asks for this itself after a push, but its settings app (9.2.4) quotes the path twice
 * and finds no such file. A server that takes no broadcasts leaves the file as Appium pushed it.
 */
async function index(driver: WebdriverIO.Browser, path: string): Promise<void> {
  try {
    await driver.execute("mobile: broadcast", {
      action: "io.appium.settings.scan_media",
      component: "io.appium.settings/.receivers.MediaScannerReceiver",
      // Appium hands this to the device's shell as it is.
      extras: [["s", "path", `'${path.replaceAll("'", "'\\''")}'`]],
    });
  } catch {
    // The picker then says what it does not list.
  }
}

/** What the picker showed of a file. */
interface Look {
  /** The file, when it is listed. */
  readonly element?: WebdriverIO.Element | undefined;
  /** Whether the system's picker was on the screen: its "Show roots" button, or the file. */
  readonly open: boolean;
  /** Whether Android's photo picker opened instead, which shows pictures without their names. */
  readonly photos?: boolean;
}

/** A file in the system's picker: by its name, or in a grid of pictures, `me.png, 70 B, 1:31 AM`. */
function listed(name: string): readonly string[] {
  const start = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...byName(name, "android", true), byDescription(new RegExp(`^${start}, `), "android")];
}

/**
 * A file in the system's picker, found by its name: on the screen it opens on, else in its
 * Downloads, reached through the list of places ("Show roots").
 */
async function inPicker(driver: WebdriverIO.Browser, name: string, timeout: number): Promise<Look> {
  const file = listed(name);
  const deadline = Date.now() + Math.min(timeout, 5000);
  let found: WebdriverIO.Element | undefined;
  while (!found && Date.now() < deadline) {
    found = await shownNow(driver, file);
    if (!found && (await thumbnails(driver)).length > 0) return { open: true, photos: true };
    if (!found) await sleep(200);
  }
  if (found) return { element: found, open: true };
  if (await shownNow(driver, [PHOTO_PICKER])) return { open: true, photos: true };
  const roots = await shownNow(driver, [byDescription(/^Show roots$/i, "android", true)]);
  if (!roots) return { open: false };
  await roots.click();
  const downloads = await shownNow(driver, [byText(/^Downloads?$/i, "android", true)]);
  if (!downloads) return { open: true };
  await downloads.click();
  for (let waited = 0; waited <= 2000; waited += 200) {
    found = await shownNow(driver, file);
    if (found) return { element: found, open: true };
    await sleep(200);
  }
  return { open: true };
}

/**
 * What Android's photo picker shows of each picture and video, newest first: a thumbnail
 * described by when it was taken ("Photo taken on Dec 21, 2026, 3:00:00 PM"), never by its name.
 */
async function thumbnails(driver: WebdriverIO.Browser): Promise<WebdriverIO.Element[]> {
  for (const selector of [
    byDescription(/^(photo|video|gif|motion photo)\b.*\btaken on\b/i, "android"),
    'android=new UiSelector().resourceIdMatches("com\\.(google\\.)?android\\.providers\\.media\\.module:id/icon_thumbnail")',
  ]) {
    const shown: WebdriverIO.Element[] = [];
    for (const element of await query(driver, selector)) {
      if (await isShown(element)) shown.push(element);
    }
    if (shown.length > 0) return shown;
  }
  return [];
}

const MEDIA = /\.(png|jpe?g|gif|webp|heic|heif|bmp|avif|mp4|webm|mov|3gp|mkv)$/i;

/**
 * Picks files in Android's photo picker. It never says a picture's name, so the files are taken
 * to be the newest ones, as they were just put on the device. A file that is not a picture or a
 * video is one this picker refuses.
 */
async function pickPhotos(
  driver: WebdriverIO.Browser,
  key: string,
  files: readonly Picked[],
  accepted: Picked | undefined,
): Promise<void> {
  const other = files.find((file) => !MEDIA.test(file.name));
  if (other) {
    throw new PickerRefusedError(
      key,
      `Android's photo picker offers pictures and videos only, not ${other.name}.`,
    );
  }
  if (accepted) {
    throw new FormError(
      `${key}: Android's photo picker shows no names, so whether it offers ${files[0]?.name} cannot be told. Skip this case, or give the field a fill().`,
    );
  }
  const newest = (await thumbnails(driver)).slice(0, files.length);
  if (newest.length < files.length) {
    throw new FormError(
      `${key}: Android's photo picker shows ${newest.length} pictures, and ${files.length} were to be picked (put in ${DEVICE_FOLDER}).`,
    );
  }
  for (const picture of newest) await picture.click();
  // One picture closes the picker, unless the app takes several: then a button adds them.
  for (let waited = 0; waited < 2000; waited += 200) {
    const add = await shownNow(driver, byName(/^(Add|Done)\b/i, "android"));
    if (add) {
      await add.click();
      return;
    }
    if ((await thumbnails(driver)).length === 0) return;
    await sleep(200);
  }
  throw new FormError(`${key}: Android's photo picker stayed open after picking.`);
}

/**
 * For a file of a type the field does not accept: one of a type it does. The picker listing this
 * one and not the other is what says it left the other out for its type, and not because files
 * just pushed are not listed yet.
 */
async function acceptedFile(key: string, def: FieldDef): Promise<Picked | undefined> {
  const field = { ...def, multiple: false, value: undefined } as unknown as FieldDef;
  const spec = { name: key, fields: { [key]: field } } as unknown as FormSpec;
  const { [key]: made } = await formValues(spec, { seed: "accepted", faker: false });
  if (!(made instanceof File) || brokenConstraint(field, made) === "accept") return undefined;
  return bytesOf(made);
}

/**
 * Why a file was not picked: a `PickerRefusedError` only when the picker shows it is one it will
 * not take, else a failure that says what is not known.
 */
async function notOffered(
  driver: WebdriverIO.Browser,
  key: string,
  file: Picked,
  accepted: Picked | undefined,
  open: boolean,
): Promise<FormError> {
  if (!open) {
    return new FormError(
      `${key}: tapped the file field, but Android's file picker did not open. Give the field a fill() if it opens another picker, such as a camera or the app's own gallery.`,
    );
  }
  const other = accepted && (await shownNow(driver, listed(accepted.name)));
  if (accepted && other) {
    return new PickerRefusedError(
      key,
      `the file picker lists ${accepted.name}, of a type the field accepts, but not ${file.name}.`,
    );
  }
  return new FormError(
    `${key}: the file picker does not list ${file.name}${accepted ? `, nor ${accepted.name}, of a type the field accepts` : ""} (put in ${DEVICE_FOLDER}). It may not list files just put there; give the field a fill() if so.`,
  );
}

/**
 * Fills a file field on Android: puts each file in the device's Download folder, taps the
 * control to open the system's file picker, and taps the file there by its name (several:
 * a long press on the first, a tap on each other, then Select). A file the picker shows disabled,
 * or leaves out while it lists one of a type the field accepts, is one the picker refuses. When
 * the field opens Android's photo picker instead, the newest pictures there are picked.
 */
export async function fillFile(
  control: WebdriverIO.Element,
  value: FieldValue,
  context: FillContext,
): Promise<void> {
  const { key, driver, platform, timeout } = context;
  // No file: a picker cannot be cleared, so the field is left as it is.
  if (value === null) return;
  if (platform !== "android") {
    throw new UnsupportedError(`${key}: file fields are filled on Android only; give it a fill().`);
  }
  const list = Array.isArray(value) ? value : [value];
  const files: Picked[] = [];
  for (const one of list) {
    if (
      typeof one !== "string" &&
      !(one instanceof URL) &&
      !(typeof one === "object" && one !== null && "arrayBuffer" in one)
    ) {
      throw new FormError(`${key}: a file field takes a File, a URL or a path, got ${show(one)}.`);
    }
    files.push(await bytesOf(one as File | URL | string));
  }
  if (files.length === 0) return;
  // Pushed last, so once the picker lists it, it would list the others too.
  const accepted =
    brokenConstraint(context.def, value) === "accept"
      ? await acceptedFile(key, context.def)
      : undefined;
  for (const file of accepted ? [...files, accepted] : files) {
    const path = `${DEVICE_FOLDER}/${file.name}`;
    await driver.pushFile(path, Buffer.from(file.bytes).toString("base64"));
    await index(driver, path);
  }
  await control.click();
  for (const [i, file] of files.entries()) {
    const { element, open, photos } = await inPicker(driver, file.name, timeout);
    if (photos) return pickPhotos(driver, key, files, accepted);
    if (!element) throw await notOffered(driver, key, file, accepted, open);
    if ((await element.getAttribute("enabled")) === "false") {
      throw new PickerRefusedError(key, `the file picker shows ${file.name} disabled.`);
    }
    if (files.length === 1) {
      await element.click();
    } else if (i === 0) {
      await driver.execute("mobile: longClickGesture", { elementId: element.elementId });
    } else {
      await element.click();
    }
  }
  if (files.length > 1) {
    const select = await shownNow(driver, byName(/^Select$/i, "android", true));
    if (!select) {
      throw new FormError(`${key}: picked ${files.length} files, but the picker shows no Select.`);
    }
    await select.click();
  }
}
