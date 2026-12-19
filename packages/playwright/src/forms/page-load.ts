import type { Page } from "@playwright/test";
import type { DeniedDef, Locate, LocateFn, ResponseSpec } from "@spectarum/ui";
import { FormError, waitReady } from "./locate.js";
import { requestMatches } from "./success.js";

/** What tells a spec's page has loaded. */
export interface PageLoad {
  readonly ready?: readonly (Locate | LocateFn)[];
  readonly readyResponse?: ResponseSpec;
}

/**
 * Opens `url` and waits until the page has loaded: the request it sends (`readyResponse`, any
 * status), then what it shows (`ready`, or the refusal when `denied` is given).
 */
export async function openPage(
  page: Page,
  url: string,
  load: PageLoad,
  what: string,
  timeout: number,
  denied?: DeniedDef,
): Promise<void> {
  const want = load.readyResponse;
  // Watched before the page opens, so a request sent at once is not missed.
  const answered = want
    ? page
        .waitForResponse((response) => requestMatches(response, want), { timeout })
        .then(
          () => true,
          () => false,
        )
    : Promise.resolve(true);
  await page.goto(url);
  if (!(await answered)) {
    const request = [want?.method, want?.path].filter((part) => part !== undefined).join(" ");
    throw new FormError(`${what}: the page did not send ${request} within ${timeout} ms.`);
  }
  await waitReady(page, load.ready, what, timeout, denied);
}
