import { expect, type Page, test } from "@playwright/test";
import {
  createSession,
  defineConfig,
  defineResource,
  resolveConfig,
  type Transport,
} from "@spectarum/core";
import { createRunContext, executeCase, planCases } from "@spectarum/core/internal";
import { zod as z } from "@spectarum/data/zod";
import { formSpec, number, select, text } from "@spectarum/ui";
import { formSuite } from "../src/forms/index.js";
import { ORIGIN } from "./serve.js";

// An order form whose fields fill nested properties of the order: its first line's product
// (an id the `dependsOn` function makes, picked by a pattern of its name) and quantity, and the
// shipping address's city.

const products = defineResource({
  platform: "api",
  path: "/products",
  retrieve: { response: z.object({ id: z.number(), name: z.string() }) },
  create: { body: z.object({ name: z.string() }) },
  delete: true,
  sample: () => ({ name: "Desk lamp" }),
});

const orders = defineResource({
  platform: "api",
  path: "/orders",
  create: {
    body: z.object({
      items: z.array(z.object({ productId: z.int(), quantity: z.int().min(1).max(9) })),
      shippingAddress: z.object({ city: z.string().min(1).max(40) }),
    }),
  },
  delete: true,
  dependsOn: async ({ create }) => {
    const product = await create(products);
    return { items: [{ productId: product.id, quantity: 2 }] };
  },
});

const PAGE = `
<form id="f" novalidate>
  <label for="product">Product</label>
  <button type="button" id="product" role="combobox" aria-expanded="false" aria-controls="product-list">Choose</button>
  <div id="product-list" role="listbox" hidden>
    <div role="option">Chair <small>$12.00</small></div><div role="option">Desk lamp <small>$30.00</small></div>
  </div>
  <label for="quantity">Quantity</label><input id="quantity" type="number">
  <label for="city">City</label><input id="city">
  <button type="submit">Place order</button>
</form>
<p id="sent" role="status"></p>
<script>
  const product = document.getElementById("product"), list = document.getElementById("product-list");
  product.addEventListener("click", () => { list.hidden = false; product.setAttribute("aria-expanded", "true"); });
  for (const option of list.children) option.addEventListener("click", () => {
    product.textContent = option.firstChild.textContent.trim(); list.hidden = true; product.setAttribute("aria-expanded", "false");
  });
  document.getElementById("f").addEventListener("submit", async (event) => {
    event.preventDefault();
    const sent = { product: product.textContent, quantity: document.getElementById("quantity").value, city: document.getElementById("city").value };
    await fetch("/orders", { method: "POST", body: JSON.stringify(sent) });
    document.getElementById("sent").textContent = JSON.stringify(sent);
  });
</script>`;

async function setup(page: Page) {
  let next = 1;
  const made: Record<string, unknown>[] = [];
  const transport = {
    async send(request) {
      const path = new URL(request.url).pathname;
      if (request.method === "POST") {
        const row = { id: next++, ...(JSON.parse(String(request.body ?? "{}")) as object) };
        made.push(row);
        return {
          status: 201,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(row),
        };
      }
      const id = Number(path.split("/").at(-1));
      const row = made.find((r) => r.id === id);
      if (request.method === "DELETE") return { status: 204, headers: {}, body: "" };
      return row
        ? {
            status: 200,
            headers: { "content-type": "application/json" },
            body: JSON.stringify(row),
          }
        : { status: 404, headers: { "content-type": "application/json" }, body: "{}" };
    },
  } as Transport;
  await page.route(`${ORIGIN}/**`, async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({ status: 201, json: { id: 99 } });
      return;
    }
    await route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head><meta charset="utf-8"><title>t</title></head><body>${PAGE}</body></html>`,
    });
  });
  const config = defineConfig({ platforms: { api: { baseUrl: ORIGIN } } });
  return createSession(
    resolveConfig(config, { env: {} }),
    { products, orders },
    { transport, run: createRunContext({ runId: "nested1", workerIndex: 0 }) },
  );
}

test("fills nested properties, and picks a record's option by its label", async ({ page }) => {
  const spec = formSpec({
    name: "order form",
    url: `${ORIGIN}/orders/new`,
    resource: orders,
    fields: {
      product: select({
        property: "items.0.productId",
        resource: products,
        // Each option shows the product's price after its name.
        optionLabel: (product) => new RegExp(`^${String(product.name)} `),
      }),
      quantity: number({ property: "items.0.quantity" }),
      city: text({ property: "shippingAddress.city" }),
    },
    submit: { name: "Place order" },
    success: { text: /"product":"Desk lamp"/ },
  });
  expect(spec.fields.quantity).toMatchObject({ required: true, min: 1, max: 9 });
  const session = await setup(page);
  const [valid] = planCases(formSuite(spec, { fields: [] }));
  if (!valid) throw new Error("no case");
  const result = await executeCase(valid, session, { fixtures: { page } });
  expect([result.status, (result.error as Error | undefined)?.message]).toEqual([
    "passed",
    undefined,
  ]);
  const sent = JSON.parse((await page.getByRole("status").textContent()) ?? "{}");
  expect(sent).toMatchObject({ product: "Desk lamp", quantity: "2" });
  expect(sent.city.length).toBeGreaterThan(0);
});
