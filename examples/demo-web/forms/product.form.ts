import { formSpec, number, radio, select, text } from "@spectarum/ui";

/** The product form: errors linked by ARIA, a custom combobox whose options come from the API. */
export const productForm = formSpec({
  name: "product form",
  url: "/app/products/new",
  fields: {
    name: text().required("Name is required.").maxLength(150),
    sku: text({ label: "SKU", unique: "sku" })
      .required("SKU is required.")
      .pattern(/^[A-Z0-9][A-Z0-9-]{2,31}$/, /SKU must be 3-32 characters/),
    price: number().required("Price is required.").min(0).step(0.01),
    stock: number({ label: "Stock (optional)" }).min(0),
    category: select().required("Choose a category."),
    status: radio().options(["Draft", "Published"]),
  },
  submit: { name: "Save" },
  success: {
    text: /^Product ".+" saved\.$/,
    response: { method: "POST", path: "/api/v1/products", status: 201 },
  },
});
