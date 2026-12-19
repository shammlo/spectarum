import { expect, register } from "@spectarum/playwright";
import { formSuite } from "@spectarum/playwright/forms";
import { formSpec, number, radio, select, text } from "@spectarum/ui";
import { products } from "../../api/admin/products/products.resource.ts";
import { signIn } from "../sign-in.ts";

// A field's own `value` wins over the payload built through the API: the stock is always 7.
const fixedStock = formSpec({
  name: "product form with a fixed stock",
  url: "/app/products/new",
  resource: products,
  fields: {
    name: text(),
    sku: text({ label: "SKU" }),
    price: number(),
    stock: number({ label: "Stock (optional)", value: 7 }),
    categoryId: select({ label: "Category", optionLabel: (category) => String(category.name) }),
    status: radio().options(["Draft", "Published"]),
  },
  submit: { name: "Save" },
  success: { text: /^Product ".+" saved\.$/ },
});

register([
  formSuite(fixedStock, {
    signIn,
    tags: ["forms"],
    generated: false,
    cases: [
      {
        title: "fills a field's own value, not the built one",
        async run(form, { page }) {
          await form.fill();
          await expect(page.getByLabel("Stock (optional)")).toHaveValue("7");
          await form.submit();
          await form.expectAccepted();
        },
      },
    ],
  }),
]);
