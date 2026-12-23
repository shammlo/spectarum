import { slug } from "@spectarum/core";
import type { FieldDef, FormSpec, OptionRef } from "@spectarum/ui";
import { humanize, namePattern } from "@spectarum/ui/internal";
import { UnsupportedError } from "./errors.js";
import { afterWay, selectorWay, type Way, wayOf } from "./find.js";
import {
  byDescription,
  byId,
  byName,
  byText,
  checkable,
  checkableByDescription,
  clickable,
  editable,
  editableByDescription,
  editableByText,
  type Platform,
  type TextMatch,
} from "./selectors.js";

/**
 * The identifiers a form's parts are found by, when the spec does not say otherwise: React
 * Native's `testID`, an Android resource id or a Flutter `Semantics(identifier:)`.
 */
export const IDS = Object.freeze({
  /** The submit button: `"submit"`. */
  submit: "submit",
  /** What shows once the form is accepted: `"success"`. */
  success: "success",
  /** A field's error: `"<field>-error"`, e.g. `"email-error"`. */
  error: (field: string) => `${field}-error`,
  /** A radio or select option: `"<field>-<option>"`, e.g. `"plan-team"`. */
  option: (field: string, option: string) => `${field}-${slug(option)}`,
});

const TOGGLES = new Set(["checkbox", "switch"]);

const DATE_KINDS = new Set(["date", "time", "datetime"]);

/** The kinds of field this package fills: text-like fields, toggles, choices, dates and times. */
export const SUPPORTED_KINDS = new Set([
  "text",
  "email",
  "password",
  "phone",
  "url",
  "search",
  "textarea",
  "number",
  "checkbox",
  "switch",
  "radio",
  "select",
  "multiselect",
  "color",
  "file",
  "date",
  "time",
  "datetime",
]);

/** The text a field's label shows: its `label`, else its key in words. */
export function labelOf(key: string, def: FieldDef): TextMatch {
  const label = def.label ?? humanize(key);
  return typeof label === "string" ? namePattern(label) : label;
}

/**
 * How to find a field: its identifier (the key), then its label (an accessibility label, or the
 * hint an empty text field shows), then the control after a text that reads like the label. The
 * field's `locate` replaces them.
 */
export function fieldWays(key: string, def: FieldDef, platform: Platform): readonly Way[] {
  if (def.locate !== undefined) {
    return def.locate.map((locate, i) => wayOf(locate, platform, `fields.${key}.locate[${i}]`));
  }
  const label = labelOf(key, def);
  const ways: Way[] = [selectorWay(`id ${JSON.stringify(key)}`, byId(key, platform))];
  if (def.kind === "radio" || def.kind === "multiselect") {
    // A group of options: found by its label, else by its first option, which is all the
    // screen shows of a group with neither an id nor a label of its own.
    ways.push(
      selectorWay(`accessibility label ${String(label)}`, [byDescription(label, platform)]),
    );
    const [first] = Array.isArray(def.options) ? (def.options as readonly OptionRef[]) : [];
    if (first !== undefined) {
      const text = optionText(key, def, first);
      const pattern = typeof text === "string" ? namePattern(text) : text;
      ways.push(selectorWay(`its option ${String(pattern)}`, byName(pattern, platform)));
    }
    return ways;
  }
  if (def.kind === "select" || def.kind === "file") {
    // A control that shows the chosen option and opens the list (a file field's opens the
    // system's file picker): a Spinner, a Flutter
    // DropdownButton, a button that opens a list. Found by its accessibility label, else as the
    // control after its label.
    ways.push(
      selectorWay(`accessibility label ${String(label)}`, [byDescription(label, platform)]),
      afterWay(
        `the control after the text ${String(label)}`,
        [byText(label, platform), byDescription(label, platform)],
        clickable(platform),
      ),
    );
    return ways;
  }
  if (DATE_KINDS.has(def.kind)) {
    // A text field to type the date in, or a control that opens a picker: found by its label
    // as either, else as the text field, then the control, after the text of its label.
    ways.push(
      selectorWay(`label ${String(label)}`, [
        editableByText(label, platform),
        editableByDescription(label, platform),
        byDescription(label, platform),
      ]),
      afterWay(
        `the text field after the text ${String(label)}`,
        [byText(label, platform), byDescription(label, platform)],
        editable(platform),
      ),
      afterWay(
        `the control after the text ${String(label)}`,
        [byText(label, platform), byDescription(label, platform)],
        clickable(platform),
      ),
    );
    return ways;
  }
  const control = TOGGLES.has(def.kind) ? checkable(platform) : editable(platform);
  ways.push(
    selectorWay(
      `label ${String(label)}`,
      // The control itself, never the separate text that labels it (Flutter shows that text
      // as an accessibility label too).
      TOGGLES.has(def.kind)
        ? [checkableByDescription(label, platform), byDescription(label, platform)]
        : [editableByText(label, platform), editableByDescription(label, platform)],
    ),
    afterWay(
      `the ${TOGGLES.has(def.kind) ? "switch" : "text field"} after the text ${String(label)}`,
      // Flutter shows text as the accessibility label (content-desc), React Native as text.
      [byText(label, platform), byDescription(label, platform)],
      control,
    ),
  );
  return ways;
}

/** How to find a field's error: its `error`, else the identifier `<field>-error`. */
export function errorWays(key: string, def: FieldDef, platform: Platform): readonly Way[] {
  if (def.error !== undefined) {
    return def.error.map((locate, i) => wayOf(locate, platform, `fields.${key}.error[${i}]`));
  }
  return [selectorWay(`id ${JSON.stringify(IDS.error(key))}`, byId(IDS.error(key), platform))];
}

/** How to find the submit button: the spec's `locate`, else the id `submit`, then its `name`. */
export function submitWays(spec: FormSpec, platform: Platform): readonly Way[] {
  const submit = spec.submit;
  if (submit?.locate !== undefined) {
    return submit.locate.map((locate, i) => wayOf(locate, platform, `submit.locate[${i}]`));
  }
  const ways: Way[] = [selectorWay(`id ${JSON.stringify(IDS.submit)}`, byId(IDS.submit, platform))];
  if (submit?.name !== undefined) {
    const name = typeof submit.name === "string" ? namePattern(submit.name) : submit.name;
    ways.push(selectorWay(`button text ${String(name)}`, byName(name, platform)));
  }
  return ways;
}

/** How to find what opens the form (`open`): its `locate`, else a button by its `name`. */
export function openWays(spec: FormSpec, platform: Platform): readonly Way[] {
  const open = spec.open;
  if (!open) return [];
  if (open.locate !== undefined) {
    return open.locate.map((locate, i) => wayOf(locate, platform, `open.locate[${i}]`));
  }
  const name = typeof open.name === "string" ? namePattern(open.name) : open.name;
  return name === undefined
    ? []
    : [selectorWay(`button text ${String(name)}`, byName(name, platform))];
}

/** The text of a radio or select option the spec names, or a pattern its text matches. */
export function optionText(key: string, def: FieldDef, option: OptionRef): TextMatch {
  if (typeof option === "string") return option;
  if ("label" in option) return option.label;
  if ("value" in option) return option.value;
  if ("match" in option) return option.match;
  if ("index" in option && Array.isArray(def.options)) {
    const listed = (def.options as readonly OptionRef[])[option.index];
    if (listed !== undefined) return optionText(key, def, listed);
  }
  throw new UnsupportedError(
    `fields.${key}: a ${def.kind} on a phone needs its options listed in the spec (${def.kind}().options(["Free", "Team"])), so each can be found by its text; got ${JSON.stringify(option)}.`,
  );
}

/**
 * How to find one option of a radio: the id `<field>-<option>`, then, inside the group, an
 * element whose text or accessibility label is the option's, then one anywhere on the screen.
 */
export function optionWays(
  key: string,
  text: TextMatch,
  platform: Platform,
  group: Way | undefined,
): readonly Way[] {
  const pattern = typeof text === "string" ? namePattern(text) : text;
  const ways: Way[] = [];
  if (typeof text === "string") {
    const id = IDS.option(key, text);
    ways.push(selectorWay(`id ${JSON.stringify(id)}`, byId(id, platform)));
  }
  const named = byName(pattern, platform);
  if (group) {
    ways.push(inside(group, selectorWay(`option ${String(pattern)}`, named)));
  }
  ways.push(selectorWay(`option ${String(pattern)} anywhere`, named));
  return ways;
}

function inside(parent: Way, way: Way): Way {
  return {
    how: `${way.how} inside ${parent.how}`,
    async all(scope) {
      const [element] = await parent.all(scope);
      return element ? way.all(element) : [];
    },
  };
}

/** Where the docs say why an identifier may not show. */
const WHY_NO_ID = "https://spectarum.shamlo.dev/mobile/troubleshooting#an-identifier-is-missing";

/**
 * What to tell someone whose field was not found: how to give it an identifier, and where
 * Flutter loses one.
 */
export function missingFieldHint(key: string): string {
  return `\nNo element has the id "${key}", and no label or text matched. Give the field an identifier: a React Native testID, an Android resource-id, Flutter's Semantics(identifier: "${key}") (Flutter 3.19 or later), or a Jetpack Compose testTag under testTagsAsResourceId. In Flutter, a Key is not one Appium can see, and an identifier is lost under ExcludeSemantics, behind a modal barrier and inside a platform view. See ${WHY_NO_ID}`;
}

/** What to tell someone whose field's error was not found by its id. */
export function missingErrorHint(key: string): string {
  return `\nNo element has the id "${IDS.error(key)}". Flutter gives an InputDecoration's errorText no identifier of its own: show the message in its own Text, inside Semantics(identifier: "${IDS.error(key)}"). See ${WHY_NO_ID}`;
}
