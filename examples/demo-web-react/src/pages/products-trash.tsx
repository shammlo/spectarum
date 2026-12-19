import { ArchiveRestore } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { type Column, DataTable } from "@/components/data-table";
import { Page } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { api, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";
import { money, PRODUCT_STATUS, type Product, useCategories } from "@/pages/products";

// The products' trash (/app/products/trash): deleted products, each with Restore and Delete
// forever. A product in an order cannot be deleted for good; the API says so (409).

export function ProductsTrash() {
  useRequireLogin();
  const { can } = useMe();
  const navigate = useNavigate();
  const { categoryName } = useCategories();
  const [reloadKey, setReloadKey] = useState(0);

  const columns: Column<Product>[] = [
    {
      id: "name",
      header: "Name",
      sort: "name",
      cell: (p) => <span className="font-medium">{p.name}</span>,
    },
    { id: "sku", header: "SKU", cell: (p) => <code className="text-xs">{p.sku}</code> },
    { id: "category", header: "Category", cell: (p) => categoryName(p.category_id) },
    {
      id: "price",
      header: "Price",
      sort: "price",
      className: "text-end",
      cell: (p) => money(p.price),
    },
    {
      id: "status",
      header: "Status",
      cell: (p) => (
        <Badge variant={PRODUCT_STATUS[p.status].variant}>{PRODUCT_STATUS[p.status].label}</Badge>
      ),
    },
    { id: "deleted", header: "Deleted", cell: (p) => p.updated_at.slice(0, 10) },
  ];

  async function restore(product: Product) {
    const response = await api("POST", `/products/${product.id}/restore`);
    if (response.ok) {
      toast.success(`"${product.name}" restored.`, {
        action: { label: "Open", onClick: () => navigate(`/products/${product.id}/edit`) },
      });
      setReloadKey((k) => k + 1);
    } else {
      toast.error(response.data?.detail ?? "The product could not be restored.");
    }
  }

  return (
    <Page title="Trash" heading="Products in the trash" wide>
      <Link to="/products" className="-order-1 text-sm underline underline-offset-4">
        All products
      </Link>
      <DataTable<Product>
        path="/products/trash"
        caption="Products in the trash"
        noun="product"
        columns={columns}
        actions={(product) =>
          can("products.delete")
            ? [{ label: "Restore", icon: ArchiveRestore, onSelect: () => void restore(product) }]
            : []
        }
        canDelete={can("products.delete")}
        deleteLabel="Delete forever"
        deleteHint="It cannot be restored after this."
        reloadKey={reloadKey}
      />
    </Page>
  );
}
