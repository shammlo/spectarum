import { FolderTree, Package, PackagePlus, ShoppingCart, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ActivityFeed } from "@/components/activity-feed";
import { Page } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";
import { ORDER_STATUS, type Order } from "@/pages/orders";
import { money } from "@/pages/products";

// The start page (/app): counts from each list the user may see, products running low, the
// latest orders, and shortcuts to what they may add.

interface Product {
  id: number;
  name: string;
  stock: number;
  status: string;
  reorder_level: number | null;
}

/** Below its own reorder level, or 5 when it has none. */
const lowOnStock = (p: Product) => p.status === "published" && p.stock < (p.reorder_level ?? 5);

interface Stats {
  products: Product[] | null;
  orders: Order[] | null;
  categories: number | null;
  staff: number | null;
}

/** A list's rows (up to 100) when the user may see it, else null. */
async function rows<T>(path: string): Promise<T[] | null> {
  const response = await api("GET", `${path}?page_size=100`);
  return response.ok ? response.data.data : null;
}

/** A list's total count when the user may see it, else null. */
async function total(path: string): Promise<number | null> {
  const response = await api("GET", `${path}?page_size=1`);
  return response.ok ? (response.data.meta?.total ?? null) : null;
}

function Stat({
  label,
  value,
  hint,
  icon: Icon,
  to,
}: {
  label: string;
  value: string | number | null | undefined;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  to: string;
}) {
  return (
    <Link
      to={to}
      className="flex flex-col gap-2 rounded-xl border p-4 transition-colors hover:bg-muted/50"
    >
      <span className="flex items-center justify-between text-sm text-muted-foreground">
        {label}
        <Icon className="size-4" aria-hidden="true" />
      </span>
      {value === undefined ? (
        <Skeleton className="h-8 w-16" />
      ) : (
        <span className="font-heading text-2xl font-semibold tabular-nums">{value ?? "—"}</span>
      )}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </Link>
  );
}

export function Dashboard() {
  const signedIn = useRequireLogin();
  const { me, can } = useMe();
  const [stats, setStats] = useState<Stats | undefined>(undefined);

  useEffect(() => {
    if (!signedIn) return;
    void Promise.all([
      rows<Product>("/products"),
      rows<Order>("/orders"),
      total("/categories"),
      total("/staff"),
    ]).then(([products, orders, categories, staff]) =>
      setStats({ products, orders, categories, staff }),
    );
  }, [signedIn]);

  const products = stats?.products;
  const orders = stats?.orders;
  const lowStock = products?.filter(lowOnStock) ?? [];
  const revenue = orders?.filter((o) => o.status === "paid").reduce((sum, o) => sum + o.total, 0);
  const pending = orders?.filter((o) => o.status === "pending").length;
  const recent = [...(orders ?? [])].sort((a, b) => b.id - a.id).slice(0, 5);

  return (
    <Page
      title="Dashboard"
      heading={me ? `Welcome back, ${me.name.split(" ")[0]}` : "Dashboard"}
      wide
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Products"
          icon={Package}
          to="/products"
          value={stats === undefined ? undefined : (products?.length ?? null)}
          hint={
            products
              ? `${products.filter((p) => p.status === "published").length} published`
              : undefined
          }
        />
        <Stat
          label="Orders"
          icon={ShoppingCart}
          to="/orders"
          value={stats === undefined ? undefined : (orders?.length ?? null)}
          hint={pending !== undefined ? `${pending} pending` : undefined}
        />
        <Stat
          label="Revenue"
          icon={ShoppingCart}
          to="/orders"
          value={stats === undefined ? undefined : revenue === undefined ? null : money(revenue)}
          hint="Paid orders"
        />
        <Stat
          label="Categories · Staff"
          icon={FolderTree}
          to="/categories"
          value={
            stats === undefined ? undefined : `${stats.categories ?? "—"} · ${stats.staff ?? "—"}`
          }
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-semibold">Running low</h2>
            <Link to="/products" className="text-sm underline-offset-4 hover:underline">
              All products
            </Link>
          </div>
          {stats === undefined && <Skeleton className="h-20 w-full" />}
          {stats && !products && (
            <p className="text-sm text-muted-foreground">You cannot see products.</p>
          )}
          {products && lowStock.length === 0 && (
            <p className="text-sm text-muted-foreground">Every published product has stock.</p>
          )}
          <ul className="flex flex-col divide-y">
            {lowStock.map((p) => (
              <li key={p.id} className="flex items-center justify-between py-2 text-sm">
                {can("products.change") ? (
                  <Link
                    to={`/products/${p.id}/edit`}
                    className="underline-offset-4 hover:underline"
                  >
                    {p.name}
                  </Link>
                ) : (
                  p.name
                )}
                <Badge variant={p.stock === 0 ? "destructive" : "warning"}>
                  {p.stock === 0 ? "Out of stock" : `${p.stock} left`}
                </Badge>
              </li>
            ))}
          </ul>
        </section>

        <section className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-semibold">Latest orders</h2>
            <Link to="/orders" className="text-sm underline-offset-4 hover:underline">
              All orders
            </Link>
          </div>
          {stats === undefined && <Skeleton className="h-20 w-full" />}
          {stats && !orders && (
            <p className="text-sm text-muted-foreground">You cannot see orders.</p>
          )}
          {orders && recent.length === 0 && (
            <p className="text-sm text-muted-foreground">No orders yet.</p>
          )}
          <ul className="flex flex-col divide-y">
            {recent.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2 text-sm">
                <Link
                  to={`/orders/${o.id}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  #{o.id}
                </Link>
                <Badge variant={ORDER_STATUS[o.status].variant}>
                  {ORDER_STATUS[o.status].label}
                </Badge>
                <span className="ms-auto tabular-nums">{money(o.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {can("activity.view") && (
        <section className="flex flex-col gap-3 rounded-xl border p-4">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-semibold">Recent activity</h2>
            <Link to="/activity" className="text-sm underline-offset-4 hover:underline">
              Activity log
            </Link>
          </div>
          <ActivityFeed />
        </section>
      )}

      <section className="flex flex-wrap gap-2">
        {can("products.add") && (
          <Button variant="outline" nativeButton={false} render={<Link to="/products/new" />}>
            <PackagePlus />
            New product
          </Button>
        )}
        {can("orders.add", "products.view") && (
          <Button variant="outline" nativeButton={false} render={<Link to="/orders/new" />}>
            <ShoppingCart />
            New order
          </Button>
        )}
        {can("staff.view") && (
          <Button variant="outline" nativeButton={false} render={<Link to="/staff" />}>
            <Users />
            Staff
          </Button>
        )}
      </section>
    </Page>
  );
}
