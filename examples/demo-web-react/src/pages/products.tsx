import { Archive, Download, Pencil, Plus, Send, Trash2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { type Column, DataTable, type RowAction } from "@/components/data-table";
import { Page } from "@/components/page";
import { ProductImport } from "@/components/product-import";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, getToken, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";

// The products list: a data table over /products, with Add, CSV import and export, and on each
// row Edit, Publish or Archive (the API's state transitions) and Delete, which moves the
// product to the trash (/app/products/trash).

export interface Product {
  id: number;
  name: string;
  sku: string;
  price: number;
  stock: number;
  status: "draft" | "published" | "archived";
  category_id: number;
  tags: string[];
  discount_percent: number;
  reorder_level: number | null;
  created_at: string;
  updated_at: string;
}

export const PRODUCT_STATUS = {
  draft: { label: "Draft", variant: "secondary" },
  published: { label: "Published", variant: "success" },
  archived: { label: "Archived", variant: "outline" },
} as const;

export const money = (value: number) =>
  value.toLocaleString(undefined, { style: "currency", currency: "USD" });

/** The categories as select options, and a lookup of their names by id. */
export function useCategories() {
  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    void api("GET", "/categories/all").then((response) => {
      if (response.ok) {
        setCategories(
          response.data.map((c: { id: number; name: string }) => ({
            value: String(c.id),
            label: c.name,
          })),
        );
      }
    });
  }, []);
  const names = new Map(categories.map((c) => [Number(c.value), c.label]));
  return { categories, categoryName: (id: number) => names.get(id) ?? "—" };
}

/**
 * Starts the API's export job and polls it, a second apart, until its file is ready; then
 * downloads the file. The API answers 202 with a job at first: a client has to wait.
 */
async function exportProducts() {
  const started = await api("POST", "/products/export");
  if (!started.ok) {
    toast.error(started.data?.detail ?? "The export could not start.");
    return;
  }
  const id = toast.loading("Preparing products.csv…");
  let job = started.data.data;
  for (let tries = 0; job.status !== "done" && tries < 20; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const polled = await api("GET", `/jobs/${job.id}`);
    if (!polled.ok) break;
    job = polled.data.data;
  }
  if (job.status !== "done") {
    toast.error("The export took too long.", { id });
    return;
  }
  // The file needs the token, so it is fetched, then saved from a blob URL.
  const file = await fetch(job.download_url, {
    headers: { authorization: `Bearer ${getToken()}` },
  });
  const url = URL.createObjectURL(await file.blob());
  const link = Object.assign(document.createElement("a"), { href: url, download: "products.csv" });
  link.click();
  URL.revokeObjectURL(url);
  toast.success("products.csv downloaded.", { id });
}

export function Products() {
  useRequireLogin();
  const { can } = useMe();
  const navigate = useNavigate();
  const { categories, categoryName } = useCategories();
  const [reloadKey, setReloadKey] = useState(0);
  const [importing, setImporting] = useState(false);

  const columns: Column<Product>[] = [
    {
      id: "name",
      header: "Name",
      sort: "name",
      cell: (p) =>
        can("products.change") ? (
          <Link
            to={`/products/${p.id}/edit`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {p.name}
          </Link>
        ) : (
          <span className="font-medium">{p.name}</span>
        ),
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
      // Its own column, so the price cell holds the price alone.
      id: "discount",
      header: "Discount",
      className: "text-end",
      cell: (p) =>
        p.discount_percent > 0 ? <Badge variant="secondary">−{p.discount_percent}%</Badge> : "—",
    },
    {
      id: "stock",
      header: "Stock",
      sort: "stock",
      className: "text-end",
      cell: (p) => (p.stock === 0 ? <Badge variant="destructive">Out of stock</Badge> : p.stock),
    },
    {
      id: "status",
      header: "Status",
      cell: (p) => (
        <Badge variant={PRODUCT_STATUS[p.status].variant}>{PRODUCT_STATUS[p.status].label}</Badge>
      ),
    },
    {
      id: "tags",
      header: "Tags",
      hidden: true,
      cell: (p) => (p.tags.length ? p.tags.join(", ") : "—"),
    },
    {
      id: "created_at",
      header: "Created",
      sort: "created_at",
      hidden: true,
      cell: (p) => p.created_at.slice(0, 10),
    },
  ];

  /** Publish or archive: the API says why when the product is not in the state it needs. */
  async function transition(product: Product, action: "publish" | "archive") {
    const response = await api("POST", `/products/${product.id}/${action}`);
    if (response.ok) {
      toast.success(`"${product.name}" ${action === "publish" ? "published" : "archived"}.`);
      setReloadKey((k) => k + 1);
    } else {
      toast.error(response.data?.detail ?? "That did not work.");
    }
  }

  const actions = (product: Product): RowAction<Product>[] => {
    if (!can("products.change")) return [];
    return [
      { label: "Edit", icon: Pencil, onSelect: () => navigate(`/products/${product.id}/edit`) },
      ...(product.status === "draft"
        ? [{ label: "Publish", icon: Send, onSelect: () => transition(product, "publish") }]
        : []),
      ...(product.status === "published"
        ? [{ label: "Archive", icon: Archive, onSelect: () => transition(product, "archive") }]
        : []),
    ];
  };

  return (
    <Page title="Products" wide>
      <DataTable<Product>
        path="/products"
        caption="Products"
        noun="product"
        columns={columns}
        filters={[
          {
            name: "status",
            label: "Status",
            options: Object.entries(PRODUCT_STATUS).map(([value, s]) => ({
              value,
              label: s.label,
            })),
          },
          { name: "category_id", label: "Category", options: categories },
        ]}
        actions={actions}
        canDelete={can("products.delete")}
        deleteHint="It goes to the trash, where you can restore it."
        reloadKey={reloadKey}
        toolbar={
          <>
            <Button variant="outline" onClick={() => void exportProducts()}>
              <Download />
              Export
            </Button>
            {can("products.add", "categories.view") && (
              <Button variant="outline" onClick={() => setImporting(true)}>
                <Upload />
                Import
              </Button>
            )}
            {can("products.delete") && (
              <Button variant="outline" nativeButton={false} render={<Link to="/products/trash" />}>
                <Trash2 />
                Trash
              </Button>
            )}
            {can("products.add") && (
              <Button nativeButton={false} render={<Link to="/products/new" />}>
                <Plus />
                Add product
              </Button>
            )}
          </>
        }
      />
      <ProductImport
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => {
          setImporting(false);
          setReloadKey((k) => k + 1);
        }}
      />
    </Page>
  );
}
