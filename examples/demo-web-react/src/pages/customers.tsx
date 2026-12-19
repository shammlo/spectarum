import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, ShoppingCart } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { z } from "zod";
import { type Column, DataTable } from "@/components/data-table";
import { FormAlert, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, serverErrors, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";

// Customers (/app/customers): who orders are for. A data table with add and edit in a dialog,
// and on each row "View orders", the orders list filtered to them by its URL.

export interface Customer {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  city: string | null;
  created_at: string;
}

const schema = z.object({
  name: z.string().trim().min(1, "Name is required."),
  email: z.string().trim().min(1, "Email is required."),
  phone: z.string(),
  city: z.string(),
});
type Values = z.infer<typeof schema>;
const EMPTY: Values = { name: "", email: "", phone: "", city: "" };

export function Customers() {
  useRequireLogin();
  const { can } = useMe();
  const navigate = useNavigate();
  const [editing, setEditing] = useState<Customer | null | undefined>(undefined);
  const [reloadKey, setReloadKey] = useState(0);

  const columns: Column<Customer>[] = [
    {
      id: "name",
      header: "Name",
      sort: "name",
      cell: (c) => <span className="font-medium">{c.name}</span>,
    },
    { id: "email", header: "Email", cell: (c) => c.email },
    { id: "city", header: "City", cell: (c) => c.city ?? "—" },
    { id: "phone", header: "Phone", hidden: true, cell: (c) => c.phone ?? "—" },
    {
      id: "created_at",
      header: "Since",
      sort: "created_at",
      cell: (c) => c.created_at.slice(0, 10),
    },
  ];

  return (
    <Page title="Customers" wide>
      <DataTable<Customer>
        path="/customers"
        caption="Customers"
        noun="customer"
        defaultOrdering="name"
        columns={columns}
        actions={(customer) => [
          ...(can("orders.view")
            ? [
                {
                  label: "View orders",
                  icon: ShoppingCart,
                  onSelect: () => navigate(`/orders?customer_id=${customer.id}`),
                },
              ]
            : []),
          ...(can("customers.change")
            ? [{ label: "Edit", icon: Pencil, onSelect: () => setEditing(customer) }]
            : []),
        ]}
        canDelete={can("customers.delete")}
        reloadKey={reloadKey}
        toolbar={
          can("customers.add") && (
            <Button onClick={() => setEditing(null)}>
              <Plus />
              Add customer
            </Button>
          )
        }
      />
      <CustomerDialog
        customer={editing}
        onClose={() => setEditing(undefined)}
        onSaved={(added) => {
          toast.success(added ? "Customer added." : "Customer updated.");
          setEditing(undefined);
          setReloadKey((k) => k + 1);
        }}
      />
    </Page>
  );
}

/** Adds (`customer` null) or edits a customer; closed while `customer` is undefined. */
function CustomerDialog({
  customer,
  onClose,
  onSaved,
}: {
  customer: Customer | null | undefined;
  onClose: () => void;
  onSaved: (added: boolean) => void;
}) {
  const [alert, setAlert] = useState("");
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });

  useEffect(() => {
    if (customer === undefined) return;
    setAlert("");
    form.reset(
      customer
        ? {
            name: customer.name,
            email: customer.email,
            phone: customer.phone ?? "",
            city: customer.city ?? "",
          }
        : EMPTY,
    );
  }, [customer, form]);

  async function save(values: Values) {
    setAlert("");
    const body = {
      name: values.name,
      email: values.email,
      phone: values.phone.trim() || null,
      city: values.city.trim() || null,
    };
    const response = customer
      ? await api("PATCH", `/customers/${customer.id}`, body)
      : await api("POST", "/customers", body);
    if (!response.ok) {
      const errors = serverErrors(response.data, ["name", "email", "phone", "city"]);
      for (const [name, message] of errors.fields) form.setError(name as keyof Values, { message });
      setAlert(errors.rest);
      return;
    }
    onSaved(!customer);
  }

  const text = (name: keyof Values, label: string, type = "text") => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={`customer-${name}`}>{label}</FieldLabel>
          <Input
            {...field}
            id={`customer-${name}`}
            type={type}
            autoComplete="off"
            aria-invalid={fieldState.invalid}
          />
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );

  return (
    <Dialog open={customer !== undefined} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={form.handleSubmit(save)} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{customer ? "Edit customer" : "Add customer"}</DialogTitle>
          </DialogHeader>
          <FormAlert>{alert}</FormAlert>
          <FieldGroup>
            {text("name", "Name")}
            {text("email", "Email", "email")}
            {text("phone", "Phone (optional)", "tel")}
            {text("city", "City (optional)")}
          </FieldGroup>
          <DialogFooter>
            <Button type="submit">Save</Button>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
