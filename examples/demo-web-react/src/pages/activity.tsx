import { useEffect, useState } from "react";
import { type Activity, ago, describeActivity } from "@/components/activity-feed";
import { type Column, DataTable } from "@/components/data-table";
import { Page } from "@/components/page";
import { api, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";

// The activity log (/app/activity): every change made through the API, newest first. Search,
// filter by person and by collection, and narrow to days with the date range. Read only.

const RESOURCES = [
  ["products", "Products"],
  ["categories", "Categories"],
  ["orders", "Orders"],
  ["customers", "Customers"],
  ["staff", "Staff"],
  ["roles", "Roles"],
  ["profile", "Profiles"],
].map(([value, label]) => ({ value: value as string, label: label as string }));

export function ActivityLog() {
  useRequireLogin();
  const { me, can } = useMe();
  const [people, setPeople] = useState<{ value: string; label: string }[]>([]);
  const canSeeStaff = !!me && can("staff.view");

  useEffect(() => {
    if (!canSeeStaff) return;
    void api("GET", "/staff/all").then((response) => {
      if (response.ok) {
        setPeople(
          response.data.map((p: { id: number; name: string }) => ({
            value: String(p.id),
            label: p.name,
          })),
        );
      }
    });
  }, [canSeeStaff]);

  const columns: Column<Activity>[] = [
    { id: "what", header: "What happened", cell: (entry) => describeActivity(entry) },
    { id: "resource", header: "Collection", hidden: true, cell: (entry) => entry.resource },
    {
      id: "created_at",
      header: "When",
      sort: "created_at",
      className: "text-end",
      cell: (entry) => (
        <time dateTime={entry.created_at} title={entry.created_at.replace("T", " ").slice(0, 19)}>
          {ago(entry.created_at)}
        </time>
      ),
    },
  ];

  return (
    <Page title="Activity" heading="Activity log" wide>
      <DataTable<Activity>
        path="/activity"
        caption="Activity log"
        noun="change"
        defaultOrdering="-id"
        pageSize={15}
        dateRange
        columns={columns}
        filters={[
          ...(people.length > 0 ? [{ name: "actor_id", label: "Person", options: people }] : []),
          { name: "resource", label: "Collection", options: RESOURCES },
        ]}
      />
    </Page>
  );
}
