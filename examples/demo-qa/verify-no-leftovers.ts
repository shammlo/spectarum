import { isSpectarumValue, RUN_ID_ENV } from "@spectarum/core";

/**
 * Global teardown: after a fully parallel run, nothing this run created may be left. Every
 * value Spectarum generates carries the run id, so leftovers are easy to find, in whatever shape
 * it was given to fit its field (the SKU `SP-<RUN>-W0-4`, say).
 */
export default async function verifyNoLeftovers(): Promise<void> {
  const runId = process.env[RUN_ID_ENV];
  const base = process.env.API_URL;
  if (!runId || !base) throw new Error(`${RUN_ID_ENV} or API_URL is not set.`);

  const login = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }),
  });
  const { access_token: token } = (await login.json()) as { access_token: string };
  const get = async (path: string) => {
    const res = await fetch(`${base}/api/v1${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    type Row = { name?: string; email?: string; sku?: string };
    const body = (await res.json()) as Row[] | { data: Row[] };
    return Array.isArray(body) ? body : body.data;
  };

  const leftovers: string[] = [];
  for (const path of [
    "/categories/all",
    "/products/all",
    "/roles",
    "/users",
    "/customers?page_size=100",
    "/saved-views?page_size=100",
  ]) {
    for (const row of await get(path)) {
      // A product's name may be made up; its SKU is unique to the run.
      const name = [row.name, row.email, row.sku].find(
        (value) => value !== undefined && isSpectarumValue(value, runId),
      );
      if (name) leftovers.push(`${path}: ${name}`);
    }
  }
  if (leftovers.length > 0) {
    throw new Error(
      `Run ${runId} left ${leftovers.length} record(s):\n  ${leftovers.join("\n  ")}`,
    );
  }
  console.log(`\nRun ${runId}: no leftover records.`);
}
