import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";

// The latest entries of the activity log (`/activity`), as a short list: on the dashboard,
// and on a staff member's page (their own changes).

export interface Activity {
  id: number;
  actor_id: number;
  actor_name: string;
  action: string;
  resource: string;
  object_id: number | null;
  object_name: string | null;
  created_at: string;
}

/** Where an entry's record is, when the app has a page for it. */
export function activityLink(entry: Activity): string | null {
  if (
    entry.object_id === null ||
    entry.action.includes("deleted") ||
    entry.action === "moved to trash"
  ) {
    return entry.resource === "products" && entry.action === "moved to trash"
      ? "/products/trash"
      : null;
  }
  const pages: Record<string, string> = {
    products: `/products/${entry.object_id}/edit`,
    categories: `/categories/${entry.object_id}/edit`,
    orders: `/orders/${entry.object_id}`,
    staff: `/staff/${entry.object_id}`,
    roles: `/roles/${entry.object_id}/edit`,
  };
  return pages[entry.resource] ?? null;
}

/** "products" → "product", for "updated product Desk Lamp". */
const SINGULAR: Record<string, string> = {
  products: "product",
  categories: "category",
  orders: "order",
  customers: "customer",
  staff: "staff member",
  roles: "role",
  users: "user",
  profile: "their profile",
  "price-list": "price",
  "pricing-profiles": "pricing profile",
};

export function describeActivity(entry: Activity): React.ReactNode {
  const what = SINGULAR[entry.resource] ?? entry.resource;
  const name = entry.object_name ?? (entry.object_id !== null ? `#${entry.object_id}` : "");
  const link = activityLink(entry);
  return (
    <>
      <span className="font-medium">{entry.actor_name}</span> {entry.action}
      {entry.resource !== "profile" && ` ${what} `}
      {entry.resource === "profile" ? (
        ""
      ) : link ? (
        <Link to={link} className="underline underline-offset-4">
          {name}
        </Link>
      ) : (
        name
      )}
    </>
  );
}

/** "3 min ago", "2 h ago", then the date. */
export function ago(iso: string): string {
  const seconds = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return iso.slice(0, 10);
}

export function ActivityFeed({ actorId, limit = 6 }: { actorId?: number; limit?: number }) {
  const [entries, setEntries] = useState<Activity[] | null | undefined>(undefined);

  useEffect(() => {
    const query = new URLSearchParams({ page_size: String(limit) });
    if (actorId !== undefined) query.set("actor_id", String(actorId));
    void api("GET", `/activity?${query}`).then((response) =>
      setEntries(response.ok ? response.data.data : null),
    );
  }, [actorId, limit]);

  if (entries === undefined) return <Skeleton className="h-20 w-full" />;
  if (entries === null)
    return <p className="text-sm text-muted-foreground">You cannot see the activity log.</p>;
  if (entries.length === 0)
    return <p className="text-sm text-muted-foreground">Nothing has changed yet.</p>;
  return (
    <ul className="flex flex-col divide-y">
      {entries.map((entry) => (
        <li key={entry.id} className="flex items-baseline gap-3 py-2 text-sm">
          <span className="min-w-0 flex-1">{describeActivity(entry)}</span>
          <time dateTime={entry.created_at} className="shrink-0 text-xs text-muted-foreground">
            {ago(entry.created_at)}
          </time>
        </li>
      ))}
    </ul>
  );
}
