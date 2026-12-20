import { checkbox, date, formSpec, number, select, tableSpec, text } from "@spectarum/ui";
import { pay } from "../../api/admin/orders/orders.actions.ts";
import { orders } from "../../api/admin/orders/orders.resource.ts";
import { products } from "../../api/admin/products/products.resource.ts";

// The React app's orders: the list, narrowed by status and by a range of days, and the new
// order page, whose fields fill the order's nested line items and shipping address.

const money = (order: { total?: unknown }) => `$${Number(order.total).toFixed(2)}`;
const capital = (value: unknown) => String(value).replace(/^./, (c) => c.toUpperCase());

export const ordersTable = tableSpec({
  // Newest first, so the orders each case makes are on the first page: the list has no search.
  url: "/app/orders?ordering=-id",
  resource: orders,
  // An order has nothing unique to show but its id, "#12": the row is the one whose Order
  // cell says exactly that.
  row: "id",
  columns: {
    id: { label: "Order", text: (order) => `#${String(order.id)}` },
    total: { label: "Total", text: money },
    status: { label: "Status", text: (order) => capital(order.status) },
    createdAt: { label: "Created", text: (order) => String(order.createdAt).slice(0, 10) },
  },
  search: false,
  filters: { status: select({ label: "Status" }) },
  ranges: { createdAt: { from: date({ label: "From" }), to: date({ label: "To" }) } },
  rowMenu: "Actions",
  delete: { success: { text: "Deleted 1 order." } },
  permissions: { "New order": ["orders.add", "products.view"] },
  denied: { text: /do not have permission/ },
});

/** The order's first line, a customer picked by searching, and an address to ship to. */
export const orderForm = formSpec({
  name: "new order form",
  url: "/app/orders/new",
  resource: orders,
  fields: {
    // The product the order's dependsOn made, published and in stock, picked by its name: the
    // one option that starts with it (each shows the price after the name).
    product: select({
      label: "Product",
      property: "items.0.productId",
      resource: products,
      optionLabel: (product) => String(product.name),
    }),
    quantity: number({ label: "Quantity", property: "items.0.quantity" }),
    // Searches the API as you type: the name is typed, and the one option that starts with it
    // (it shows the email after the name) is picked.
    customer: select({ label: "Customer (optional)", value: "Grace Kim" }),
    ship: checkbox({ label: /^Ship to an address/, value: true }),
    line1: text({ label: "Street address", property: "shippingAddress.line1" }).when({
      field: "ship",
      is: true,
    }),
    city: text({ property: "shippingAddress.city" }).when({ field: "ship", is: true }),
    postalCode: text({ label: "Postal code", property: "shippingAddress.postalCode" }).when({
      field: "ship",
      is: true,
    }),
    country: select({ property: "shippingAddress.country", value: "Germany" }).when({
      field: "ship",
      is: true,
    }),
  },
  submit: { name: "Place order" },
  success: { text: /^Order #\d+ placed\.$/ },
});

/**
 * The card form on an order's page: "Pay by card" opens a dialog with the payment provider's form
 * in an iframe. Every field, its error and the list of card types are inside the frame; the page
 * around it says the order is paid. Each case makes a pending order through the API, as the pay
 * action's own tests do.
 */
export const cardPaymentForm = formSpec({
  name: "card payment form",
  url: "/app/orders/:id",
  open: { name: "Pay by card" },
  frame: { title: "Card payment" },
  action: pay,
  fields: {
    holder: text({ label: "Cardholder name" }).required(),
    number: text({ label: "Card number", value: "4242424242424242" })
      .required()
      .pattern(/^\d{16}$/),
    expiry: text({ label: "Expiry", value: "12/30" })
      .required()
      .pattern(/^(0[1-9]|1[0-2])\/\d{2}$/),
    cvc: text({ label: "Security code", value: "123" })
      .required()
      .pattern(/^\d{3,4}$/),
    brand: select({ label: "Card type", value: "Visa" }).required(),
  },
  submit: { name: "Pay now" },
  success: { text: /^Order #\d+ paid\.$/ },
});
