import type { Page } from "@playwright/test";

export const ORIGIN = "http://form.test";

/**
 * Serves fixture pages at http://form.test: `pages` maps paths to HTML bodies, and `api` answers
 * fetches under /api with a status and JSON.
 */
export async function serve(
  page: Page,
  pages: Readonly<Record<string, string>>,
  api: Readonly<Record<string, { status: number; body?: unknown }>> = {},
): Promise<void> {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const answer = api[`${route.request().method()} ${url.pathname}`];
    if (answer) {
      await route.fulfill({ status: answer.status, json: answer.body ?? {} });
      return;
    }
    const html = pages[url.pathname];
    if (html === undefined) {
      await route.fulfill({ status: 404, body: "not found" });
      return;
    }
    await route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${html}</body></html>`,
    });
  });
}
