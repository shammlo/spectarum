import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { toast } from "sonner";
import { type CustomerOption, CustomerPicker } from "@/components/customer-picker";
import { FormAlert, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, flatErrors, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";
import { money } from "@/pages/products";

// A new order (/app/orders/new): line items added and removed as rows (react-hook-form's
// useFieldArray), each with a product picked from a searchable list and a quantity, and an
// optional shipping address. The API checks each row and reports errors on the row they are
// about, `items.1.quantity`, and on the address's fields, `shipping_address.postal_code`.

interface Product {
  id: number;
  name: string;
  sku: string;
  price: number;
  stock: number;
  status: "draft" | "published" | "archived";
  discount_percent?: number;
}

interface Line {
  product: Product | null;
  quantity: string;
}

interface Values {
  customer: CustomerOption | null;
  items: Line[];
  ship: boolean;
  line1: string;
  city: string;
  postal_code: string;
  country: string;
}

const COUNTRIES = [
  { value: "IQ", label: "Iraq" },
  { value: "DE", label: "Germany" },
  { value: "US", label: "United States" },
];

const EMPTY_LINE: Line = { product: null, quantity: "1" };

/** A line's price after its product's discount, as the API will charge it. */
const unitPrice = (product: Product) =>
  Math.round(product.price * (100 - (product.discount_percent ?? 0))) / 100;
const lineTotal = (line: Line | undefined) =>
  line?.product ? unitPrice(line.product) * (Number(line.quantity) || 0) : 0;

export function OrderNew() {
  const signedIn = useRequireLogin();
  const navigate = useNavigate();
  const { can } = useMe();
  const [products, setProducts] = useState<Product[]>([]);
  const [alert, setAlert] = useState("");
  const form = useForm<Values>({
    defaultValues: {
      customer: null,
      items: [EMPTY_LINE],
      ship: false,
      line1: "",
      city: "",
      postal_code: "",
      country: "",
    },
  });
  const lines = useFieldArray({ control: form.control, name: "items" });
  const items = useWatch({ control: form.control, name: "items" });
  const ship = useWatch({ control: form.control, name: "ship" });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (!signedIn) return;
    void api("GET", "/products/all").then((response) => {
      if (response.ok) setProducts(response.data);
    });
  }, [signedIn]);

  const total = items.reduce((sum, line) => sum + lineTotal(line), 0);

  async function save(values: Values) {
    setAlert("");
    // Required fields first, as most forms check them before sending.
    let missing = false;
    values.items.forEach((line, index) => {
      if (!line.product) {
        form.setError(`items.${index}.product`, { message: "Choose a product." });
        missing = true;
      }
    });
    if (missing) return;

    const response = await api("POST", "/orders", {
      customer_id: values.customer?.id ?? null,
      items: values.items.map((line) => ({
        product_id: line.product?.id,
        quantity: line.quantity === "" ? null : Number(line.quantity),
      })),
      ...(values.ship && {
        shipping_address: {
          line1: values.line1,
          city: values.city,
          postal_code: values.postal_code,
          country: values.country || null,
        },
      }),
    });
    if (!response.ok) {
      const found = flatErrors(response.data);
      const rest: string[] = [];
      for (const [path, message] of Object.entries(found)) {
        const row = /^items\.(\d+)\.(product_id|quantity)$/.exec(path);
        const address = /^shipping_address\.(line1|city|postal_code|country)$/.exec(path);
        if (path === "customer_id") {
          form.setError("customer", { message });
        } else if (row) {
          const field = row[2] === "product_id" ? "product" : "quantity";
          form.setError(`items.${Number(row[1])}.${field}`, { message });
        } else if (address?.[1]) {
          form.setError(address[1] as "line1", { message });
        } else {
          rest.push(message);
        }
      }
      setAlert([response.data?.detail, ...rest].filter(Boolean).join(" "));
      return;
    }
    toast.success(`Order #${response.data.data.id} placed.`);
    void navigate(`/orders/${response.data.data.id}`);
  }

  const address = (name: "line1" | "city" | "postal_code", label: string, hint?: string) => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={`ship-${name}`}>{label}</FieldLabel>
          <Input {...field} id={`ship-${name}`} aria-invalid={fieldState.invalid} />
          {hint && <FieldDescription>{hint}</FieldDescription>}
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );

  return (
    <Page title="New order" wide>
      <Link to="/orders" className="-order-1 text-sm underline underline-offset-4">
        All orders
      </Link>
      <form onSubmit={form.handleSubmit(save)} noValidate>
        <FieldGroup>
          {can("customers.view") && (
            <Controller
              name="customer"
              control={form.control}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid} className="sm:max-w-sm">
                  <FieldLabel htmlFor="customer">Customer (optional)</FieldLabel>
                  <CustomerPicker
                    id="customer"
                    value={field.value}
                    onChange={field.onChange}
                    invalid={fieldState.invalid}
                  />
                  <FieldDescription>Searched on the server as you type.</FieldDescription>
                  {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          )}
          <FieldSet>
            <FieldLegend>Line items</FieldLegend>
            <FieldDescription>
              Only published products can be ordered; the API refuses the others.
            </FieldDescription>
            <div className="flex flex-col gap-3">
              {lines.fields.map((line, index) => {
                const current = items[index];
                return (
                  <div
                    key={line.id}
                    className="grid items-start gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_7rem_7rem_auto]"
                  >
                    <Controller
                      name={`items.${index}.product`}
                      control={form.control}
                      render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                          <FieldLabel htmlFor={`line-${index}-product`}>
                            Product {lines.fields.length > 1 ? index + 1 : ""}
                          </FieldLabel>
                          <Combobox
                            items={products}
                            value={field.value}
                            onValueChange={(value) => {
                              field.onChange(value);
                              form.clearErrors(`items.${index}.product`);
                            }}
                            itemToStringLabel={(product: Product) => product.name}
                            isItemEqualToValue={(a: Product, b: Product) => a.id === b.id}
                          >
                            <ComboboxInput
                              id={`line-${index}-product`}
                              placeholder="Search products"
                              aria-invalid={fieldState.invalid}
                            />
                            <ComboboxContent>
                              <ComboboxEmpty>No product matches.</ComboboxEmpty>
                              <ComboboxList>
                                {(product: Product) => (
                                  <ComboboxItem key={product.id} value={product}>
                                    <span className="flex-1">{product.name}</span>
                                    <span className="text-xs text-muted-foreground">
                                      {product.status === "published"
                                        ? money(unitPrice(product))
                                        : product.status}
                                    </span>
                                  </ComboboxItem>
                                )}
                              </ComboboxList>
                            </ComboboxContent>
                          </Combobox>
                          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                      )}
                    />
                    <Controller
                      name={`items.${index}.quantity`}
                      control={form.control}
                      render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                          <FieldLabel htmlFor={`line-${index}-quantity`}>Quantity</FieldLabel>
                          <Input
                            {...field}
                            id={`line-${index}-quantity`}
                            type="number"
                            min={1}
                            step={1}
                            aria-invalid={fieldState.invalid}
                          />
                          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                      )}
                    />
                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-medium">Line total</span>
                      <span className="flex h-10 items-center text-sm tabular-nums">
                        {money(lineTotal(current))}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="self-end"
                      aria-label={`Remove line ${index + 1}`}
                      disabled={lines.fields.length === 1}
                      onClick={() => lines.remove(index)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                );
              })}
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={() => lines.append(EMPTY_LINE)}
              >
                <Plus />
                Add line
              </Button>
            </div>
            {errors.items?.root && <FieldError errors={[errors.items.root]} />}
          </FieldSet>

          <Controller
            name="ship"
            control={form.control}
            render={({ field }) => (
              <Field orientation="horizontal">
                <Switch id="ship" checked={field.value} onCheckedChange={field.onChange} />
                <FieldLabel htmlFor="ship" className="font-normal">
                  Ship to an address (otherwise picked up)
                </FieldLabel>
              </Field>
            )}
          />

          {ship && (
            <FieldSet>
              <FieldLegend>Shipping address</FieldLegend>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">{address("line1", "Street address")}</div>
                {address("city", "City")}
                {address("postal_code", "Postal code", "5 digits.")}
                <Controller
                  name="country"
                  control={form.control}
                  render={({ field, fieldState }) => (
                    <Field data-invalid={fieldState.invalid}>
                      <FieldLabel htmlFor="ship-country">Country</FieldLabel>
                      <Select
                        items={COUNTRIES}
                        value={field.value || null}
                        onValueChange={(value) => field.onChange(value ?? "")}
                      >
                        <SelectTrigger
                          id="ship-country"
                          className="w-full"
                          aria-invalid={fieldState.invalid}
                        >
                          <SelectValue placeholder="Choose a country" />
                        </SelectTrigger>
                        <SelectContent>
                          {COUNTRIES.map((country) => (
                            <SelectItem key={country.value} value={country.value}>
                              {country.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                    </Field>
                  )}
                />
              </div>
            </FieldSet>
          )}

          <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
            <span className="text-sm text-muted-foreground">
              Estimated total (the API sets the final prices)
            </span>
            <span className="text-lg font-semibold tabular-nums">{money(total)}</span>
          </div>

          <FormAlert>{alert}</FormAlert>
          <Button type="submit" className="self-start" disabled={isSubmitting}>
            Place order
          </Button>
        </FieldGroup>
      </form>
    </Page>
  );
}
