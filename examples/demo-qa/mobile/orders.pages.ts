import { detailSpec, select, tableSpec } from "@spectarum/ui";
import { myOrders } from "../api/customer/orders/orders.resource.ts";

const columns = {
  id: { label: "Order", text: (order: { id?: unknown }) => `Order #${String(order.id)}` },
  total: {
    label: "Total",
    text: (order: { total?: unknown }) => `$${Number(order.total).toFixed(2)}`,
  },
  status: "Status",
};

/** The Orders tab: the signed-in customer's own, newest first. */
export const myOrdersList = tableSpec({
  name: "my orders",
  url: "/orders",
  resource: myOrders,
  row: "id",
  columns,
  filters: {
    status: select({ label: "Status" }).options(["pending", "paid", "cancelled", "refunded"]),
  },
});

/** One order's screen. */
export const orderScreen = detailSpec({
  name: "order screen",
  url: "/orders/:id",
  resource: myOrders,
  values: columns,
});
