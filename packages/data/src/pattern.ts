import type { Random } from "./random.js";

/** A pattern uses a feature strings cannot be generated from (backreferences, for example). */
export class PatternError extends Error {
  /** Always `"PatternError"`. */
  override readonly name = "PatternError";
}

type Node =
  | { readonly kind: "seq"; readonly items: readonly Node[] }
  | { readonly kind: "alt"; readonly options: readonly Node[] }
  | { readonly kind: "chars"; readonly chars: string }
  | { readonly kind: "repeat"; readonly node: Node; readonly min: number; readonly max: number };

const EMPTY: Node = { kind: "seq", items: [] };
/** How far past its minimum an open quantifier (`*`, `+`, `{2,}`) may go. */
const OPEN_REPEAT = 6;

const range = (from: number, to: number): string =>
  String.fromCharCode(...Array.from({ length: to - from + 1 }, (_, i) => from + i));
const PRINTABLE = range(32, 126);
const DIGITS = range(48, 57);
const WORD = `${range(65, 90)}${range(97, 122)}${DIGITS}_`;
const SPACE = " ";
const except = (chars: string): string => [...PRINTABLE].filter((c) => !chars.includes(c)).join("");

/**
 * Compiles a JSON Schema `pattern` (ECMAScript syntax) into a generator of matching strings.
 * Lookarounds and word boundaries are skipped while generating; `matches` is the real check.
 */
export function patternGenerator(source: string): {
  generate(random: Random): string;
  matches(value: string): boolean;
} {
  const tree = new Parser(source).parse();
  const regex = compile(source);
  return {
    generate: (random) => emit(tree, random),
    matches: (value) => regex.test(value),
  };
}

function compile(source: string): RegExp {
  try {
    return new RegExp(source, "u");
  } catch {
    return new RegExp(source);
  }
}

function emit(node: Node, random: Random): string {
  switch (node.kind) {
    case "seq":
      return node.items.map((item) => emit(item, random)).join("");
    case "alt":
      return emit(random.pick(node.options), random);
    case "chars":
      return random.pick([...node.chars]);
    case "repeat": {
      const count = random.int(node.min, node.max);
      let text = "";
      for (let i = 0; i < count; i++) text += emit(node.node, random);
      return text;
    }
  }
}

class Parser {
  private index = 0;

  constructor(private readonly source: string) {}

  parse(): Node {
    const node = this.alternation();
    if (this.index < this.source.length) this.fail(`unexpected "${this.peek()}"`);
    return node;
  }

  private alternation(): Node {
    const options = [this.sequence()];
    while (this.peek() === "|") {
      this.index++;
      options.push(this.sequence());
    }
    return options.length === 1 ? (options[0] as Node) : { kind: "alt", options };
  }

  private sequence(): Node {
    const items: Node[] = [];
    while (this.index < this.source.length && this.peek() !== "|" && this.peek() !== ")") {
      const atom = this.atom();
      items.push(this.quantified(atom));
    }
    return { kind: "seq", items };
  }

  private atom(): Node {
    const char = this.take();
    switch (char) {
      case "^":
      case "$":
        return EMPTY;
      case ".":
        return { kind: "chars", chars: PRINTABLE };
      case "[":
        return this.charClass();
      case "(":
        return this.group();
      case "\\":
        return this.escape(false);
      case "*":
      case "+":
      case "?":
        return this.fail(`nothing to repeat before "${char}"`);
      default:
        return { kind: "chars", chars: char };
    }
  }

  private group(): Node {
    let lookaround = false;
    if (this.peek() === "?") {
      this.index++;
      const kind = this.take();
      if (kind === "=" || kind === "!") lookaround = true;
      else if (kind === "<" && (this.peek() === "=" || this.peek() === "!")) {
        this.index++;
        lookaround = true;
      } else if (kind === "<") {
        while (this.index < this.source.length && this.take() !== ">");
      } else if (kind !== ":") this.fail(`unsupported group "(?${kind}"`);
    }
    const inner = this.alternation();
    if (this.take() !== ")") this.fail("unclosed group");
    return lookaround ? EMPTY : inner;
  }

  private quantified(atom: Node): Node {
    let min: number;
    let max: number;
    const char = this.peek();
    if (char === "*") [min, max] = [0, OPEN_REPEAT];
    else if (char === "+") [min, max] = [1, 1 + OPEN_REPEAT];
    else if (char === "?") [min, max] = [0, 1];
    else if (char === "{") {
      const match = /^\{(\d+)(,(\d*))?\}/.exec(this.source.slice(this.index));
      if (!match) return atom; // a literal "{"
      min = Number(match[1]);
      max = match[2] === undefined ? min : match[3] ? Number(match[3]) : min + OPEN_REPEAT;
      this.index += match[0].length - 1;
    } else return atom;
    this.index++;
    if (this.peek() === "?") this.index++; // lazy: the same strings match
    return { kind: "repeat", node: atom, min, max };
  }

  private charClass(): Node {
    const negated = this.peek() === "^";
    if (negated) this.index++;
    let chars = "";
    let first = true;
    while (first || this.peek() !== "]") {
      first = false;
      if (this.index >= this.source.length) this.fail("unclosed character class");
      const start = this.classAtom();
      if (this.peek() === "-" && this.source[this.index + 1] !== "]" && start.length === 1) {
        this.index++;
        const end = this.classAtom();
        if (end.length !== 1) this.fail("a range must end on one character");
        const [from, to] = [start.charCodeAt(0), end.charCodeAt(0)];
        if (to < from) this.fail(`range "${start}-${end}" is out of order`);
        chars += range(from, to);
      } else chars += start;
    }
    this.index++;
    const set = negated ? except(chars) : [...new Set(chars)].join("");
    if (set.length === 0) this.fail("character class matches nothing");
    return { kind: "chars", chars: set };
  }

  private classAtom(): string {
    const char = this.take();
    if (char !== "\\") return char;
    const node = this.escape(true);
    return node.kind === "chars" ? node.chars : "";
  }

  private escape(inClass: boolean): Node {
    const char = this.take();
    const chars = (value: string): Node => ({ kind: "chars", chars: value });
    switch (char) {
      case "d":
        return chars(DIGITS);
      case "D":
        return chars(except(DIGITS));
      case "w":
        return chars(WORD);
      case "W":
        return chars(except(WORD));
      case "s":
        return chars(SPACE);
      case "S":
        return chars(except(" \t\n\r\f\v"));
      case "t":
        return chars("\t");
      case "n":
        return chars("\n");
      case "r":
        return chars("\r");
      case "f":
        return chars("\f");
      case "v":
        return chars("\v");
      case "0":
        return chars("\0");
      case "b":
        return inClass ? chars("\b") : EMPTY;
      case "B":
        return EMPTY;
      case "x":
        return chars(String.fromCharCode(this.hex(2)));
      case "u": {
        if (this.peek() === "{") {
          const end = this.source.indexOf("}", this.index);
          const code = Number.parseInt(this.source.slice(this.index + 1, end), 16);
          this.index = end + 1;
          return chars(String.fromCodePoint(code));
        }
        return chars(String.fromCharCode(this.hex(4)));
      }
      case "p":
      case "P":
        return this.fail("Unicode property escapes are not supported");
      default:
        if (/[1-9]/.test(char) || char === "k")
          return this.fail("backreferences are not supported");
        return chars(char);
    }
  }

  private hex(length: number): number {
    const text = this.source.slice(this.index, this.index + length);
    if (!/^[0-9a-f]+$/i.test(text) || text.length !== length) this.fail("invalid hex escape");
    this.index += length;
    return Number.parseInt(text, 16);
  }

  private peek(): string | undefined {
    return this.source[this.index];
  }

  private take(): string {
    const char = this.source[this.index];
    if (char === undefined) this.fail("unexpected end");
    this.index++;
    return char as string;
  }

  private fail(reason: string): never {
    throw new PatternError(`Cannot generate from /${this.source}/: ${reason}.`);
  }
}
