import { FormError, show, UnsupportedError } from "./errors.js";
import type { Rect, Scroll } from "./find.js";
import { parseTree, type ScreenNode } from "./screen.js";
import { type TextMatch, textMatches } from "./selectors.js";

/** How a suite's accessibility case checks its screen. */
export interface A11yOptions {
  /**
   * The least width and height of what can be tapped, in dp. Defaults to 48, Android's own
   * guidance; `false` does not check sizes.
   */
  readonly minSize?: number | false;
  /** Controls to leave out, by their identifier, text or label: `["terms-link", /map/i]`. */
  readonly ignore?: readonly TextMatch[];
}

/** The title of the accessibility case a suite adds with `a11y`. */
export const A11Y_CASE = "has no accessibility problems";

/** What `a11y: true` or its options ask for, checked; `undefined` when there is no such case. */
export function a11yOptions(
  given: boolean | A11yOptions | undefined,
  where: string,
): A11yOptions | undefined {
  if (given === undefined || given === false) return undefined;
  if (given === true) return {};
  const { minSize, ignore, ...rest } = given;
  const [unknown] = Object.keys(rest);
  if (unknown !== undefined) {
    throw new TypeError(`${where}: a11y.${unknown}: unknown option (expected minSize or ignore).`);
  }
  if (minSize !== undefined && minSize !== false && !(typeof minSize === "number" && minSize > 0)) {
    throw new TypeError(`${where}: a11y.minSize: a size in dp, such as 48, or false.`);
  }
  if (ignore !== undefined && !Array.isArray(ignore)) {
    throw new TypeError(`${where}: a11y.ignore: a list of identifiers or texts.`);
  }
  return given;
}

const EDITABLE = "android.widget.EditText";

/** Every text and label a control has, its own and those of the views inside it. */
function namesOf(node: ScreenNode): string[] {
  const own = [node.text, node.description, node.hint].filter((name) => name.trim() !== "");
  return [...own, ...node.children.flatMap(namesOf)];
}

function* walk(nodes: readonly ScreenNode[]): Generator<ScreenNode> {
  for (const node of nodes) {
    yield node;
    yield* walk(node.children);
  }
}

/** Whether a control reaches the edge of `area`, where a scroll view may have cut it off. */
function cut(rect: Rect, area: Rect): boolean {
  return (
    rect.x <= area.x ||
    rect.y <= area.y ||
    rect.x + rect.width >= area.x + area.width ||
    rect.y + rect.height >= area.y + area.height
  );
}

/**
 * What a screen reader or a finger would struggle with, from the page source: a control that says
 * nothing (no text, label or hint, its own or inside it), and one smaller than `minSize`. One line
 * each. `density` is the screen's, in dots per inch.
 */
export function a11yProblems(source: string, density: number, options: A11yOptions): string[] {
  const roots = parseTree(source);
  const minSize = options.minSize === undefined ? 48 : options.minSize;
  const problems: string[] = [];
  const visit = (node: ScreenNode, area: Rect | undefined) => {
    const within = node.scrollable ? node.rect : area;
    for (const child of node.children) visit(child, within);
    const { rect } = node;
    if (!(node.clickable || node.className === EDITABLE) || !node.enabled) return;
    if (rect.width <= 0 || rect.height <= 0) return;
    // The status and navigation bars are the system's, not the app's.
    if (node.id.startsWith("com.android.systemui:")) return;
    const names = namesOf(node);
    const id = node.id.replace(/^.*:id\//, "");
    const ignored = (options.ignore ?? []).some((match) =>
      [id, ...names].some((name) => name !== "" && textMatches(name, match, true)),
    );
    if (ignored) return;
    const named = names[0] === undefined ? "" : ` ${show(names[0])}`;
    const what = `${node.className.replace(/^.*\./, "")}${id ? ` with the id ${show(id)}` : named}`;
    const size = (px: number) => Math.round((px * 160) / density);
    if (names.length === 0) {
      problems.push(
        `${what}${id ? "" : ` at ${rect.x},${rect.y}`} has no name: a screen reader has nothing to say. Give it a text or an accessibility label.`,
      );
    }
    if (minSize === false || (area && cut(rect, area))) return;
    const [width, height] = [size(rect.width), size(rect.height)];
    if (width < minSize || height < minSize) {
      problems.push(`${what} is ${width}×${height} dp, smaller than ${minSize}×${minSize} dp.`);
    }
  };
  for (const root of roots) visit(root, undefined);
  return problems;
}

/** Checks the screen, scrolling to its end; fails with every problem found, once each. */
export async function expectAccessible(
  driver: WebdriverIO.Browser,
  options: A11yOptions,
  name: string,
  scroll: Scroll,
): Promise<void> {
  if (driver.isIOS) {
    throw new UnsupportedError(`${name}: the a11y case reads Android's page source; not on iOS.`);
  }
  const density = Number(await driver.execute("mobile: getDisplayDensity"));
  if (!(density > 0)) throw new FormError(`${name}: the device did not say its screen density.`);
  const problems = new Set<string>();
  let controls = 0;
  do {
    const source = await driver.getPageSource();
    for (const node of walk(parseTree(source))) if (node.clickable) controls++;
    for (const problem of a11yProblems(source, density, options)) problems.add(problem);
  } while (await scroll());
  if (controls === 0) {
    throw new FormError(
      `${name}: the screen shows nothing that can be tapped, so nothing was checked.`,
    );
  }
  if (problems.size > 0) {
    throw new FormError(
      `${name}: ${problems.size} accessibility ${problems.size === 1 ? "problem" : "problems"}:\n${[...problems].map((p) => `  - ${p}`).join("\n")}`,
    );
  }
}
