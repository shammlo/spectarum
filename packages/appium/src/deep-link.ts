import type { Resource } from "@spectarum/core";

/** How a spec's url becomes a deep link: a prefix it is added to, or a function that makes it. */
export type Link = string | ((path: string, record: Readonly<Record<string, unknown>>) => string);

/** Names in a path: `/categories/:id/edit` → `["id"]`. */
export function paramsOf(path: string): string[] {
  return [...path.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1] as string);
}

/** The deep link to a record's screen: `url` with the record's values, after `link`. */
export function linkTo(
  where: string,
  url: string,
  resource: Resource,
  record: Readonly<Record<string, unknown>>,
  link: Link,
): string {
  const path = url.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_, name: string) => {
    const value = name === "id" ? record[resource.idField ?? "id"] : record[name];
    if (typeof value !== "string" && typeof value !== "number") {
      throw new TypeError(`${where}: its url needs :${name}, and the record made has none.`);
    }
    return encodeURIComponent(String(value));
  });
  return typeof link === "function" ? link(path, record) : `${link.replace(/\/$/, "")}${path}`;
}

/**
 * Opens a deep link in the app under test, whichever other apps could open it too. The app is left
 * running, so whoever signed in stays signed in.
 *
 * @example
 * await openLink(driver, "myapp://app/orders/12");
 */
export async function openLink(driver: WebdriverIO.Browser, url: string): Promise<void> {
  const caps = (driver.capabilities ?? {}) as Record<string, unknown>;
  const pick = (...names: string[]) =>
    names.map((name) => caps[name]).find((value) => typeof value === "string") as
      | string
      | undefined;
  const target = driver.isIOS
    ? { bundleId: pick("appium:bundleId", "bundleId") }
    : { package: pick("appium:appPackage", "appPackage") };
  const known = Object.fromEntries(Object.entries(target).filter(([, v]) => v !== undefined));
  await driver.execute("mobile: deepLink", { url, ...known });
}
