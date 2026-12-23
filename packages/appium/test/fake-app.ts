// A stand-in for a WebdriverIO session on an Android app: it answers the selectors the driver
// sends (accessibility ids, UiSelector chains, simple XPath) from a screen the test describes,
// the way UiAutomator2 would, so the driver runs end to end without a device.

/** One view on the screen, as UiAutomator2 reports it. */
export interface View {
  /** Stable across renders, so an element found once still points at it. */
  readonly key: string;
  readonly className: string;
  readonly resourceId?: string | undefined;
  readonly desc?: string;
  readonly text?: string | undefined;
  readonly hint?: string;
  readonly checkable?: boolean;
  readonly checked?: boolean;
  readonly displayed?: boolean;
  readonly scrollable?: boolean;
  readonly enabled?: boolean;
  /** Android's tooltip text, which Flutter gives a tooltip on API 28 and up. */
  readonly tooltip?: string;
  /**
   * A Flutter text field: it takes text set through the accessibility layer only while it has
   * the focus, which a tap gives it, and ignores it otherwise.
   */
  readonly focusToSet?: boolean;
  readonly rect: { x: number; y: number; width: number; height: number };
  readonly children?: readonly View[];
  onClick?(): void;
  /** A long press (`mobile: longClickGesture`). */
  onLongClick?(): void;
  onText?(text: string): void;
  /** A view that scrolls itself: whether it can still scroll that way. */
  onScroll?(direction: "up" | "down"): boolean;
}

export interface Calls {
  readonly selectors: string[];
  readonly typed: { key: string; text: string }[];
  readonly clicks: string[];
  readonly restarts: string[];
  readonly scrolls: string[];
  readonly links: string[];
  /** Views no longer on the screen that were asked if they show: 11 seconds each on a device. */
  readonly askedGone: string[];
  hideKeyboard: number;
}

/**
 * A UiSelector string argument's contents as the UiAutomator2 server reads them
 * (UiExpressionParser.coerceArgToType): only `\"` becomes `"`; every other backslash stays.
 */
function unjava(text: string): string {
  return text.replace(/\\"/g, '"');
}

/**
 * The method calls of a UiSelector chain, split as the server's consumeMethodParameters does: a
 * quote preceded by a backslash does not end a string, whatever comes before that backslash.
 */
function uiCalls(selector: string): { name: string; arg: string }[] {
  const calls: { name: string; arg: string }[] = [];
  let at = "android=new UiSelector()".length;
  while (at < selector.length) {
    const open = selector.indexOf("(", at);
    if (selector[at] !== "." || open < 0) throw new Error(`fake app: cannot read ${selector}`);
    const name = selector.slice(at + 1, open);
    let i = open + 1;
    let inString = false;
    for (; i < selector.length; i++) {
      const c = selector[i];
      if (c === '"' && !(inString && selector[i - 1] === "\\")) inString = !inString;
      else if (c === ")" && !inString) break;
    }
    if (i >= selector.length) throw new Error(`fake app: unclosed call in ${selector}`);
    const raw = selector.slice(open + 1, i).trim();
    calls.push({ name, arg: raw.startsWith('"') ? unjava(raw.slice(1, -1)) : raw });
    at = i + 1;
  }
  return calls;
}

/** A UiSelector pattern (`(?is).*x.*`, Java flags in front) as a whole-text JS RegExp. */
function javaRegex(pattern: string): RegExp {
  const flags = pattern.match(/^\(\?([is]+)\)/);
  const body = flags ? pattern.slice(flags[0].length) : pattern;
  return new RegExp(`^(?:${body})$`, flags?.[1]?.replace(/[^is]/g, "") ?? "");
}

function shownText(view: View): string {
  return view.text ?? (view.className === "android.widget.EditText" ? (view.hint ?? "") : "");
}

function matcher(selector: string): (view: View) => boolean {
  if (selector.startsWith("~")) {
    const id = selector.slice(1);
    return (view) => view.desc === id;
  }
  if (selector.startsWith("android=new UiSelector()")) {
    const calls = uiCalls(selector);
    return (view) =>
      calls.every(({ name, arg }) => {
        const value = arg as string;
        switch (name) {
          case "resourceIdMatches":
            return view.resourceId !== undefined && javaRegex(value).test(view.resourceId);
          case "textMatches":
            return javaRegex(value).test(shownText(view));
          case "descriptionMatches":
            return view.desc !== undefined && javaRegex(value).test(view.desc);
          case "className":
            return view.className === value;
          case "checkable":
            return (view.checkable ?? false) === (value === "true");
          case "clickable":
            return (view.onClick !== undefined) === (value === "true");
          case "scrollable":
            return (view.scrollable ?? false) === (value === "true");
          default:
            throw new Error(`fake app: no UiSelector method ${name}`);
        }
      });
  }
  const xpath = selector.match(/^\/\/\*\[@([\w-]+)(?:="([^"]*)")?\]$/);
  if (xpath) {
    const [, attr, value] = xpath;
    return (view) => {
      const own = (view as unknown as Record<string, unknown>)[
        attr === "class"
          ? "className"
          : attr === "resource-id"
            ? "resourceId"
            : attr === "tooltip-text"
              ? "tooltip"
              : (attr as string)
      ];
      return value === undefined ? own !== undefined : own === value;
    };
  }
  throw new Error(`fake app: cannot read selector ${selector}`);
}

function* walk(views: readonly View[]): Generator<View> {
  for (const view of views) {
    yield view;
    if (view.children) yield* walk(view.children);
  }
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** A phone's screen: how tall it is, and how much of it an open keyboard takes. */
export interface Screen {
  readonly height: number;
  readonly keyboard: number;
  /**
   * The keyboard covers the app, as in one that draws edge to edge: the window does not shrink,
   * and the field that has the focus does not scroll out from under it.
   */
  readonly covers?: boolean;
}

/**
 * A fake session showing whatever `render` returns now. Without `screen`, every view counts as on
 * the screen. With it, the views scroll inside a scroll view as tall as the screen (less an open
 * keyboard, as Android resizes the window), and a view outside it is left out of what the
 * session finds and of the page source, as UiAutomator2 leaves out nodes not visible to the user.
 */
export function fakeApp(
  draw: () => readonly View[],
  options: {
    keyboard?: boolean;
    screen?: Screen;
    /** What a deep link opens. */
    onLink?: (url: string, target: Record<string, unknown>) => void;
    /** A file Android is asked to index, as the photo picker needs. */
    onScan?(path: string): void;
    /** A file `pushFile` puts on the device, its contents in base64. */
    onPush?: (path: string, base64: string) => void;
    /** Other `mobile:` scripts the test answers, by name: `{ backgroundApp: () => … }`. */
    scripts?: Record<string, (args: Record<string, unknown>) => unknown>;
    /** What logcat holds; reading it empties it, as Appium gives each line once. */
    log?: string[];
    /** The app's text in a toast now, if one shows. */
    toast?: () => string | undefined;
    onBack?: () => void;
    /** The device turns; throwing is an app that will not. */
    onRotate?: (orientation: string) => void;
    /** A recording's contents; without it, the device cannot record. */
    video?: string;
    /**
     * As a React Native app: a deep link that reaches the app while it is still starting (just
     * launched, nothing looked at yet) is lost. A link that starts the stopped app is its
     * initial URL, and works.
     */
    linkRace?: boolean;
  } = {},
) {
  const calls: Calls = {
    selectors: [],
    typed: [],
    clicks: [],
    restarts: [],
    scrolls: [],
    links: [],
    askedGone: [],
    hideKeyboard: 0,
  };
  let keyboard = options.keyboard ?? false;
  /** Each view's id: UiAutomator2 gives a view found again the id it had. */
  const ids = new Map<string, string>();
  const idOf = (key: string) => {
    const id = ids.get(key) ?? `el-${ids.size + 1}-${key}`;
    ids.set(key, id);
    return id;
  };
  /** The text field that has the focus, by key. */
  let focused: string | undefined;
  /** Whether the app is stopped, starting (launched, not looked at yet) or running. */
  let app: "stopped" | "starting" | "running" = "running";
  const looked = () => {
    if (app === "starting") app = "running";
  };
  let orientation = "PORTRAIT";
  let scrollY = 0;
  const { screen } = options;
  const viewport = () => (screen ? screen.height - (keyboard ? screen.keyboard : 0) : 0);
  const contentHeight = (views: readonly View[]) =>
    Math.max(0, ...[...walk(views)].map((v) => v.rect.y + v.rect.height));
  const onScreen = (view: View) =>
    !screen ||
    view.scrollable === true ||
    (view.rect.y - scrollY < viewport() && view.rect.y + view.rect.height - scrollY > 0);
  /** What the device reports: views on the screen, where they are on it. */
  const render = (): View[] => {
    const views = draw();
    if (!screen) return [...views];
    const room = screen.covers ? screen.height : viewport();
    const max = Math.max(0, contentHeight(views) - room);
    scrollY = Math.min(scrollY, max);
    const place = (list: readonly View[]): View[] =>
      list.filter(onScreen).map((view) => ({
        ...view,
        rect: { ...view.rect, y: view.rect.y - scrollY },
        ...(view.children && { children: place(view.children) }),
      }));
    const area = {
      key: "scroll",
      className: "android.widget.ScrollView",
      scrollable: true,
      rect: { x: 0, y: 0, width: 720, height: viewport() },
    };
    return [area, ...place(views)];
  };
  const current = (key: string) => {
    for (const view of walk(render())) if (view.key === key) return view;
    return undefined;
  };
  const element = (key: string, selector: string): WebdriverIO.Element => {
    const live = () => {
      const view = current(key);
      if (!view) throw new Error(`stale element ${key}`);
      return view;
    };
    const el = {
      elementId: idOf(key),
      selector,
      async isDisplayed() {
        const view = current(key);
        if (!view) calls.askedGone.push(key);
        return view !== undefined && view.displayed !== false;
      },
      // As UiAutomator2's GetName handler: the content description, not the class.
      async getTagName() {
        return live().desc ?? "";
      },
      async getText() {
        return shownText(live());
      },
      async getAttribute(name: string) {
        const view = live();
        if (name === "checked") return String(view.checked ?? false);
        if (name === "checkable") return String(view.checkable ?? false);
        if (name === "clickable") return String(view.onClick !== undefined);
        if (name === "selected") return "false";
        if (name === "content-desc") return view.desc ?? null;
        if (name === "enabled") return String(view.enabled ?? true);
        if (name === "hint") return view.hint ?? null;
        if (name === "class" || name === "className") return view.className;
        if (name === "focused") return String(focused === key);
        if (name === "showing-hint") {
          return String(view.className === "android.widget.EditText" && !view.text);
        }
        return null;
      },
      async setValue(text: string) {
        const view = live();
        calls.typed.push({ key, text });
        keyboard = true;
        if (view.focusToSet && focused !== key) return;
        view.onText?.(text);
      },
      async addValue(text: string) {
        const view = live();
        calls.typed.push({ key, text: `+${text}` });
        keyboard = true;
        if (view.focusToSet && focused !== key) return;
        view.onText?.(`${view.text ?? ""}${text}`);
      },
      async clearValue() {
        const view = live();
        if (view.focusToSet && focused !== key) return;
        view.onText?.("");
      },
      async click() {
        const view = live();
        if (view.displayed === false) throw new Error(`${key} is off the screen`);
        calls.clicks.push(key);
        if (view.className === "android.widget.EditText") {
          focused = key;
          keyboard = true;
          // As Android with adjustResize: the window shrinks, and the field that has the focus
          // scrolls up into what is left of it.
          const below = view.rect.y + view.rect.height - viewport();
          if (screen && !screen.covers && below > 0) scrollY += below;
        } else {
          focused = undefined;
        }
        view.onClick?.();
      },
      async getLocation() {
        const { x, y } = live().rect;
        return { x, y };
      },
      async getSize() {
        const { width, height } = live().rect;
        return { width, height };
      },
      async scrollIntoView() {},
      async $$(selector: string) {
        calls.selectors.push(selector);
        const test = matcher(selector);
        return [...walk(live().children ?? [])].filter(test).map((v) => element(v.key, selector));
      },
    };
    return el as unknown as WebdriverIO.Element;
  };
  const driver = {
    isAndroid: true,
    isIOS: false,
    capabilities: { platformName: "Android", "appium:appPackage": "dev.spectarum.demo" },
    async $$(selector: string) {
      calls.selectors.push(selector);
      looked();
      // As UiAutomator2: a toast is found by an XPath, and by nothing else.
      if (selector === '//*[@class="android.widget.Toast"]') {
        const text = options.toast?.();
        return text === undefined ? [] : [{ elementId: "toast", getText: async () => text }];
      }
      const test = matcher(selector);
      return [...walk(render())].filter(test).map((view) => element(view.key, selector));
    },
    async getPageSource() {
      looked();
      const xml = (views: readonly View[]): string =>
        views
          .filter((view) => view.displayed !== false)
          .map((view) => {
            const { x, y, width, height } = view.rect;
            return `<${view.className} class="${view.className}" resource-id="${escapeXml(view.resourceId ?? "")}" text="${escapeXml(shownText(view))}" hint="${escapeXml(view.hint ?? "")}" content-desc="${escapeXml(view.desc ?? "")}" clickable="${view.onClick !== undefined}" scrollable="${view.scrollable ?? false}" enabled="${view.enabled ?? true}" bounds="[${x},${y}][${x + width},${y + height}]" displayed="true">${xml(view.children ?? [])}</${view.className}>`;
          })
          .join("");
      return `<?xml version="1.0" encoding="UTF-8"?><hierarchy rotation="0">${xml(render())}</hierarchy>`;
    },
    async takeScreenshot() {
      return Buffer.from("fake png").toString("base64");
    },
    async isKeyboardShown() {
      return keyboard;
    },
    async hideKeyboard() {
      calls.hideKeyboard++;
      keyboard = false;
    },
    async keys(chars: string[]) {
      calls.typed.push({ key: "keys", text: chars.join("") });
    },
    async getOrientation() {
      return orientation;
    },
    async setOrientation(to: string) {
      options.onRotate?.(to);
      orientation = to;
    },
    async back() {
      options.onBack?.();
    },
    async getLogs() {
      return (options.log ?? []).splice(0).map((message) => ({ message }));
    },
    async startRecordingScreen() {
      if (options.video === undefined) throw new Error("this device cannot record");
      calls.restarts.push("record");
    },
    async stopRecordingScreen() {
      calls.restarts.push("stop recording");
      return Buffer.from(options.video ?? "").toString("base64");
    },
    async terminateApp(id: string) {
      calls.restarts.push(`terminate ${id}`);
      app = "stopped";
      focused = undefined;
    },
    async activateApp(id: string) {
      calls.restarts.push(`activate ${id}`);
      app = "starting";
    },
    async execute(
      script: string,
      args: {
        direction?: string;
        percent?: number;
        elementId?: string;
        extras?: readonly (readonly string[])[];
      } = {},
    ) {
      const answer = options.scripts?.[script.replace("mobile: ", "")];
      if (answer) {
        const elementId = args.elementId?.replace(/^el-\d+-/, "");
        return answer({ ...args, ...(elementId !== undefined && { elementId }) });
      }
      if (script === "mobile: deviceInfo") return { locale: "en_US" };
      if (script === "mobile: deepLink") {
        const { url, ...target } = args as { url: string };
        calls.links.push(url);
        if (!options.onLink) throw new Error(`fake app: no activity opens ${url}`);
        const lost = options.linkRace === true && app === "starting";
        app = "running";
        if (!lost) options.onLink(url, target);
        return null;
      }
      if (script === "mobile: longClickGesture") {
        const key = String(args.elementId).replace(/^el-\d+-/, "");
        const view = current(key);
        if (!view?.onLongClick) throw new Error(`fake app: ${key} has no long press`);
        calls.clicks.push(`long ${key}`);
        view.onLongClick();
        return null;
      }
      if (script === "mobile: broadcast" && options.onScan) {
        // The path as the device's shell reads it, out of its quotes.
        const path = args.extras?.find(([, key]) => key === "path")?.[2];
        options.onScan(path?.replace(/^'|'$/g, "").replaceAll("'\\''", "'") ?? "");
        return null;
      }
      if (script !== "mobile: scrollGesture") throw new Error(`fake app: no script ${script}`);
      calls.scrolls.push(args.direction ?? "");
      if (args.elementId !== undefined) {
        const key = args.elementId.replace(/^el-\d+-/, "");
        const view = current(key);
        if (!view?.scrollable) throw new Error(`fake app: ${key} does not scroll`);
        if (view.onScroll) return view.onScroll(args.direction === "down" ? "down" : "up");
      }
      const max = Math.max(0, contentHeight(draw()) - viewport());
      const step = Math.round(viewport() * (args.percent ?? 0.5));
      scrollY = Math.max(0, Math.min(max, scrollY + (args.direction === "down" ? step : -step)));
      // As UiObject2.scroll: whether it can still scroll that way.
      return args.direction === "down" ? scrollY < max : scrollY > 0;
    },
    async deleteSession() {
      calls.restarts.push("delete");
    },
    async pushFile(path: string, base64: string) {
      if (!options.onPush) throw new Error(`fake app: nothing takes ${path}`);
      options.onPush(path, base64);
    },
  };
  return { driver: driver as unknown as WebdriverIO.Browser, calls };
}

/** What the fake signup screen does, and how it was set up. */
export interface SignupOptions {
  /** How each part is found: React Native testIDs (resource ids), or only labels and texts. */
  readonly ids?: boolean;
  /** Ids on the errors only. */
  readonly errorIds?: boolean;
  /** A form that accepts anything: invalid cases must fail. */
  readonly acceptsAll?: boolean;
  /** Each field's error element is always there, empty while there is no error. */
  readonly emptyErrors?: boolean;
  /** A form that shows nothing at all when it rejects a submission. */
  readonly silent?: boolean;
  /** Radio options as React Native's: a checkable view with the text in a child. */
  readonly pressables?: boolean;
}

/**
 * The signup screen of the demo apps: email, password (8 or more), plan Free or Team, company
 * when Team, terms, "Create account", and "Account created" once it is accepted.
 */
export function signupScreen(options: SignupOptions = {}) {
  const ids = options.ids ?? true;
  const errorIds = options.errorIds ?? ids;
  const { silent, emptyErrors, pressables } = options;
  const state = {
    email: "",
    password: "",
    plan: "Free",
    company: "",
    terms: false,
    errors: {} as Record<string, string>,
    done: false,
  };
  const reset = () => {
    Object.assign(state, {
      email: "",
      password: "",
      plan: "Free",
      company: "",
      terms: false,
      errors: {},
      done: false,
    });
  };
  const validate = () => {
    const errors: Record<string, string> = {};
    if (state.email === "") errors.email = "Enter your email";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.email)) errors.email = "Enter a valid email";
    if (state.password.length < 8) errors.password = "Use 8 characters or more";
    if (state.plan === "Team" && state.company === "") errors.company = "Enter your company";
    if (!state.terms) errors.terms = "Accept the terms";
    return options.acceptsAll ? {} : errors;
  };
  let y = 0;
  const row = (height = 60) => {
    const at = { x: 20, y, width: 680, height };
    y += height + 10;
    return at;
  };
  const render = (): View[] => {
    y = 0;
    if (state.done) {
      return [
        {
          key: "success",
          className: "android.widget.TextView",
          text: "Account created",
          resourceId: ids ? "success" : undefined,
          rect: row(),
        },
      ];
    }
    const views: View[] = [];
    const text = (key: string, label: string, field: keyof typeof state) => {
      views.push({
        key: `${key}-label`,
        className: "android.widget.TextView",
        text: label,
        rect: row(30),
      });
      views.push({
        key,
        className: "android.widget.EditText",
        resourceId: ids ? key : undefined,
        text: (state[field] as string) || undefined,
        hint: label,
        rect: row(),
        onText: (value) => {
          (state[field] as string) = value;
        },
      });
      const error = silent ? undefined : state.errors[key];
      if (error || emptyErrors) {
        views.push({
          key: `${key}-error`,
          className: "android.widget.TextView",
          text: error ?? "",
          resourceId: errorIds ? `${key}-error` : undefined,
          // A native view's id as its content description, as the docs show for Android views.
          ...(emptyErrors && { desc: `${key}-error` }),
          rect: row(30),
        });
      }
    };
    text("email", "Email", "email");
    text("password", "Password", "password");
    views.push({
      key: "plan-label",
      className: "android.widget.TextView",
      text: "Plan",
      rect: row(30),
    });
    const options = ["Free", "Team"].map((option): View => {
      const key = `plan-${option.toLowerCase()}`;
      const rect = row();
      const onClick = () => {
        state.plan = option;
      };
      // React Native's radio: a checkable Pressable with its text in a child Text; a tap on the
      // text lands on the Pressable.
      const children = pressables
        ? [
            {
              key: `${key}-text`,
              className: "android.widget.TextView",
              text: option,
              rect,
              onClick,
            },
          ]
        : undefined;
      return {
        key,
        className: pressables ? "android.view.ViewGroup" : "android.widget.RadioButton",
        resourceId: ids ? key : undefined,
        text: pressables ? undefined : option,
        checkable: true,
        checked: state.plan === option,
        rect,
        onClick,
        ...(children && { children }),
      };
    });
    views.push({
      key: "plan",
      className: "android.view.ViewGroup",
      resourceId: ids ? "plan" : undefined,
      rect: { x: 20, y: options[0]?.rect.y ?? 0, width: 680, height: 130 },
      children: options,
    });
    if (state.plan === "Team") text("company", "Company", "company");
    views.push({
      key: "terms",
      className: "android.widget.CheckBox",
      resourceId: ids ? "terms" : undefined,
      desc: "I accept the terms",
      checkable: true,
      checked: state.terms,
      rect: row(),
      onClick: () => {
        state.terms = !state.terms;
      },
    });
    const termsError = state.errors.terms;
    if (termsError) {
      views.push({
        key: "terms-error",
        className: "android.widget.TextView",
        text: termsError,
        resourceId: errorIds ? "terms-error" : undefined,
        rect: row(30),
      });
    }
    views.push({
      key: "submit",
      className: "android.widget.Button",
      resourceId: ids ? "submit" : undefined,
      text: "Create account",
      rect: row(),
      onClick: () => {
        state.errors = validate();
        if (Object.keys(state.errors).length === 0) state.done = true;
      },
    });
    return views;
  };
  return { render, state, reset };
}

/**
 * A signup screen shaped the way Flutter exposes one to UiAutomator2: texts as accessibility
 * labels (content-desc), the email's identifier on a wrapper around its text field, the terms'
 * on a CheckboxListTile wrapper around the checkbox, and errors with no identifier.
 */
export function flutterScreen() {
  const state = {
    email: "",
    password: "",
    terms: false,
    errors: {} as Record<string, string>,
    done: false,
  };
  let y = 0;
  const row = (height = 60) => {
    const at = { x: 20, y, width: 680, height };
    y += height + 10;
    return at;
  };
  const error = (key: string): View[] => {
    const text = state.errors[key];
    return text
      ? [{ key: `${key}-error`, className: "android.view.View", desc: text, rect: row(30) }]
      : [];
  };
  const render = (): View[] => {
    y = 0;
    if (state.done)
      return [
        { key: "done", className: "android.view.View", desc: "Account created", rect: row() },
      ];
    const emailRect = row();
    return [
      {
        key: "email",
        className: "android.view.View",
        resourceId: "email",
        rect: emailRect,
        children: [
          {
            key: "email-input",
            className: "android.widget.EditText",
            focusToSet: true,
            hint: "Email",
            text: state.email || undefined,
            rect: emailRect,
            onText: (value) => {
              state.email = value;
            },
          },
        ],
      },
      ...error("email"),
      { key: "password-label", className: "android.view.View", desc: "Password", rect: row(30) },
      {
        key: "password",
        className: "android.widget.EditText",
        focusToSet: true,
        text: state.password || undefined,
        rect: row(),
        onText: (value) => {
          state.password = value;
        },
      },
      ...error("password"),
      {
        key: "terms",
        className: "android.view.View",
        resourceId: "terms",
        rect: { x: 20, y, width: 680, height: 60 },
        children: [
          {
            key: "terms-box",
            className: "android.widget.CheckBox",
            desc: "I accept the terms",
            checkable: true,
            checked: state.terms,
            rect: row(),
            onClick: () => {
              state.terms = !state.terms;
            },
          },
        ],
      },
      {
        key: "submit",
        className: "android.widget.Button",
        desc: "Create account",
        rect: row(),
        onClick: () => {
          const errors: Record<string, string> = {};
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(state.email)) errors.email = "Enter a valid email";
          if (state.password.length < 8) errors.password = "Use 8 characters or more";
          if (!state.terms) errors.terms = "Accept the terms";
          state.errors = errors;
          if (Object.keys(errors).length === 0) state.done = true;
        },
      },
    ];
  };
  return { render, state };
}

/** A category the fake API holds. */
export interface Category {
  readonly id: number;
  readonly name: string;
}

/**
 * A category form that saves to `store`, as the demo apps' does through the demo API: a name,
 * "Save category", and "Category saved" once saved. An empty name shows "Enter a name"; a name
 * that is taken shows "Name taken", unless `duplicates` lets it save another.
 */
export function categoryScreen(store: Category[], options: { duplicates?: boolean } = {}) {
  const state = { name: "", error: "", done: false };
  const reset = () => Object.assign(state, { name: "", error: "", done: false });
  const render = (): View[] => {
    if (state.done) {
      const rect = { x: 20, y: 0, width: 680, height: 60 };
      return [
        { key: "success", className: "android.widget.TextView", text: "Category saved", rect },
      ];
    }
    return [
      {
        key: "name",
        className: "android.widget.EditText",
        resourceId: "name",
        text: state.name || undefined,
        hint: "Name",
        rect: { x: 20, y: 0, width: 680, height: 60 },
        onText: (value) => {
          state.name = value;
        },
      },
      ...(state.error
        ? [
            {
              key: "name-error",
              className: "android.widget.TextView",
              resourceId: "name-error",
              text: state.error,
              rect: { x: 20, y: 70, width: 680, height: 30 },
            },
          ]
        : []),
      {
        key: "submit",
        className: "android.widget.Button",
        resourceId: "submit",
        text: "Save category",
        rect: { x: 20, y: 110, width: 680, height: 60 },
        onClick: () => {
          if (state.name === "") state.error = "Enter a name";
          else if (!options.duplicates && store.some((c) => c.name === state.name)) {
            state.error = "Name taken";
          } else {
            store.push({ id: store.length + 1, name: state.name });
            state.done = true;
          }
        },
      },
    ];
  };
  return { render, state, reset };
}

/**
 * The edit form of a category in `store`, opened by the deep link `demo://app/categories/<id>/edit`:
 * its name filled in, "Save category", and "Category saved" once saved. With `ignores`, the app
 * shows success without saving, as a broken edit screen would.
 */
export function editScreen(store: Category[], options: { ignores?: boolean } = {}) {
  const state = { id: 0, name: "", error: "", done: false };
  const box = (y: number) => ({ x: 20, y, width: 680, height: 60 });
  const open = (url: string) => {
    const match = /^demo:\/\/app\/categories\/(\d+)\/edit$/.exec(url);
    const row = match && store.find((c) => c.id === Number(match[1]));
    if (!row) throw new Error(`fake app: no category at ${url}`);
    Object.assign(state, { id: row.id, name: row.name, error: "", done: false });
  };
  const render = (): View[] => {
    if (state.id === 0) {
      return [{ key: "home", className: "android.widget.TextView", text: "Home", rect: box(0) }];
    }
    if (state.done) {
      return [
        {
          key: "success",
          className: "android.widget.TextView",
          text: "Category saved",
          rect: box(0),
        },
      ];
    }
    return [
      {
        key: "name",
        className: "android.widget.EditText",
        resourceId: "name",
        text: state.name || undefined,
        hint: "Name",
        rect: box(0),
        onText: (value) => {
          state.name = value;
        },
      },
      ...(state.error
        ? [
            {
              key: "name-error",
              className: "android.widget.TextView",
              resourceId: "name-error",
              text: state.error,
              rect: { ...box(70), height: 30 },
            },
          ]
        : []),
      {
        key: "submit",
        className: "android.widget.Button",
        resourceId: "submit",
        text: "Save category",
        rect: box(110),
        onClick: () => {
          if (state.name === "") {
            state.error = "Enter a name";
            return;
          }
          const row = store.find((c) => c.id === state.id);
          if (row && !options.ignores) Object.assign(row, { name: state.name });
          state.done = true;
        },
      },
    ];
  };
  return {
    render,
    open,
    state,
    reset: () => Object.assign(state, { id: 0, name: "", error: "", done: false }),
  };
}

/**
 * A screen with a country select, as an Android Spinner shows one: the control shows the chosen
 * option (or "Choose a country") in a child text, and a tap opens a list of the options over the
 * screen, which a tap on one closes. "Choose a country" with nothing chosen shows an error.
 * `taps` notes what was tapped; `ids` gives the options `country-<option>` ids.
 */
export function selectScreen(options: { ids?: boolean } = {}) {
  const countries = ["France", "Japan", "Brazil"];
  const state = { country: "", open: false, error: "", done: false, taps: [] as string[] };
  const box = (y: number, height = 60) => ({ x: 20, y, width: 680, height });
  const render = (): View[] => {
    if (state.done) {
      return [{ key: "ok", className: "android.widget.TextView", text: "Saved", rect: box(0) }];
    }
    const views: View[] = [
      { key: "label", className: "android.widget.TextView", text: "Country", rect: box(0, 30) },
      {
        key: "country",
        className: "android.widget.Spinner",
        resourceId: "country",
        rect: box(40),
        onClick: () => {
          state.taps.push("country");
          state.open = true;
        },
        children: [
          {
            key: "country-shown",
            className: "android.widget.TextView",
            text: state.country || "Choose a country",
            rect: box(40),
          },
        ],
      },
      ...(state.error
        ? [
            {
              key: "country-error",
              className: "android.widget.TextView",
              resourceId: "country-error",
              text: state.error,
              rect: box(110, 30),
            },
          ]
        : []),
      {
        key: "submit",
        className: "android.widget.Button",
        resourceId: "submit",
        text: "Save",
        rect: box(150),
        onClick: () => {
          state.error = state.country ? "" : "Choose a country";
          state.done = state.country !== "";
        },
      },
    ];
    if (state.open) {
      // The list drops down over what is below the control, as a Spinner's does.
      views.push({
        key: "list",
        className: "android.widget.ListView",
        rect: box(100, 210),
        children: countries.map((country, i) => ({
          key: `option-${country}`,
          className: "android.widget.CheckedTextView",
          resourceId: options.ids ? `country-${country.toLowerCase()}` : undefined,
          text: country,
          rect: box(100 + i * 70),
          onClick: () => {
            state.taps.push(country);
            state.country = country;
            state.open = false;
          },
        })),
      });
    }
    return views;
  };
  return {
    render,
    state,
    reset: () => Object.assign(state, { country: "", open: false, error: "", done: false }),
  };
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const pad2 = (n: number) => String(n).padStart(2, "0");

/** How the fake date screen's field is filled. */
export interface DateScreenOptions {
  /** What the field is: a date, a time, or a date then a time. */
  readonly kind: "date" | "time" | "datetime";
  /**
   * How it is filled: `text`, a text field with the hint `hint`; `android`, a control that opens
   * Android's date dialog (and, for a time, its time dialog); `flutter`, one that opens Flutter's
   * date dialog; `spinner`, Android's dialogs in spinner mode, a NumberPicker per part.
   */
  readonly mode: "text" | "android" | "flutter" | "spinner";
  /** The text field's hint. */
  readonly hint?: string;
  /** The first and last day the picker lets through (`2024-01-01`), and the app checks. */
  readonly min?: string;
  readonly max?: string;
  /** Android's time dialog with a 24-hour clock. */
  readonly h24?: boolean;
  /** The date the dialogs open on, as Android's open on today. */
  readonly today?: string;
  /**
   * Flutter's dialog as Android before 9 shows it: the toggle's tooltip at the end of its content
   * description, not as its tooltip text.
   */
  readonly oldAndroid?: boolean;
  /** The hint Flutter's text field shows; `""` for none. */
  readonly flutterHint?: string;
}

/**
 * A screen with one field, `when`, labelled "When", and "Save": the value is shown back as the
 * spec writes it (`2024-03-05`, `09:00`), so tests can compare it. The app shows "Too early" or
 * "Too late" outside `min` and `max`, "Enter a date" when empty, and "Saved" once accepted.
 */
export function dateScreen(options: DateScreenOptions) {
  const today = options.today ?? "2026-12-21";
  const [ty = 0, tm = 0, td = 0] = today.split("-").map(Number);
  const state = {
    value: "",
    text: "",
    error: "",
    done: false,
    dialog: "" as "" | "date" | "time" | "flutter" | "flutter-time" | "spin-date" | "spin-time",
    // Android's spinners: what each shows, and text typed but not yet taken (until focus moves).
    spins: {} as Record<string, string>,
    pending: {} as Record<string, string>,
    // Android's date dialog: the month shown, the day chosen, the year list.
    shown: { year: ty, month: tm },
    chosen: { year: ty, month: tm, day: td },
    years: false,
    yearTop: ty - 3,
    // Android's time dialog.
    textMode: false,
    hour: "",
    minute: "",
    pm: false,
    amPmOpen: false,
    // Flutter's date dialog.
    flutterInput: false,
    flutterText: "",
    flutterError: "",
    pickedDate: "",
  };
  const box = (y: number, height = 60, x = 20, width = 680) => ({ x, y, width, height });
  const minY = options.min ? Number(options.min.slice(0, 4)) : 1900;
  const maxY = options.max ? Number(options.max.slice(0, 4)) : 2100;
  const iso = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;
  const inRange = (date: string) =>
    (!options.min || date >= options.min) && (!options.max || date <= options.max);
  const commitDate = (date: string) => {
    if (options.kind === "datetime") {
      state.pickedDate = date;
      if (options.mode === "flutter") openFlutterTime();
      else if (options.mode === "spinner") openSpinTime();
      else {
        state.dialog = "time";
        state.textMode = false;
      }
      return;
    }
    state.value = date;
    state.dialog = "";
  };
  const commitTime = () => {
    let hour = Number(state.hour);
    if (!options.h24) hour = (hour % 12) + (state.pm ? 12 : 0);
    const time = `${pad2(hour)}:${pad2(Number(state.minute))}`;
    state.value = options.kind === "datetime" ? `${state.pickedDate}T${time}` : time;
    state.dialog = "";
  };
  /** Flutter's time dialog opens on its dial, at 9:30 AM. */
  const openFlutterTime = () => {
    Object.assign(state, {
      dialog: "flutter-time",
      textMode: false,
      hour: options.h24 ? "09" : "9",
      minute: "30",
      pm: false,
      flutterError: "",
    });
  };
  const SHORT = MONTHS.map((month) => month.slice(0, 3));
  const openSpinTime = () => {
    state.dialog = "spin-time";
    state.pending = {};
    state.spins = options.h24
      ? { hour: "09", minute: "30" }
      : { hour: "9", minute: "30", amPm: "AM" };
  };
  /** A NumberPicker takes typed text once its field loses focus, if it offers that value. */
  const takeSpins = () => {
    for (const [id, text] of Object.entries(state.pending)) {
      const n = Number(text);
      const ok =
        id === "year"
          ? /^\d{4}$/.test(text) && n >= minY && n <= maxY
          : id === "month"
            ? SHORT.includes(text)
            : id === "day"
              ? /^\d{1,2}$/.test(text) &&
                n >= 1 &&
                n <=
                  new Date(
                    Number(state.spins.year),
                    SHORT.indexOf(state.spins.month ?? "") + 1,
                    0,
                  ).getDate()
              : id === "hour"
                ? /^\d{1,2}$/.test(text) && (options.h24 ? n <= 23 : n >= 1 && n <= 12)
                : id === "minute"
                  ? /^\d{1,2}$/.test(text) && n <= 59
                  : text === "AM" || text === "PM";
      if (ok) {
        state.spins[id] =
          id === "day" || id === "minute" || (id === "hour" && options.h24)
            ? pad2(n)
            : id === "hour"
              ? String(n)
              : text;
      }
    }
    state.pending = {};
    if (state.dialog === "spin-date") {
      // The picker keeps its date between its min and max.
      const date = iso(
        Number(state.spins.year),
        SHORT.indexOf(state.spins.month ?? "") + 1,
        Number(state.spins.day),
      );
      const clamped =
        options.min && date < options.min
          ? options.min
          : options.max && date > options.max
            ? options.max
            : date;
      const [y = "", m = "", d = ""] = clamped.split("-");
      state.spins = { year: y, month: SHORT[Number(m) - 1] ?? "", day: d };
    }
  };
  const spinners = (ids: readonly string[]): View[] =>
    ids.map((id, i) => ({
      key: `spin-${id}`,
      className: "android.widget.NumberPicker",
      resourceId: `android:id/${id}`,
      rect: box(300, 150, 20 + i * 220, 200),
      children: [
        {
          key: `spin-${id}-input`,
          className: "android.widget.EditText",
          resourceId: "android:id/numberpicker_input",
          text: state.pending[id] ?? state.spins[id],
          rect: box(350, 50, 20 + i * 220, 200),
          onText: (text) => {
            takeSpins();
            state.pending[id] = text;
          },
          onClick: () => {
            const typed = state.pending[id];
            takeSpins();
            if (typed !== undefined) state.pending[id] = typed;
          },
        },
      ],
    }));
  const spinOk = (): View => ({
    key: "ok",
    className: "android.widget.Button",
    resourceId: "android:id/button1",
    text: "OK",
    rect: box(720, 60),
    onClick: () => {
      takeSpins();
      if (state.dialog === "spin-date") {
        const { year = "", month = "", day = "" } = state.spins;
        commitDate(iso(Number(year), SHORT.indexOf(month) + 1, Number(day)));
      } else {
        if (!options.h24) state.pm = state.spins.amPm === "PM";
        state.hour = state.spins.hour ?? "";
        state.minute = state.spins.minute ?? "";
        commitTime();
      }
    },
  });
  const open = () => {
    if (options.mode === "spinner") {
      if (options.kind === "time") openSpinTime();
      else {
        state.dialog = "spin-date";
        state.pending = {};
        state.spins = { year: String(ty), month: SHORT[tm - 1] ?? "", day: pad2(td) };
      }
      return;
    }
    if (options.mode === "flutter" && options.kind === "time") {
      openFlutterTime();
      return;
    }
    if (options.mode === "flutter") {
      state.dialog = "flutter";
      state.flutterInput = false;
      state.flutterText = "";
      return;
    }
    state.dialog = options.kind === "time" ? "time" : "date";
    state.years = false;
    state.textMode = false;
    state.shown = { year: state.chosen.year, month: state.chosen.month };
  };
  const androidDate = (): View[] => {
    const views: View[] = [
      {
        key: "header-year",
        className: "android.widget.TextView",
        resourceId: "android:id/date_picker_header_year",
        text: String(state.chosen.year),
        rect: box(300, 40),
        onClick: () => {
          state.years = true;
          state.yearTop = Math.max(minY, Math.min(state.chosen.year - 3, maxY - 6));
        },
      },
    ];
    if (state.years) {
      const shownYears: View[] = [];
      for (let y = state.yearTop; y < state.yearTop + 7 && y <= maxY; y++) {
        shownYears.push({
          key: `year-${y}`,
          className: "android.widget.TextView",
          text: String(y),
          rect: box(350 + (y - state.yearTop) * 50, 50),
          onClick: () => {
            state.chosen = { ...state.chosen, year: y };
            state.shown = { ...state.shown, year: y };
            state.years = false;
          },
        });
      }
      views.push({
        key: "year-list",
        className: "android.widget.ListView",
        resourceId: "android:id/date_picker_year_picker",
        scrollable: true,
        rect: box(350, 350),
        children: shownYears,
        onScroll: (direction) => {
          state.yearTop = Math.max(
            minY,
            Math.min(maxY - 6, state.yearTop + (direction === "down" ? 5 : -5)),
          );
          // Android's year list says it can scroll no further after every scroll.
          return false;
        },
      });
    } else {
      const { year, month } = state.shown;
      const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const first = iso(year, month, 1);
      const last = iso(year, month, days);
      if (!options.min || first > options.min) {
        views.push({
          key: "prev",
          className: "android.widget.ImageButton",
          resourceId: "android:id/prev",
          desc: "Previous month",
          rect: box(350, 50, 20, 50),
          onClick: () => {
            state.shown = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
          },
        });
      }
      if (!options.max || last < options.max) {
        views.push({
          key: "next",
          className: "android.widget.ImageButton",
          resourceId: "android:id/next",
          desc: "Next month",
          rect: box(350, 50, 650, 50),
          onClick: () => {
            state.shown = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
          },
        });
      }
      const cells: View[] = [];
      for (let day = 1; day <= days; day++) {
        const date = iso(year, month, day);
        const chosen =
          state.chosen.year === year && state.chosen.month === month && state.chosen.day === day;
        cells.push({
          key: `day-${date}`,
          className: "android.view.View",
          desc: `${pad2(day)} ${MONTHS[month - 1]} ${year}${chosen ? " selected" : ""}`,
          enabled: inRange(date),
          rect: box(400 + Math.floor((day - 1) / 7) * 50, 50, 20 + ((day - 1) % 7) * 95, 90),
          onClick: () => {
            if (inRange(date)) state.chosen = { year, month, day };
          },
        });
      }
      views.push({
        key: "month",
        className: "android.view.View",
        resourceId: "android:id/month_view",
        rect: box(400, 300),
        children: cells,
      });
    }
    views.push({
      key: "ok",
      className: "android.widget.Button",
      resourceId: "android:id/button1",
      text: "OK",
      rect: box(720, 60),
      onClick: () => {
        const { year, month, day } = state.chosen;
        commitDate(iso(year, month, day));
      },
    });
    return views;
  };
  const androidTime = (): View[] => {
    const views: View[] = [
      {
        key: "toggle",
        className: "android.widget.ImageButton",
        resourceId: "android:id/toggle_mode",
        desc: "Switch to text input mode for the time input.",
        rect: box(700, 50, 20, 50),
        onClick: () => {
          state.textMode = !state.textMode;
        },
      },
    ];
    if (!state.textMode) {
      views.push({
        key: "hours",
        className: "android.widget.TextView",
        resourceId: "android:id/hours",
        text: "12",
        rect: box(300, 80),
      });
    } else {
      views.push(
        {
          key: "input-hour",
          className: "android.widget.EditText",
          resourceId: "android:id/input_hour",
          text: state.hour || undefined,
          rect: box(300, 60, 20, 200),
          onText: (text) => {
            state.hour = text;
          },
        },
        {
          key: "input-minute",
          className: "android.widget.EditText",
          resourceId: "android:id/input_minute",
          text: state.minute || undefined,
          rect: box(300, 60, 240, 200),
          onText: (text) => {
            state.minute = text;
          },
        },
      );
      if (!options.h24) {
        views.push({
          key: "am-pm",
          className: "android.widget.Spinner",
          resourceId: "android:id/am_pm_spinner",
          rect: box(300, 60, 460, 200),
          onClick: () => {
            state.amPmOpen = true;
          },
          children: [
            {
              key: "am-pm-shown",
              className: "android.widget.TextView",
              text: state.pm ? "PM" : "AM",
              rect: box(300, 60, 460, 200),
            },
          ],
        });
        if (state.amPmOpen) {
          views.push({
            key: "am-pm-list",
            className: "android.widget.ListView",
            rect: box(360, 120, 460, 200),
            children: (["AM", "PM"] as const).map((label, i) => ({
              key: `am-pm-${label}`,
              className: "android.widget.CheckedTextView",
              text: label,
              rect: box(360 + i * 60, 60, 460, 200),
              onClick: () => {
                state.pm = label === "PM";
                state.amPmOpen = false;
              },
            })),
          });
        }
      }
    }
    views.push({
      key: "ok",
      className: "android.widget.Button",
      resourceId: "android:id/button1",
      text: "OK",
      rect: box(720, 60),
      onClick: commitTime,
    });
    return views;
  };
  const flutterDate = (): View[] => {
    if (!state.flutterInput) {
      return [
        {
          key: "switch",
          className: "android.widget.Button",
          ...(options.oldAndroid ? { desc: "Switch to input" } : { tooltip: "Switch to input" }),
          rect: box(300, 50, 600, 80),
          onClick: () => {
            state.flutterInput = true;
          },
        },
      ];
    }
    return [
      {
        key: "switch",
        className: "android.widget.Button",
        ...(options.oldAndroid
          ? { desc: "Switch to calendar" }
          : { tooltip: "Switch to calendar" }),
        rect: box(300, 50, 600, 80),
        onClick: () => {
          state.flutterInput = false;
        },
      },
      {
        key: "flutter-input",
        className: "android.widget.EditText",
        focusToSet: true,
        hint: options.flutterHint ?? "Enter Date, mm/dd/yyyy",
        text: state.flutterText || undefined,
        rect: box(360, 60),
        onText: (text) => {
          state.flutterText = text;
        },
      },
      ...(state.flutterError
        ? [
            {
              key: "flutter-error",
              className: "android.view.View",
              desc: state.flutterError,
              rect: box(430, 30),
            },
          ]
        : []),
      {
        key: "flutter-ok",
        className: "android.widget.Button",
        desc: "OK",
        rect: box(720, 60),
        onClick: () => {
          const parts = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(state.flutterText);
          if (!parts) {
            state.flutterError = "Invalid format.";
            return;
          }
          const date = `${parts[3]}-${parts[1]}-${parts[2]}`;
          if (!inRange(date)) {
            state.flutterError = "Out of range.";
            return;
          }
          commitDate(date);
        },
      },
    ];
  };
  const flutterTime = (): View[] => {
    const tip = (text: string) => (options.oldAndroid ? { desc: text } : { tooltip: text });
    const views: View[] = [
      {
        key: "time-switch",
        className: "android.widget.Button",
        ...tip(state.textMode ? "Switch to dial picker mode" : "Switch to text input mode"),
        rect: box(700, 50, 20, 50),
        onClick: () => {
          state.textMode = !state.textMode;
        },
      },
    ];
    if (state.textMode) {
      // Flutter's text fields: their label as Android's hint, their value as the text.
      views.push(
        {
          key: "flutter-hour",
          className: "android.widget.EditText",
          focusToSet: true,
          hint: "Hour",
          text: state.hour || undefined,
          rect: box(300, 60, 20, 200),
          onText: (text) => {
            state.hour = text;
          },
        },
        {
          key: "flutter-minute",
          className: "android.widget.EditText",
          focusToSet: true,
          hint: "Minute",
          text: state.minute || undefined,
          rect: box(300, 60, 240, 200),
          onText: (text) => {
            state.minute = text;
          },
        },
      );
    }
    if (!options.h24) {
      for (const [i, half] of (["AM", "PM"] as const).entries()) {
        views.push({
          key: `flutter-${half}`,
          className: "android.view.View",
          desc: half,
          checkable: true,
          checked: state.pm === (half === "PM"),
          rect: box(380 + i * 60, 50, 460, 200),
          onClick: () => {
            state.pm = half === "PM";
          },
        });
      }
    }
    if (state.flutterError) {
      views.push({
        key: "flutter-time-error",
        className: "android.view.View",
        desc: state.flutterError,
        rect: box(500, 30),
      });
    }
    views.push({
      key: "flutter-time-ok",
      className: "android.widget.Button",
      desc: "OK",
      rect: box(720, 60),
      onClick: () => {
        const hour = Number(state.hour);
        const minute = Number(state.minute);
        const hours = options.h24 ? hour >= 0 && hour <= 23 : hour >= 1 && hour <= 12;
        if (!/^\d{1,2}$/.test(state.hour) || !hours || !(minute >= 0 && minute <= 59)) {
          state.flutterError = "Enter a valid time";
          return;
        }
        commitTime();
      },
    });
    return views;
  };
  const render = (): View[] => {
    if (state.done) {
      return [{ key: "saved", className: "android.widget.TextView", text: "Saved", rect: box(0) }];
    }
    const field: View =
      options.mode === "text"
        ? {
            key: "when",
            className: "android.widget.EditText",
            resourceId: "when",
            hint: options.hint ?? "",
            text: state.text || undefined,
            rect: box(40),
            onText: (text) => {
              state.text = text;
            },
          }
        : {
            key: "when",
            className: "android.widget.TextView",
            resourceId: "when",
            text: state.value || "Choose",
            rect: box(40),
            onClick: open,
          };
    const views: View[] = [
      { key: "label", className: "android.widget.TextView", text: "When", rect: box(0, 30) },
      field,
      ...(state.error
        ? [
            {
              key: "when-error",
              className: "android.widget.TextView",
              resourceId: "when-error",
              text: state.error,
              rect: box(110, 30),
            },
          ]
        : []),
      {
        key: "submit",
        className: "android.widget.Button",
        resourceId: "submit",
        text: "Save",
        rect: box(150),
        onClick: () => {
          const typed = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(state.text);
          const value =
            options.mode !== "text"
              ? state.value
              : typed && options.hint === "dd/mm/yyyy"
                ? `${typed[3]}-${typed[2]}-${typed[1]}`
                : state.text;
          const day = options.kind === "time" ? "" : value.slice(0, 10);
          state.error =
            value === ""
              ? "Enter a date"
              : options.min && day && day < options.min
                ? "Too early"
                : options.max && day && day > options.max
                  ? "Too late"
                  : "";
          state.done = state.error === "";
        },
      },
    ];
    if (state.dialog === "date") views.push(...androidDate());
    if (state.dialog === "time") views.push(...androidTime());
    if (state.dialog === "flutter") views.push(...flutterDate());
    if (state.dialog === "flutter-time") views.push(...flutterTime());
    if (state.dialog === "spin-date") views.push(...spinners(["month", "day", "year"]), spinOk());
    if (state.dialog === "spin-time") {
      views.push(
        ...spinners(options.h24 ? ["hour", "minute"] : ["hour", "minute", "amPm"]),
        spinOk(),
      );
    }
    return views;
  };
  const initial = structuredClone(state);
  return { render, state, reset: () => Object.assign(state, structuredClone(initial)) };
}

/**
 * A screen with a multiselect, "Alerts": Email, SMS and Push as checkboxes on the screen, or,
 * with `dialog`, a control that opens them as a checkable list with an OK button, as Android's
 * multi-choice AlertDialog shows them. Nothing ticked shows "Choose at least one".
 */
export function multiScreen(options: { dialog?: boolean; ids?: boolean } = {}) {
  const alerts = ["Email", "SMS", "Push"];
  const state = { chosen: [] as string[], open: false, error: "", done: false };
  const box = (y: number, height = 60) => ({ x: 20, y, width: 680, height });
  const optionViews = (y: number): View[] =>
    alerts.map((alert, i) => ({
      key: `alert-${alert}`,
      className: options.dialog ? "android.widget.CheckedTextView" : "android.widget.CheckBox",
      resourceId: options.ids ? `alerts-${alert.toLowerCase()}` : undefined,
      text: alert,
      checkable: true,
      checked: state.chosen.includes(alert),
      rect: box(y + i * 60),
      onClick: () => {
        state.chosen = state.chosen.includes(alert)
          ? state.chosen.filter((a) => a !== alert)
          : [...state.chosen, alert];
      },
    }));
  const render = (): View[] => {
    if (state.done) {
      return [{ key: "ok", className: "android.widget.TextView", text: "Saved", rect: box(0) }];
    }
    const views: View[] = [
      { key: "label", className: "android.widget.TextView", text: "Alerts", rect: box(0, 30) },
    ];
    if (options.dialog) {
      views.push({
        key: "alerts",
        className: "android.widget.Button",
        resourceId: "alerts",
        text: state.chosen.join(", ") || "Choose alerts",
        rect: box(40),
        onClick: () => {
          state.open = true;
        },
      });
    } else {
      views.push({
        key: "alerts",
        className: "android.widget.LinearLayout",
        resourceId: "alerts",
        rect: box(40, 180),
        children: optionViews(40),
      });
    }
    if (state.error) {
      views.push({
        key: "alerts-error",
        className: "android.widget.TextView",
        resourceId: "alerts-error",
        text: state.error,
        rect: box(230, 30),
      });
    }
    views.push({
      key: "submit",
      className: "android.widget.Button",
      resourceId: "submit",
      text: "Save",
      rect: box(270),
      onClick: () => {
        state.error = state.chosen.length > 0 ? "" : "Choose at least one";
        state.done = state.error === "";
      },
    });
    if (state.open) {
      views.push(...optionViews(400), {
        key: "dialog-ok",
        className: "android.widget.Button",
        resourceId: "android:id/button1",
        text: "OK",
        rect: box(600),
        onClick: () => {
          state.open = false;
        },
      });
    }
    return views;
  };
  return { render, state };
}

/**
 * A screen with a file field, "Avatar": a button that opens the system's file picker on its
 * Recent screen, empty; "Show roots" lists the places, and "Downloads" lists the files pushed
 * to /sdcard/Download whose extension `accept` allows (`greys` lists the others too, disabled).
 * `unlisted` lists no file at all, as before Android has indexed them, and `noPicker` opens no
 * picker. Tapping a file picks it; with
 * `multiple`, a long press starts a selection that "Select" ends. The app shows "Choose a file"
 * with none, "Too big" over `maxSize` bytes, and "Saved" once accepted.
 */
export function fileScreen(
  options: {
    accept?: string[];
    multiple?: boolean;
    maxSize?: number;
    greys?: boolean;
    unlisted?: boolean;
    noPicker?: boolean;
    /** Pictures in a grid, each described by its name, size and time, as Android shows them. */
    grid?: boolean;
  } = {},
) {
  const state = {
    device: {} as Record<string, number>,
    picker: "" as "" | "recent" | "roots" | "downloads",
    selecting: [] as string[],
    picked: [] as string[],
    error: "",
    done: false,
  };
  const box = (y: number, height = 60) => ({ x: 20, y, width: 680, height });
  const onPush = (path: string, base64: string) => {
    state.device[path] = Buffer.from(base64, "base64").length;
  };
  const allowed = (name: string) =>
    !options.accept || options.accept.some((ext) => name.endsWith(ext));
  const offered = () =>
    Object.keys(options.unlisted ? {} : state.device)
      .filter((path) => path.startsWith("/sdcard/Download/"))
      .map((path) => path.slice("/sdcard/Download/".length))
      .filter((name) => options.greys || allowed(name));
  const render = (): View[] => {
    if (state.done) {
      return [{ key: "ok", className: "android.widget.TextView", text: "Saved", rect: box(0) }];
    }
    if (state.picker !== "") {
      const views: View[] = [
        {
          key: "roots",
          className: "android.widget.ImageButton",
          desc: "Show roots",
          rect: box(0, 50),
          onClick: () => {
            state.picker = "roots";
          },
        },
      ];
      if (state.picker === "roots") {
        views.push({
          key: "root-downloads",
          className: "android.widget.TextView",
          text: "Downloads",
          rect: box(100),
          onClick: () => {
            state.picker = "downloads";
          },
        });
      }
      if (state.picker === "downloads") {
        for (const [i, name] of offered().entries()) {
          views.push({
            key: `file-${name}`,
            className: "android.widget.TextView",
            ...(options.grid ? { desc: `${name}, 70 B, 1:31 AM` } : { text: name }),
            enabled: allowed(name),
            rect: box(100 + i * 70),
            onClick: () => {
              if (!allowed(name)) return;
              if (state.selecting.length > 0) {
                if (!state.selecting.includes(name)) state.selecting.push(name);
                return;
              }
              state.picked = [name];
              state.picker = "";
            },
            onLongClick: () => {
              if (options.multiple) state.selecting = [name];
            },
          });
        }
        if (state.selecting.length > 0) {
          views.push({
            key: "select",
            className: "android.widget.Button",
            text: "Select",
            rect: box(600),
            onClick: () => {
              state.picked = [...state.selecting];
              state.selecting = [];
              state.picker = "";
            },
          });
        }
      }
      return views;
    }
    const views: View[] = [
      { key: "label", className: "android.widget.TextView", text: "Avatar", rect: box(0, 30) },
      {
        key: "avatar",
        className: "android.widget.Button",
        resourceId: "avatar",
        text: state.picked.join(", ") || "Choose a file",
        rect: box(40),
        onClick: () => {
          if (!options.noPicker) state.picker = "recent";
        },
      },
    ];
    if (state.error) {
      views.push({
        key: "avatar-error",
        className: "android.widget.TextView",
        resourceId: "avatar-error",
        text: state.error,
        rect: box(110, 30),
      });
    }
    views.push({
      key: "submit",
      className: "android.widget.Button",
      resourceId: "submit",
      text: "Save",
      rect: box(150),
      onClick: () => {
        const big = state.picked.some(
          (name) =>
            options.maxSize !== undefined &&
            (state.device[`/sdcard/Download/${name}`] ?? 0) > options.maxSize,
        );
        state.error = state.picked.length === 0 ? "Choose a file" : big ? "Too big" : "";
        state.done = state.error === "";
      },
    });
    return views;
  };
  return { render, state, onPush };
}

/** A row of the list screen's store. */
export interface Row {
  readonly id: number;
  readonly name: string;
  readonly status: string;
}

/**
 * A list of `store`, as the demo app shows its categories: a search box, a status filter, a row per
 * record (`row-<id>`, with its `name` and `status`, and a Delete button that asks first), and the
 * record's detail screen behind each row. `faults` breaks one thing at a time.
 */
export function listScreen(
  store: Row[],
  faults: {
    noIds?: boolean;
    searchesNothing?: boolean;
    filtersNothing?: boolean;
    wrongStatus?: boolean;
    deletesOnlyRow?: boolean;
    /** The row goes at once, the record a moment later, as when the request is under way. */
    deletesLate?: boolean;
    cancelDeletes?: boolean;
    rowsDead?: boolean;
    swipe?: "left" | "right" | "long-press";
    /**
     * As React Native lays a row out: the row's texts are its siblings in the page source, inside
     * its bounds, not its children.
     */
    flat?: boolean;
  } = {},
) {
  const fresh = {
    term: "",
    status: "",
    asking: 0,
    open: 0,
    swiped: 0,
    hidden: [] as number[],
    options: false,
  };
  const state = { ...fresh };
  const reset = () => Object.assign(state, fresh, { hidden: [] });
  const text = (key: string, at: number, value: string, resourceId?: string): View => ({
    key,
    className: "android.widget.TextView",
    text: value,
    ...(resourceId && { resourceId }),
    rect: { x: 40, y: at, width: 300, height: 30 },
  });
  const button = (key: string, label: string, at: number, onClick: () => void): View => ({
    key,
    className: "android.widget.Button",
    text: label,
    rect: { x: 500, y: at, width: 180, height: 60 },
    onClick,
  });
  const remove = (id: number, keep: boolean) => {
    state.hidden.push(id);
    const drop = () => {
      const at = store.findIndex((row) => row.id === id);
      if (at >= 0) store.splice(at, 1);
    };
    if (faults.deletesLate) setTimeout(drop, 300);
    else if (!keep) drop();
  };
  const render = (): View[] => {
    if (state.asking) {
      const id = state.asking;
      return [
        { ...text("alert", 300, "Delete this category?"), resourceId: "android:id/alertTitle" },
        button("cancel", "Cancel", 400, () => {
          if (faults.cancelDeletes) remove(id, false);
          state.asking = 0;
        }),
        button("confirm", "DELETE", 480, () => {
          remove(id, faults.deletesOnlyRow === true);
          state.asking = 0;
        }),
      ];
    }
    const opened = store.find((row) => row.id === state.open);
    if (opened) {
      return [
        text("title", 0, opened.name, "name"),
        text("label", 100, "Status"),
        { ...text("value", 100, opened.status), rect: { x: 400, y: 100, width: 200, height: 30 } },
      ];
    }
    const rows = store.filter(
      (row) =>
        !state.hidden.includes(row.id) &&
        (faults.searchesNothing ||
          `${row.name}\n${row.status}`.toLowerCase().includes(state.term.toLowerCase())) &&
        (faults.filtersNothing || state.status === "" || row.status === state.status),
    );
    const views: View[] = [
      {
        key: "search",
        className: "android.widget.EditText",
        resourceId: "search",
        text: state.term || undefined,
        hint: "Search",
        rect: { x: 20, y: 0, width: 400, height: 60 },
        onClick: () => {},
        onText: (term) => {
          state.term = term;
        },
      },
      {
        key: "filter",
        className: "android.widget.Button",
        resourceId: "status-filter",
        text: state.status || "Any status",
        rect: { x: 440, y: 0, width: 240, height: 60 },
        onClick: () => {
          state.options = !state.options;
        },
      },
    ];
    if (state.options) {
      for (const [i, status] of ["Active", "Archived"].entries()) {
        views.push(
          button(`option-${status}`, status, 70 + i * 60, () => {
            state.status = status;
            state.options = false;
          }),
        );
      }
      return views;
    }
    if (rows.length === 0) views.push(text("empty", 100, "No categories found"));
    for (const [i, row] of rows.entries()) {
      const y = 100 + i * 100;
      const asks = () => {
        state.asking = row.id;
      };
      const texts = [
        text(`name-${row.id}`, y + 5, row.name, "name"),
        text(`status-${row.id}`, y + 45, faults.wrongStatus ? "Unknown" : row.status, "status"),
        ...(faults.swipe ? [] : [button(`delete-${row.id}`, "Delete", y + 10, asks)]),
      ];
      views.push({
        key: `row-${row.id}`,
        className: "android.view.ViewGroup",
        ...(!faults.noIds && { resourceId: `row-${row.id}` }),
        rect: { x: 20, y, width: 680, height: 90 },
        onClick: () => {
          if (!faults.rowsDead) state.open = row.id;
        },
        children: faults.flat ? [] : texts,
      });
      if (faults.flat) views.push(...texts);
      if (state.swiped === row.id) views.push(button("swiped-delete", "Delete", y + 10, asks));
    }
    return views;
  };
  const swipeGesture = ({ elementId, direction }: Record<string, unknown>) => {
    if (direction === faults.swipe) state.swiped = Number(String(elementId).replace("row-", ""));
  };
  /** As React Native: a press counts as long after 500 ms, which Appium's own default misses. */
  const longClickGesture = ({ elementId, duration }: Record<string, unknown>) => {
    if (faults.swipe !== "long-press" || Number(duration ?? 450) < 500) return;
    state.swiped = Number(String(elementId).replace("row-", ""));
  };
  return { render, reset, state, swipeGesture, longClickGesture };
}
