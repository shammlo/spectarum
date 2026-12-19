import { Pencil, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { type Column, DataTable, type RowAction } from "@/components/data-table";
import { Page } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";

// The roles list (/app/roles): each role's name and what it grants, with Add, Edit and Delete.
// The API refuses to delete a role someone still has, and the table says so.

interface Role {
  id: number;
  name: string;
  permissions: string[];
  updated_at: string;
}

/** "products.view" and "products.add" read as "Products: view, add". */
export function summarize(permissions: string[]): string[] {
  const groups = new Map<string, string[]>();
  for (const code of permissions) {
    const [area = code, action = ""] = code.split(".");
    groups.set(area, [...(groups.get(area) ?? []), action.replaceAll("_", " ")]);
  }
  return [...groups].map(([area, actions]) => `${label(area)}: ${actions.join(", ")}`);
}

export const label = (area: string) =>
  area.charAt(0).toUpperCase() + area.slice(1).replaceAll("_", " ");

export function Roles() {
  useRequireLogin();
  const { can } = useMe();
  const navigate = useNavigate();

  const columns: Column<Role>[] = [
    {
      id: "name",
      header: "Name",
      cell: (role) =>
        can("roles.change") ? (
          <Link
            to={`/roles/${role.id}/edit`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {role.name}
          </Link>
        ) : (
          <span className="font-medium">{role.name}</span>
        ),
    },
    {
      id: "permissions",
      header: "Permissions",
      cell: (role) => (
        <div className="flex max-w-xl flex-wrap gap-1">
          {summarize(role.permissions)
            .slice(0, 4)
            .map((line) => (
              <Badge key={line} variant="outline" className="font-normal">
                {line}
              </Badge>
            ))}
          {summarize(role.permissions).length > 4 && (
            <Badge variant="secondary">+{summarize(role.permissions).length - 4} more</Badge>
          )}
        </div>
      ),
    },
    {
      id: "count",
      header: "Granted",
      className: "text-end",
      cell: (role) => role.permissions.length,
    },
    {
      id: "updated_at",
      header: "Updated",
      hidden: true,
      cell: (role) => role.updated_at.slice(0, 10),
    },
  ];

  const actions = (role: Role): RowAction<Role>[] =>
    can("roles.change")
      ? [{ label: "Edit", icon: Pencil, onSelect: () => navigate(`/roles/${role.id}/edit`) }]
      : [];

  return (
    <Page title="Roles" wide>
      <p className="-mt-4 text-sm text-muted-foreground">
        A role is a set of permissions; every staff member has one.
      </p>
      <DataTable<Role>
        path="/roles"
        caption="Roles"
        noun="role"
        search={false}
        columns={columns}
        actions={actions}
        canDelete={can("roles.delete")}
        toolbar={
          can("roles.add") && (
            <Button nativeButton={false} render={<Link to="/roles/new" />}>
              <Plus />
              Add role
            </Button>
          )
        }
      />
    </Page>
  );
}
