import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { suite, testCase } from "@spectarum/core";
import { register } from "../src/index.js";

// Workers are processes: the run's main process (their parent) names the file they share.
const LOG = join(tmpdir(), `spectarum-serial-${process.ppid}.log`);
const mark = (step: string) => appendFileSync(LOG, `${test.info().workerIndex} ${step}\n`);
const pause = () => new Promise((done) => setTimeout(done, 200));

// Under fullyParallel, these three would spread over workers; `serial` keeps them in one, in order.
register([
  suite(
    "Serial",
    [
      testCase("first", async () => {
        writeFileSync(LOG, "");
        mark("first start");
        await pause();
        mark("first end");
      }),
      testCase("second", async () => {
        mark("second start");
        await pause();
        mark("second end");
      }),
      testCase("checks the order", () => {
        const lines = readFileSync(LOG, "utf8").trim().split("\n");
        const worker = String(test.info().workerIndex);
        expect(lines).toEqual(
          ["first start", "first end", "second start", "second end"].map((s) => `${worker} ${s}`),
        );
      }),
    ],
    // needs page: runs without an API configured.
    { serial: true, needs: ["page"] },
  ),
]);
