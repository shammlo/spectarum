import { Ban, CreditCard, Eye, Plus, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { type Column, DataTable, type RowAction } from "@/components/data-table";
import { Page } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";
import { money } from "@/pages/products";

// The orders list (/app/orders): status filter, sort by total or date, and on each row the
// order's next steps: pay or cancel a pending order, refund a paid one.

export interface Order {
  id: number;
  customer_id: number | null;
  items: { product_id: number; quantity: number; unit_price: number }[];
  shipping_address: {
    line1: string;
    city: string;
    postal_code: string;
    country: string;
  } | null;
  status: "pending" | "paid" | "cancelled" | "refunded";
  total: number;
  placed_from: "staff" | "app" | "web";
  created_at: string;
}

/** Where an order came from, as its page says it. */
export const PLACED = { staff: "by the staff", app: "in the app", web: "online" } as const;

export const ORDER_STATUS = {
  pending: { label: "Pending", variant: "warning" },
  paid: { label: "Paid", variant: "success" },
  cancelled: { label: "Cancelled", variant: "outline" },
  refunded: { label: "Refunded", variant: "secondary" },
} as const;

export type OrderStep = "pay" | "cancel" | "refund";

/** Runs a step; the API answers 409 with the reason when the order cannot take it. */
export async function runStep(order: Order, step: OrderStep): Promise<Order | null> {
  const response = await api("POST", `/orders/${order.id}/${step}`);
  if (!response.ok) {
    toast.error(response.data?.detail ?? "That did not work.");
    return null;
  }
  const done = { pay: "paid", cancel: "cancelled", refund: "refunded" }[step];
  toast.success(`Order #${order.id} ${done}.`);
  return response.data.data;
}

/** The customers, when the user may see them: for names in lists and a filter. */
export function useCustomers(allowed: boolean) {
  const [customers, setCustomers] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    if (!allowed) return;
    void api("GET", "/customers/all").then((response) => {
      if (response.ok) {
        setCustomers(
          response.data.map((c: { id: number; name: string }) => ({
            value: String(c.id),
            label: c.name,
          })),
        );
      }
    });
  }, [allowed]);
  const names = new Map(customers.map((c) => [Number(c.value), c.label]));
  return {
    customers,
    customerName: (id: number | null) => (id === null ? null : (names.get(id) ?? `#${id}`)),
  };
}

export function Orders() {
  useRequireLogin();
  const { me, can } = useMe();
  const navigate = useNavigate();
  const [reloadKey, setReloadKey] = useState(0);
  const { customers, customerName } = useCustomers(!!me && can("customers.view"));

  const columns: Column<Order>[] = [
    {
      id: "id",
      header: "Order",
      sort: "id",
      cell: (o) => (
        <Link to={`/orders/${o.id}`} className="font-medium underline-offset-4 hover:underline">
          #{o.id}
        </Link>
      ),
    },
    {
      id: "customer",
      header: "Customer",
      cell: (o) =>
        customerName(o.customer_id) ?? <span className="text-muted-foreground">Walk-in</span>,
    },
    {
      id: "items",
      header: "Items",
      cell: (o) => {
        const count = o.items.reduce((sum, item) => sum + item.quantity, 0);
        return `${count} ${count === 1 ? "item" : "items"}`;
      },
    },
    {
      id: "ship_to",
      header: "Ship to",
      cell: (o) =>
        o.shipping_address ? (
          `${o.shipping_address.city}, ${o.shipping_address.country}`
        ) : (
          <span className="text-muted-foreground">Pickup</span>
        ),
    },
    {
      id: "total",
      header: "Total",
      sort: "total",
      className: "text-end",
      cell: (o) => money(o.total),
    },
    {
      id: "status",
      header: "Status",
      cell: (o) => (
        <Badge variant={ORDER_STATUS[o.status].variant}>{ORDER_STATUS[o.status].label}</Badge>
      ),
    },
    {
      id: "created_at",
      header: "Created",
      sort: "created_at",
      cell: (o) => o.created_at.slice(0, 10),
    },
  ];

  async function step(order: Order, name: OrderStep) {
    if (await runStep(order, name)) setReloadKey((k) => k + 1);
  }

  const actions = (order: Order): RowAction<Order>[] => [
    { label: "View", icon: Eye, onSelect: () => navigate(`/orders/${order.id}`) },
    ...(can("orders.change") && order.status === "pending"
      ? [
          { label: "Pay", icon: CreditCard, onSelect: () => step(order, "pay") },
          { label: "Cancel", icon: Ban, onSelect: () => step(order, "cancel") },
        ]
      : []),
    ...(can("orders.change") && order.status === "paid"
      ? [{ label: "Refund", icon: Undo2, onSelect: () => step(order, "refund") }]
      : []),
  ];

  return (
    <Page title="Orders" wide>
      <DataTable<Order>
        path="/orders"
        caption="Orders"
        noun="order"
        search={false}
        dateRange
        columns={columns}
        filters={[
          {
            name: "status",
            label: "Status",
            options: Object.entries(ORDER_STATUS).map(([value, s]) => ({
              value,
              label: s.label,
            })),
          },
          ...(customers.length > 0
            ? [{ name: "customer_id", label: "Customer", options: customers }]
            : []),
        ]}
        actions={actions}
        canDelete={can("orders.delete")}
        reloadKey={reloadKey}
        toolbar={
          can("orders.add", "products.view") && (
            <Button nativeButton={false} render={<Link to="/orders/new" />}>
              <Plus />
              New order
            </Button>
          )
        }
      />
    </Page>
  );
}
