import { formSpec, number, radio, select, text } from "@spectarum/ui";
import { products } from "../../api/admin/products/products.resource.ts";

// The product page of the demo web app, bound to the `products` resource: its create schema gives
// the fields' rules, so the form's invalid cases are the API's, and each case fills the form with a
// payload built through the API, the category it needs created first.

const fields = {
  name: text(),
  sku: text({ label: "SKU" }),
  price: number(),
  stock: number({ label: "Stock (optional)" }),
  // Picked in the dropdown by the name of the category the case created.
  categoryId: select({ label: "Category", optionLabel: (category) => category.name }),
  status: radio().options(["Draft", "Published"]),
};

export const productForm = formSpec({
  name: "product form",
  url: "/app/products/new",
  resource: products,
  fields,
  submit: { name: "Save" },
  success: { text: /^Product ".+" saved\.$/ },
});

/** The same form editing a product each case creates through the API first. */
export const productEditForm = formSpec({
  name: "product edit form",
  url: "/app/products/:id/edit",
  resource: products,
  fields,
  submit: { name: "Save changes" },
  success: { text: /^Product ".+" updated\.$/ },
});
