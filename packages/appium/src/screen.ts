import type { Rect } from "./find.js";

/** A text on the screen, read from the app's page source. */
export interface ScreenText {
  readonly text: string;
  readonly rect: Rect;
  /** A control (a text field, switch or button), whose text is never a message. */
  readonly control: boolean;
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function unescapeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    }
    if (entity.startsWith("#")) return String.fromCodePoint(Number(entity.slice(1)));
    return XML_ENTITIES[entity] ?? whole;
  });
}

const CONTROL_CLASSES =
  /^(android\.widget\.(EditText|CheckBox|Switch|RadioButton|Button|ToggleButton)|XCUIElementType(TextField|SecureTextField|TextView|Switch|Button))$/;

/**
 * Every text shown on the screen, with where it is, from the page source the driver returns:
 * UiAutomator2's (`text`, `bounds="[x1,y1][x2,y2]"`) or XCUITest's (`label`, `x`, `y`, `width`,
 * `height`). One request, instead of one per element.
 */
export function screenTexts(source: string): ScreenText[] {
  const texts: ScreenText[] = [];
  for (const tag of source.matchAll(/<([\w.]+)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g)) {
    const name = tag[1] as string;
    const attributes: Record<string, string> = {};
    for (const attr of (tag[2] ?? "").matchAll(/([\w:-]+)="([^"]*)"/g)) {
      attributes[attr[1] as string] = unescapeXml(attr[2] as string);
    }
    if (attributes.displayed === "false" || attributes.visible === "false") continue;
    const rect = rectIn(attributes);
    if (!rect) continue;
    const className = attributes.class ?? attributes.type ?? name;
    const control = CONTROL_CLASSES.test(className) || attributes.checkable === "true";
    // React Native shows text as text; Flutter as the accessibility label (content-desc).
    const text = (attributes.text || attributes["content-desc"] || attributes.label || "").trim();
    // A control is kept even without text: it ends the reach of the field above it.
    if (text === "" && !control) continue;
    texts.push({ text, rect, control });
  }
  return texts;
}

/** A view in the page source, with the views inside it. */
export interface ScreenNode {
  readonly className: string;
  readonly id: string;
  readonly text: string;
  readonly description: string;
  readonly hint: string;
  readonly rect: Rect;
  readonly clickable: boolean;
  readonly scrollable: boolean;
  readonly enabled: boolean;
  readonly children: readonly ScreenNode[];
}

/** UiAutomator2's page source as a tree of the views shown on the screen. */
export function parseTree(source: string): ScreenNode[] {
  const roots: ScreenNode[] = [];
  // Where the children of each open tag go; a tag that is no view passes its parent's on.
  const open: ScreenNode[][] = [roots];
  for (const tag of source.matchAll(/<(\/?)([\w.$]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g)) {
    if (tag[1] === "/") {
      if (open.length > 1) open.pop();
      continue;
    }
    const attributes: Record<string, string> = {};
    for (const attr of (tag[3] ?? "").matchAll(/([\w:-]+)="([^"]*)"/g)) {
      attributes[attr[1] as string] = unescapeXml(attr[2] as string);
    }
    const siblings = open.at(-1) as ScreenNode[];
    const rect = rectIn(attributes);
    let children = siblings;
    if (rect && attributes.displayed !== "false") {
      children = [];
      siblings.push({
        className: attributes.class ?? (tag[2] as string),
        id: attributes["resource-id"] ?? "",
        text: attributes.text ?? "",
        description: attributes["content-desc"] ?? "",
        hint: attributes.hint ?? "",
        rect,
        clickable: attributes.clickable === "true",
        scrollable: attributes.scrollable === "true",
        enabled: attributes.enabled !== "false",
        children,
      });
    }
    if (tag[4] !== "/") open.push(children);
  }
  return roots;
}

function rectIn(attributes: Readonly<Record<string, string>>): Rect | undefined {
  const bounds = attributes.bounds?.match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
  if (bounds) {
    const [x1, y1, x2, y2] = bounds.slice(1).map(Number) as [number, number, number, number];
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }
  const [x, y, width, height] = ["x", "y", "width", "height"].map((key) =>
    Number(attributes[key]),
  ) as [number, number, number, number];
  if ([x, y, width, height].some((n) => Number.isNaN(n))) return undefined;
  return { x, y, width, height };
}

/**
 * The texts close below a control that overlap it across, before the next control: where a
 * field's error shows when nothing links the two. Nearest first.
 */
export function textsBelow(texts: readonly ScreenText[], control: Rect): ScreenText[] {
  const top = control.y + control.height / 2;
  const across = ({ rect }: ScreenText) =>
    rect.x < control.x + control.width && rect.x + rect.width > control.x;
  const next = texts
    .filter((t) => t.control && t.rect.y >= control.y + control.height && across(t))
    .reduce((nearest, t) => Math.min(nearest, t.rect.y), Number.POSITIVE_INFINITY);
  const reach = Math.min(next, control.y + control.height + Math.max(2 * control.height, 160));
  return texts
    .filter((t) => !t.control && t.text !== "" && t.rect.y >= top && t.rect.y < reach && across(t))
    .sort((a, b) => a.rect.y - b.rect.y);
}
