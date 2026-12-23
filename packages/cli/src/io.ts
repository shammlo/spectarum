/** Where a command reads from and writes to, so tests can run one without a process. */
export interface Io {
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  readonly color: boolean;
  /** Asks the user a question. Left out where there is no one to answer: CI, a pipe. */
  readonly ask?: (question: string) => Promise<string>;
  /** Runs a command in a folder, and says if it succeeded. Tests give their own. */
  readonly run?: (command: readonly string[], cwd: string) => Promise<boolean>;
}

/** A mistake the user can fix: its message is shown alone, without a stack. */
export class CliError extends Error {
  override readonly name = "CliError";
  constructor(
    message: string,
    /** 2 for a wrong command line, 1 for anything else. */
    readonly exitCode: 1 | 2 = 1,
  ) {
    super(message);
  }
}

export interface Paint {
  readonly bold: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly green: (text: string) => string;
  readonly red: (text: string) => string;
  readonly yellow: (text: string) => string;
}

export function painter(color: boolean): Paint {
  const wrap = (open: number, close: number) => (text: string) =>
    color ? `\u001b[${open}m${text}\u001b[${close}m` : text;
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    green: wrap(32, 39),
    red: wrap(31, 39),
    yellow: wrap(33, 39),
  };
}

/** "1 case", "2 cases". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** An error's message, whatever was thrown. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Why a request got no answer: `fetch failed` says little, the error behind it says it all. */
export function causeOf(error: unknown): string {
  // A timeout's own message says how long it waited.
  if (error instanceof Error && "timedOut" in error && error.timedOut) return firstLine(error);
  let deepest = error;
  while (deepest instanceof Error && deepest.cause !== undefined) deepest = deepest.cause;
  // Trying IPv6, then IPv4, gives one error for each, and none of its own.
  if (deepest instanceof AggregateError && deepest.errors.length > 0) deepest = deepest.errors[0];
  return firstLine(deepest);
}

/** An error's first line: what a one-line check shows. */
export function firstLine(error: unknown): string {
  return (
    messageOf(error)
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim() ?? "unknown error"
  );
}
