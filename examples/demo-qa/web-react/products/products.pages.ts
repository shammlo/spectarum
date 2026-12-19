import {
  date,
  formSpec,
  multiselect,
  number,
  radio,
  select,
  tableSpec,
  text,
  textarea,
} from "@spectarum/ui";
import { products } from "../../api/admin/products/products.resource.ts";

// The React app's products: its data table, and the product page with every control a
// component kit brings (a markdown editor, a combobox of chips, a checkbox group, a slider, a
// number stepper and a date picker).

const money = (product: { price?: unknown }) => `$${Number(product.price).toFixed(2)}`;
const capital = (value: unknown) => String(value).replace(/^./, (c) => c.toUpperCase());

export const productsTable = tableSpec({
  url: "/app/products",
  resource: products,
  // SKUs are unique; names are made up and may repeat.
  row: "sku",
  columns: {
    name: "Name",
    sku: "SKU",
    price: { label: "Price", text: money },
    status: { label: "Status", text: (product) => capital(product.status) },
  },
  filters: {
    status: select({ label: "Status" }),
    categoryId: select({ label: "Category", optionLabel: (category) => String(category.name) }),
  },
  rowMenu: "Actions",
  // Delete moves the product to the trash, where the API no longer finds it.
  delete: { success: { text: "Deleted 1 product." } },
  columnToggle: "Columns",
  export: "Export",
  bulk: { action: /^Delete selected/ },
  summary: /(\d+) products?/,
  keepsState: true,
  permissions: { "Add product": "products.add", Import: ["products.add", "categories.view"] },
  denied: { text: /do not have permission/ },
});

/** The product page with every field; the API's rules for the ones it checks. */
export const productFormFull = formSpec({
  name: "product form, every control",
  url: "/app/products/new",
  resource: products,
  fields: {
    name: text(),
    sku: text({ label: "SKU" }),
    price: number(),
    stock: number({ label: "Stock (optional)" }),
    categoryId: select({ label: "Category", optionLabel: (category) => String(category.name) }),
    status: radio().options(["Draft", "Published"]),
    description: textarea(),
    // Chips in a combobox, picked by their labels.
    tags: multiselect({ value: ["Sale", "Gift idea"] }),
    // A group of checkboxes, with Web shop ticked at first: these two replace it.
    channels: multiselect({ label: "Sales channels", value: ["Retail store", "Marketplace"] }),
    // A slider in steps of 5. It cannot hold a value outside its range, so it has no invalid
    // cases.
    discount: number({ value: 15 }).noCases(),
    reorderLevel: number({ label: "Reorder level" }),
    availableFrom: date({ label: "Available from" }),
  },
  submit: { name: "Save" },
  success: { text: /^Product ".+" saved\.$/ },
});
