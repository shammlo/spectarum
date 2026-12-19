import { ImageIcon, Pencil, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { type Column, DataTable, type RowAction } from "@/components/data-table";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";

// The categories list: a data table over /categories, with Add, Edit and Delete. Deleting a
// category that still has products is refused by the API, and the table says so.

interface Category {
  id: number;
  name: string;
  description: string | null;
  image_url: string | null;
  created_at: string;
}

export function Categories() {
  useRequireLogin();
  const { can } = useMe();
  const navigate = useNavigate();

  const columns: Column<Category>[] = [
    {
      id: "image",
      header: "Image",
      className: "w-16",
      cell: (c) =>
        c.image_url ? (
          <img src={c.image_url} alt="" className="size-9 rounded-md border object-cover" />
        ) : (
          <span className="flex size-9 items-center justify-center rounded-md border bg-muted text-muted-foreground">
            <ImageIcon className="size-4" aria-hidden="true" />
          </span>
        ),
    },
    {
      id: "name",
      header: "Name",
      sort: "name",
      cell: (c) =>
        can("categories.change") ? (
          <Link
            to={`/categories/${c.id}/edit`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {c.name}
          </Link>
        ) : (
          <span className="font-medium">{c.name}</span>
        ),
    },
    {
      id: "description",
      header: "Description",
      cell: (c) => <span className="text-muted-foreground">{c.description ?? "—"}</span>,
    },
    {
      id: "created_at",
      header: "Created",
      sort: "created_at",
      cell: (c) => c.created_at.slice(0, 10),
    },
  ];

  const actions = (category: Category): RowAction<Category>[] =>
    can("categories.change")
      ? [
          {
            label: "Edit",
            icon: Pencil,
            onSelect: () => navigate(`/categories/${category.id}/edit`),
          },
        ]
      : [];

  return (
    <Page title="Categories" wide>
      <DataTable<Category>
        path="/categories"
        caption="Categories"
        noun="category"
        columns={columns}
        actions={actions}
        canDelete={can("categories.delete")}
        toolbar={
          can("categories.add") && (
            <Button nativeButton={false} render={<Link to="/categories/new" />}>
              <Plus />
              Add category
            </Button>
          )
        }
      />
    </Page>
  );
}
