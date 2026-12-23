#!/usr/bin/env node
import { createInterface } from "node:readline/promises";
import { main } from "./main.js";

// `spectarum list | head` closes the pipe early: there is no one left to write to.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") throw error;
  process.exit();
});

process.exitCode = await main(process.argv.slice(2), {
  cwd: process.cwd(),
  env: process.env,
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  color: useColor(),
  ...(process.stdin.isTTY && process.stdout.isTTY && { ask }),
});

/** One question at a time; Ctrl-C and Ctrl-D end the command. */
async function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let answered = false;
  terminal.on("close", () => {
    if (!answered) process.exit(130);
  });
  const answer = await terminal.question(question);
  answered = true;
  terminal.close();
  return answer;
}

/** Colours on a terminal, unless `NO_COLOR` says not to; `FORCE_COLOR` turns them on anywhere. */
function useColor(): boolean {
  if (process.env.NO_COLOR) return false;
  if (process.env.FORCE_COLOR) return process.env.FORCE_COLOR !== "0";
  return process.stdout.isTTY === true;
}
