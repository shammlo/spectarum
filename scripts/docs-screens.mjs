// Takes the screenshots in docs/assets/screens from the demo web app, so they can be taken again
// when the app changes:
//
//   pnpm docs:screens
//
// CHROMIUM_PATH names a browser to use instead of Playwright's own.
//
// - signup.png: the signup form after an empty submit, beside its spec in web/forms.
// - staff-table.png: the staff table with the parts the table suite tests numbered.
// - report-failure.png: a failed test in the Playwright HTML report. It comes from a spec that
//   disagrees with the app (birthday from 1950 when the app accepts 1900), written for the run
//   and removed after it.
// - signup-run.mp4: the demo's signup suite running, two of its tests slowed down: a valid
//   form submitted, and the form refused without an email. Joined with ffmpeg, which must be on
//   the PATH.
// - ../social.png: the preview shown when a docs link is shared (docs.json seo.metatags), drawn
//   from the wordmark. It looks best with the Inter font installed.
//
// Each image is taken at twice the pixel density. The demo has no dark style, so there is one
// image for both.

import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEMO_USERS } from "../examples/demo-api/src/credentials.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const web = join(root, "examples/demo-web");
const out = join(root, "docs/assets/screens");
// Playwright is the demo's: the repository root does not depend on it.
const { chromium } = await import(
  pathToFileURL(join(web, "node_modules/@playwright/test/index.mjs")).href
);
const port = 4180;
const base = `http://127.0.0.1:${port}`;

// Its own process group, so stopping it stops the server pnpm starts too.
const server = spawn("pnpm", ["start"], {
  cwd: web,
  env: { ...process.env, PORT: String(port) },
  detached: true,
  stdio: "ignore",
});

try {
  await waitFor(`${base}/health`);
  mkdirSync(out, { recursive: true });
  const token = await signIn();
  await addStaff(token);
  const report = failingReport();
  recordRun();

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext({
    viewport: { width: 1120, height: 800 },
    deviceScaleFactor: 2,
  });
  await context.addInitScript((value) => {
    sessionStorage.setItem("spectarum-demo-token", value);
  }, token);
  const page = await context.newPage();

  // Part filled in, with Team picked so the conditional Company field shows.
  await page.goto(`${base}/app/signup`);
  await page.getByLabel("Email").fill("grace@example.com");
  await page.getByLabel("Password").fill("correct-horse");
  await page.getByLabel("Team").check();
  await page.getByLabel("Company").waitFor();
  await shoot(page, "main", "signup.png");

  await page.goto(`${base}/app/staff`);
  await page.getByRole("table").waitFor();
  await page.evaluate(numberParts);
  await shoot(page, "main", "staff-table.png");

  await page.goto(`file://${join(report, "index.html")}`);
  await page
    .getByText(/rejects birthday of/)
    .first()
    .click();
  await page.getByText(/Error/).first().waitFor();
  // Wide enough for the error's first line; cut before the stack, whose paths are this machine's.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({
    path: join(out, "report-failure.png"),
    clip: { x: 140, y: 0, width: 1000, height: 660 },
  });
  await socialCard(browser);
  await browser.close();
  if (!process.env.KEEP_REPORT) rmSync(report, { recursive: true, force: true });
  console.log(`Screenshots written to ${out}`);
} finally {
  try {
    process.kill(-server.pid);
  } catch {
    // It has stopped already.
  }
}

/** A screenshot of an element with a margin around it, so badges at its edges show whole. */
async function shoot(page, selector, name) {
  const box = await page.locator(selector).boundingBox();
  const margin = 24;
  await page.screenshot({
    path: join(out, name),
    fullPage: true,
    clip: {
      x: Math.max(0, box.x - margin),
      y: Math.max(0, box.y - margin),
      width: box.width + 2 * margin,
      height: box.height + 2 * margin,
    },
  });
}

async function waitFor(url) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${url} did not answer`);
}

async function signIn() {
  const { email, password } = DEMO_USERS.admin;
  const response = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  return (await response.json()).access_token;
}

/** Enough members for a few rows; the server keeps them in memory, so each run starts afresh. */
async function addStaff(token) {
  const names = [
    "Grace Hopper",
    "Alan Turing",
    "Katherine Johnson",
    "Linus Pauling",
    "Mary Somerville",
  ];
  for (const [index, name] of names.entries()) {
    await fetch(`${base}/api/v1/staff`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name,
        email: `${name.split(" ")[0].toLowerCase()}@example.com`,
        role_id: 1 + (index % 2),
        password: "correct-horse-battery",
      }),
    });
  }
}

/** Runs in the page: puts a numbered badge on each part the table suite finds. */
function numberParts() {
  const parts = [
    "#search",
    "#status-filter",
    "#role-filter",
    "#add",
    'th[data-sort="name"] button',
    "tbody tr:first-child td:last-child",
    ".pager",
  ];
  parts.forEach((selector, index) => {
    const target = document.querySelector(selector);
    if (!target) return;
    const box = target.getBoundingClientRect();
    const badge = document.createElement("span");
    badge.textContent = String(index + 1);
    Object.assign(badge.style, {
      position: "absolute",
      left: `${box.left + window.scrollX - 22}px`,
      top: `${box.top + window.scrollY - 8}px`,
      width: "20px",
      height: "20px",
      borderRadius: "50%",
      background: "#3d3df5",
      color: "#fff",
      font: "600 12px/20px system-ui, sans-serif",
      textAlign: "center",
      zIndex: "10",
    });
    document.body.append(badge);
  });
}

/** The 1200x630 image a link to the docs shows when shared. */
async function socialCard(browser) {
  const wordmark = readFileSync(join(root, "docs/assets/wordmark.svg"), "utf8");
  const lines = [
    "categories › create › creates a record",
    "categories › create › rejects blank name",
    "signup form › submits a valid form",
    "signup form › rejects missing email",
    "staff table › searches by name",
    "staff table › moves between pages",
  ];
  // At its own size: sites that show it scale it themselves.
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<!doctype html>
<style>
  body { margin: 0; width: 1200px; height: 630px; box-sizing: border-box; padding: 64px 72px;
    background: #f4f5fa; font-family: Inter, system-ui, sans-serif; color: #1f2030;
    display: flex; flex-direction: column; justify-content: space-between; }
  .wordmark svg { width: 300px; height: auto; display: block; }
  h1 { font-size: 52px; line-height: 1.1; letter-spacing: -0.02em; font-weight: 700; margin: 0; }
  p { font-size: 24px; color: #5f6275; margin: 16px 0 0; }
  pre { margin: 0; padding: 22px 26px; background: #fff; border: 1px solid #c3c3f7;
    border-radius: 14px; font: 16px/1.65 ui-monospace, Menlo, monospace; color: #1f2030;
    flex: none; }
  pre b { color: #0fa892; font-weight: 700; margin-right: 10px; }
  .row { display: flex; gap: 40px; align-items: flex-end; }
  .row > div { flex: 1; min-width: 0; }
</style>
<div class="wordmark">${wordmark}</div>
<div class="row">
  <div>
    <h1>Describe the resource,<br>get the suite.</h1>
    <p>API and web testing for Playwright and Vitest.</p>
  </div>
  <pre>${lines.map((line) => `<b>✓</b>${line}`).join("\n")}</pre>
</div>`);
  await page.screenshot({ path: join(root, "docs/assets/social.png") });
  await page.close();
}

/** Records two tests of the signup suite and joins them into signup-run.mp4. */
function recordRun() {
  const config = join(web, "playwright.docs-screens.rec.tmp.config.ts");
  const results = mkdtempSync(join(tmpdir(), "docs-screens-video-"));
  const tests = ["submits a valid form", "rejects missing email"];
  // The demo's config, one test at a time, slowed down enough to follow, with a video of each.
  writeFileSync(
    config,
    `import base from "./playwright.config.ts";

export default {
  ...base,
  workers: 1,
  outputDir: ${JSON.stringify(results)},
  use: {
    ...base.use,
    viewport: { width: 800, height: 560 },
    video: { mode: "on", size: { width: 800, height: 560 } },
    launchOptions: { executablePath: process.env.CHROMIUM_PATH, slowMo: 200 },
  },
};
`,
  );
  try {
    const run = spawnSync(
      "pnpm",
      [
        "exec",
        "playwright",
        "test",
        "-c",
        config,
        "signup-suite",
        "-g",
        tests.join("|"),
        "--trace",
        "off",
      ],
      { cwd: web, stdio: "ignore" },
    );
    if (run.status !== 0) throw new Error("The signup suite failed while recording");
  } finally {
    rmSync(config, { force: true });
  }
  // Playwright names each test's folder after its title.
  const videos = tests.map((title) =>
    join(results, `signup-suite-signup-form-${title.replaceAll(" ", "-")}`, "video.webm"),
  );
  // Each result held for a moment, then the two one after the other: small, and plays anywhere.
  const hold = "tpad=stop_mode=clone:stop_duration=1.5";
  const joined = spawnSync(
    "ffmpeg",
    [
      ...["-y", "-v", "error"],
      ...videos.flatMap((video) => ["-i", video]),
      "-filter_complex",
      `[0]${hold}[a];[1]${hold}[b];[a][b]concat=n=2:v=1[v]`,
      ...["-map", "[v]", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p"],
      ...["-crf", "30", "-preset", "slow", "-movflags", "+faststart"],
      join(out, "signup-run.mp4"),
    ],
    { stdio: "inherit" },
  );
  rmSync(results, { recursive: true, force: true });
  if (joined.status !== 0) throw new Error("ffmpeg could not join the recordings");
}

/** Runs a spec that disagrees with the app and returns the folder of its HTML report. */
function failingReport() {
  const spec = join(web, "tests/docs-screens.tmp.spec.ts");
  const config = join(web, "playwright.docs-screens.tmp.config.ts");
  const report = mkdtempSync(join(tmpdir(), "docs-screens-"));
  // The demo's own signup spec, with one rule changed.
  const form = readFileSync(join(web, "forms/signup.form.ts"), "utf8").replace(
    '.min("1900-01-01")',
    '.min("1950-01-01")',
  );
  writeFileSync(
    spec,
    `${form}
import { register } from "@spectarum/playwright";
import { formSuite } from "@spectarum/playwright/forms";

register([formSuite(signupForm, { valid: false, fields: ["birthday"] })]);
`,
  );
  // The demo's config, with the browser CHROMIUM_PATH names, if any.
  writeFileSync(
    config,
    `import base from "./playwright.config.ts";

export default {
  ...base,
  use: { ...base.use, launchOptions: { executablePath: process.env.CHROMIUM_PATH } },
};
`,
  );
  try {
    spawnSync(
      "pnpm",
      ["exec", "playwright", "test", "-c", config, "docs-screens.tmp", "--reporter=html"],
      {
        cwd: web,
        env: { ...process.env, PLAYWRIGHT_HTML_OUTPUT_DIR: report, PLAYWRIGHT_HTML_OPEN: "never" },
        stdio: "ignore",
      },
    );
  } finally {
    rmSync(spec, { force: true });
    rmSync(config, { force: true });
  }
  return report;
}
