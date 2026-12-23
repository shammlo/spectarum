/** The mobile platform an app runs on. Android is tested; iOS selectors are written, not yet tested. */
export type Platform = "android" | "ios";

/** Text to match: a string (a substring, any case, unless `exact`) or a pattern. */
export type TextMatch = string | RegExp;

/**
 * A pattern as the contents of a selector's string argument. The UiAutomator2 server turns only
 * `\"` back into `"` and keeps every other backslash (UiExpressionParser.coerceArgToType), so
 * only quotes are escaped: `\s` must reach Java as `\s`. NSPredicate reads `\"` the same way.
 * A pattern never ends in a backslash here (see `fullPattern`), which the server would take as
 * escaping the closing quote.
 */
function literal(text: string): string {
  return text.replace(/"/g, '\\"');
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A pattern for UiAutomator's `textMatches` and NSPredicate's `MATCHES`, both of which match the
 * whole text: a JavaScript pattern searches, so it is wrapped in `.*(?:…).*`. A string matches as
 * a substring in any case, or the whole text, case and all, with `exact`.
 */
export function fullPattern(match: TextMatch, exact = false): string {
  if (typeof match === "string") {
    return exact ? `(?s)(?:${escapeRegex(match)})` : `(?is).*${escapeRegex(match)}.*`;
  }
  // Java's i, m and s mean what JavaScript's do; s is always on, so `.*` crosses lines.
  const flags = `(?${[..."im"].filter((f) => match.flags.includes(f)).join("")}s)`;
  return `${flags}.*(?:${match.source}).*`;
}

/** Whether `text` matches, as the selectors match it. */
export function textMatches(text: string, match: TextMatch, exact = false): boolean {
  if (typeof match !== "string") {
    match.lastIndex = 0;
    return match.test(text);
  }
  return exact ? text === match : text.toLowerCase().includes(match.toLowerCase());
}

/** Android: a UiSelector with these calls, `className("…").textMatches("…")`. */
function ui(...calls: readonly string[]): string {
  return `android=new UiSelector()${calls.map((call) => `.${call}`).join("")}`;
}

/** iOS: an NSPredicate string. */
function predicate(text: string): string {
  return `-ios predicate string:${text}`;
}

/** The control classes a text field has on each platform. */
const EDITABLE = {
  android: ui('className("android.widget.EditText")'),
  ios: predicate(
    'type IN {"XCUIElementTypeTextField", "XCUIElementTypeSecureTextField", "XCUIElementTypeTextView"}',
  ),
};

/** Controls that can be checked: checkboxes, switches and radio buttons. */
const CHECKABLE = {
  android: ui("checkable(true)"),
  ios: predicate('type IN {"XCUIElementTypeSwitch", "XCUIElementTypeButton"}'),
};

/**
 * An element by its identifier: the accessibility id (`content-desc` on Android, the
 * `accessibilityIdentifier` on iOS), then, on Android, the `resource-id` with or without the
 * app's package. React Native's `testID`, Android's resource ids and Flutter's
 * `Semantics(identifier:)` all show as one of these.
 */
export function byId(id: string, platform: Platform): readonly string[] {
  if (platform === "ios") return [`~${id}`];
  return [`~${id}`, ui(`resourceIdMatches("${literal(`(.+:id/)?${escapeRegex(id)}`)}")`)];
}

/** An element whose accessibility label matches: `content-desc` on Android, `label` on iOS. */
export function byDescription(match: TextMatch, platform: Platform, exact = false): string {
  const pattern = literal(fullPattern(match, exact));
  return platform === "ios"
    ? predicate(`label MATCHES "${pattern}"`)
    : ui(`descriptionMatches("${pattern}")`);
}

/** An element whose text matches; on iOS, its label or value. */
export function byText(match: TextMatch, platform: Platform, exact = false): string {
  const pattern = literal(fullPattern(match, exact));
  return platform === "ios"
    ? predicate(`label MATCHES "${pattern}" OR value MATCHES "${pattern}"`)
    : ui(`textMatches("${pattern}")`);
}

/**
 * A text field whose text matches. Android shows an empty field's hint as its text, so this finds
 * a field by its hint (a placeholder, or a Material label) until it is filled.
 */
export function editableByText(match: TextMatch, platform: Platform, exact = false): string {
  const pattern = literal(fullPattern(match, exact));
  return platform === "ios"
    ? predicate(
        `type IN {"XCUIElementTypeTextField", "XCUIElementTypeSecureTextField", "XCUIElementTypeTextView"} AND (placeholderValue MATCHES "${pattern}" OR label MATCHES "${pattern}")`,
      )
    : ui('className("android.widget.EditText")', `textMatches("${pattern}")`);
}

/** A text field whose accessibility label matches: not the separate text that labels it. */
export function editableByDescription(match: TextMatch, platform: Platform, exact = false): string {
  const pattern = literal(fullPattern(match, exact));
  return platform === "ios"
    ? predicate(
        `type IN {"XCUIElementTypeTextField", "XCUIElementTypeSecureTextField", "XCUIElementTypeTextView"} AND label MATCHES "${pattern}"`,
      )
    : ui('className("android.widget.EditText")', `descriptionMatches("${pattern}")`);
}

/** A checkbox, switch or radio button whose accessibility label matches. */
export function checkableByDescription(
  match: TextMatch,
  platform: Platform,
  exact = false,
): string {
  const pattern = literal(fullPattern(match, exact));
  return platform === "ios"
    ? predicate(
        `type IN {"XCUIElementTypeSwitch", "XCUIElementTypeButton"} AND label MATCHES "${pattern}"`,
      )
    : ui("checkable(true)", `descriptionMatches("${pattern}")`);
}

/** Every text field. */
export function editable(platform: Platform): string {
  return EDITABLE[platform];
}

/** A control that can be tapped: a select's control, which is neither a field nor a switch. */
export function clickable(platform: Platform): string {
  return platform === "ios"
    ? predicate('type IN {"XCUIElementTypeButton", "XCUIElementTypePopUpButton"}')
    : ui("clickable(true)");
}

/** A view that scrolls. Android only: iOS has no such selector here. */
export function scrollable(platform: Platform): string {
  return platform === "ios"
    ? predicate('type IN {"XCUIElementTypeScrollView", "XCUIElementTypeTable"}')
    : ui("scrollable(true)");
}

/** Every control that can be checked. */
export function checkable(platform: Platform): string {
  return CHECKABLE[platform];
}

/** A button-like element by its text or accessibility label. */
export function byName(match: TextMatch, platform: Platform, exact = false): readonly string[] {
  return [byText(match, platform, exact), byDescription(match, platform, exact)];
}
