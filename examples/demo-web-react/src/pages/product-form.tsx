import { CheckboxGroup } from "@base-ui/react/checkbox-group";
import { zodResolver } from "@hookform/resolvers/zod";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { useParams } from "react-router";
import { z } from "zod";
import { DatePicker } from "@/components/date-picker";
import { MarkdownEditor } from "@/components/markdown";
import { FormAlert, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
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
import { NumberField } from "@/components/ui/number-field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { api, serverErrors, useRequireLogin } from "@/lib/api";

// The product page creates a product (/app/products/new) and edits one (/app/products/:id/edit).
// react-hook-form with a zod schema, laid out as the shadcn/ui form docs show: the page checks
// required fields only, the API checks the rest.
//
// Besides text, a select and radios, it has one of each control a component kit brings: a
// markdown editor with a preview, a multi-select combobox with chips, a checkbox group, a
// slider, a number stepper and a date picker.
//
// An edit sends `If-Match` with the version it loaded. When someone saved the product since,
// the API answers 412 and the page offers to load their version.

const TAGS = [
  { value: "new", label: "New" },
  { value: "sale", label: "Sale" },
  { value: "bestseller", label: "Bestseller" },
  { value: "eco", label: "Eco" },
  { value: "limited", label: "Limited" },
  { value: "gift", label: "Gift idea" },
];
type Tag = (typeof TAGS)[number];

const CHANNELS = [
  { value: "web", label: "Web shop" },
  { value: "store", label: "Retail store" },
  { value: "marketplace", label: "Marketplace" },
];

const schema = z.object({
  name: z.string().trim().min(1, "Name is required."),
  sku: z.string().trim().min(1, "SKU is required."),
  price: z.string().min(1, "Price is required."),
  stock: z.string(),
  category: z.string().min(1, "Choose a category."),
  status: z.enum(["draft", "published"]),
  description: z.string(),
  tags: z.array(z.string()),
  channels: z.array(z.string()),
  discount: z.number(),
  reorder: z.number().nullable(),
  available: z.string(),
});
type Values = z.infer<typeof schema>;
type Name = keyof Values;

const EMPTY: Values = {
  name: "",
  sku: "",
  price: "",
  stock: "",
  category: "",
  status: "draft",
  description: "",
  tags: [],
  channels: ["web"],
  discount: 0,
  reorder: null,
  available: "",
};
const FIELDS: Name[] = Object.keys(EMPTY) as Name[];
const API_NAMES = {
  category_id: "category",
  discount_percent: "discount",
  reorder_level: "reorder",
  available_from: "available",
};

interface Product {
  name: string;
  sku: string;
  price: number;
  stock: number | null;
  category_id: number;
  status: "draft" | "published";
  description: string | null;
  tags: string[];
  channels: string[];
  discount_percent: number;
  reorder_level: number | null;
  available_from: string | null;
}

const toValues = (product: Product): Values => ({
  name: product.name ?? "",
  sku: product.sku ?? "",
  price: String(product.price ?? ""),
  stock: product.stock == null ? "" : String(product.stock),
  category: String(product.category_id),
  status: product.status,
  description: product.description ?? "",
  tags: product.tags ?? [],
  channels: product.channels ?? [],
  discount: product.discount_percent ?? 0,
  reorder: product.reorder_level ?? null,
  available: product.available_from ?? "",
});

export function ProductForm() {
  const signedIn = useRequireLogin();
  const editing = useParams().id;
  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);
  const [alert, setAlert] = useState("");
  const [conflict, setConflict] = useState(false);
  const [result, setResult] = useState("");
  // The version the form shows, sent back as If-Match.
  const [version, setVersion] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: EMPTY });

  async function load() {
    const loaded = await api("GET", `/products/${editing}`);
    if (!loaded.ok) {
      setAlert("This product could not be loaded.");
      return;
    }
    form.reset(toValues(loaded.data.data));
    setVersion(loaded.headers.get("etag"));
    setConflict(false);
    setAlert("");
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: load reads `editing`, listed.
  useEffect(() => {
    if (!signedIn) return;
    void api("GET", "/categories/all").then((list) => {
      if (list.ok) {
        setCategories(
          list.data.map((c: { id: number; name: string }) => ({
            value: String(c.id),
            label: c.name,
          })),
        );
      }
    });
    if (editing) void load();
  }, [signedIn, editing]);

  async function save(values: Values) {
    setAlert("");
    setConflict(false);
    setResult("");
    const response = await api(
      editing ? "PATCH" : "POST",
      editing ? `/products/${editing}` : "/products",
      {
        name: values.name,
        sku: values.sku,
        price: Number(values.price),
        ...(values.stock !== "" && { stock: Number(values.stock) }),
        category_id: Number(values.category),
        status: values.status,
        description: values.description.trim() === "" ? null : values.description,
        tags: values.tags,
        channels: values.channels,
        discount_percent: values.discount,
        reorder_level: values.reorder,
        available_from: values.available.trim() === "" ? null : values.available.trim(),
      },
      { headers: editing && version ? { "if-match": version } : {} },
    );
    if (response.status === 412) {
      setConflict(true);
      return;
    }
    if (!response.ok) {
      const errors = serverErrors(response.data, FIELDS, API_NAMES);
      for (const [name, message] of errors.fields) form.setError(name as Name, { message });
      setAlert(errors.rest);
      return;
    }
    const name = response.data.data.name;
    if (editing) {
      setVersion(response.headers.get("etag"));
      setResult(`Product "${name}" updated.`);
      return;
    }
    setResult(`Product "${name}" saved.`);
    form.reset(EMPTY);
  }

  const text = (name: "name" | "sku" | "price" | "stock", label: string, more = {}) => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <Input
            {...field}
            id={name}
            autoComplete="off"
            aria-invalid={fieldState.invalid}
            {...more}
          />
          {name === "sku" && (
            <FieldDescription>3–32 uppercase letters, digits and hyphens.</FieldDescription>
          )}
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );

  return (
    <Page title={editing ? "Edit product" : "New product"}>
      <form onSubmit={form.handleSubmit(save)} noValidate>
        <FieldGroup>
          {text("name", "Name")}
          {text("sku", "SKU")}
          {text("price", "Price", { type: "number", step: "0.01" })}
          {text("stock", "Stock (optional)", { type: "number", step: "1" })}
          <Controller
            name="category"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="category">Category</FieldLabel>
                <Select
                  items={categories}
                  value={field.value === "" ? null : field.value}
                  onValueChange={(value) => field.onChange(value ?? "")}
                >
                  <SelectTrigger
                    id="category"
                    className="w-full"
                    aria-invalid={fieldState.invalid}
                    onBlur={field.onBlur}
                  >
                    <SelectValue placeholder="Choose a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((category) => (
                      <SelectItem key={category.value} value={category.value}>
                        {category.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
          <Controller
            name="status"
            control={form.control}
            render={({ field, fieldState }) => (
              <FieldSet data-invalid={fieldState.invalid}>
                <FieldLegend variant="label">Status</FieldLegend>
                <RadioGroup
                  name={field.name}
                  value={field.value}
                  onValueChange={field.onChange}
                  aria-invalid={fieldState.invalid}
                >
                  {(["draft", "published"] as const).map((value) => (
                    <Field key={value} orientation="horizontal">
                      <RadioGroupItem value={value} id={`status-${value}`} />
                      <FieldLabel htmlFor={`status-${value}`} className="font-normal">
                        {value === "draft" ? "Draft" : "Published"}
                      </FieldLabel>
                    </Field>
                  ))}
                </RadioGroup>
                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
              </FieldSet>
            )}
          />

          <FieldSet>
            <FieldLegend>More details</FieldLegend>
            <FieldDescription>All optional.</FieldDescription>
            <FieldGroup>
              <Controller
                name="description"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="description">Description</FieldLabel>
                    <MarkdownEditor
                      id="description"
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      invalid={fieldState.invalid}
                    />
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
              <Controller
                name="tags"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="tags">Tags</FieldLabel>
                    <Combobox
                      multiple
                      items={TAGS}
                      value={TAGS.filter((tag) => field.value.includes(tag.value))}
                      onValueChange={(picked: Tag[]) =>
                        field.onChange(picked.map((tag) => tag.value))
                      }
                      itemToStringLabel={(tag: Tag) => tag.label}
                      isItemEqualToValue={(a: Tag, b: Tag) => a.value === b.value}
                    >
                      <ComboboxChipsInput<Tag>
                        id="tags"
                        label={(tag) => tag.label}
                        placeholder="Add tags"
                        invalid={fieldState.invalid}
                      />
                      <ComboboxContent>
                        <ComboboxEmpty>No tag matches.</ComboboxEmpty>
                        <ComboboxList>
                          {(tag: Tag) => (
                            <ComboboxItem key={tag.value} value={tag}>
                              {tag.label}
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
                name="channels"
                control={form.control}
                render={({ field, fieldState }) => (
                  <FieldSet data-invalid={fieldState.invalid}>
                    <FieldLegend variant="label" id="channels-legend">
                      Sales channels
                    </FieldLegend>
                    <CheckboxGroup
                      aria-labelledby="channels-legend"
                      value={field.value}
                      onValueChange={field.onChange}
                      className="flex flex-col gap-3"
                    >
                      {CHANNELS.map((channel) => (
                        <Field key={channel.value} orientation="horizontal">
                          <Checkbox
                            id={`channel-${channel.value}`}
                            value={channel.value}
                            name="channels"
                          />
                          <FieldLabel htmlFor={`channel-${channel.value}`} className="font-normal">
                            {channel.label}
                          </FieldLabel>
                        </Field>
                      ))}
                    </CheckboxGroup>
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </FieldSet>
                )}
              />
              <Controller
                name="discount"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <div className="flex items-center justify-between">
                      <FieldLabel id="discount-label">Discount</FieldLabel>
                      <output
                        htmlFor="discount"
                        className="text-sm tabular-nums text-muted-foreground"
                      >
                        {field.value}%
                      </output>
                    </div>
                    <Slider
                      id="discount"
                      aria-labelledby="discount-label"
                      thumbLabel="Discount"
                      min={0}
                      max={90}
                      step={5}
                      value={field.value}
                      onValueChange={(value) => field.onChange(value as number)}
                    />
                    <FieldDescription>
                      Taken off the price in new orders, up to 90%.
                    </FieldDescription>
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
              <Controller
                name="reorder"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="reorder">Reorder level</FieldLabel>
                    <NumberField
                      id="reorder"
                      min={0}
                      max={10000}
                      value={field.value}
                      onValueChange={(value) => field.onChange(value)}
                      invalid={fieldState.invalid}
                    />
                    <FieldDescription>
                      The dashboard warns when stock falls below it.
                    </FieldDescription>
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
              <Controller
                name="available"
                control={form.control}
                render={({ field, fieldState }) => (
                  <Field data-invalid={fieldState.invalid}>
                    <FieldLabel htmlFor="available">Available from</FieldLabel>
                    <DatePicker
                      id="available"
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      invalid={fieldState.invalid}
                    />
                    {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                  </Field>
                )}
              />
            </FieldGroup>
          </FieldSet>

          {conflict && (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm"
            >
              <p>
                Someone else saved this product since you opened it. Load their version to see it;
                your changes here will be lost.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="self-start"
                onClick={() => void load()}
              >
                <RefreshCw />
                Load the latest version
              </Button>
            </div>
          )}
          <FormAlert>{alert}</FormAlert>
          <Button type="submit" className="self-start">
            {editing ? "Save changes" : "Save"}
          </Button>
        </FieldGroup>
      </form>
      <p id="result" role="status" className="text-sm text-muted-foreground">
        {result}
      </p>
    </Page>
  );
}
