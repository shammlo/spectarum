import { ImageIcon, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { FormAlert, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, formData, serverErrors, useRequireLogin } from "@/lib/api";

// Edits a category (/app/categories/:id/edit): its name and description, and a new image,
// previewed before it is uploaded.

interface Values {
  name: string;
  description: string;
  image: FileList | null;
}
const FIELDS = ["name", "description", "image"] as const;

export function CategoryEdit() {
  const signedIn = useRequireLogin();
  const { id } = useParams();
  const [alert, setAlert] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  // The version the form shows, sent back as If-Match; a 412 means someone saved since.
  const [version, setVersion] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const form = useForm<Values>({ defaultValues: { name: "", description: "", image: null } });
  const { errors, isSubmitting } = form.formState;
  const picked = form.watch("image");

  async function load() {
    const response = await api("GET", `/categories/${id}`);
    if (!response.ok) {
      setAlert("This category could not be loaded.");
      return;
    }
    const category = response.data.data;
    form.reset({ name: category.name, description: category.description ?? "", image: null });
    setImage(category.image_url);
    setVersion(response.headers.get("etag"));
    setConflict(false);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: load reads `id`, listed.
  useEffect(() => {
    if (signedIn) void load();
  }, [signedIn, id]);

  // A preview of the picked file, released when another is picked.
  useEffect(() => {
    const file = picked?.[0];
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [picked]);

  function showErrors(body: unknown) {
    const found = serverErrors(body, FIELDS);
    for (const [name, message] of found.fields) {
      form.setError(name as (typeof FIELDS)[number], { message });
    }
    setAlert(found.rest);
  }

  async function save(values: Values) {
    setAlert("");
    setConflict(false);
    const fields = {
      name: values.name,
      description: values.description === "" ? null : values.description,
    };
    // One request, multipart with a new image; If-Match with the version this form loaded.
    const file = values.image?.[0];
    const saved = await api(
      "PATCH",
      `/categories/${id}`,
      file ? formData(fields, { image: file }) : fields,
      { headers: version ? { "if-match": version } : {} },
    );
    if (saved.status === 412) {
      setConflict(true);
      return;
    }
    if (!saved.ok) {
      showErrors(saved.data);
      return;
    }
    setVersion(saved.headers.get("etag"));
    setImage(saved.data.data.image_url);
    form.resetField("image");
    toast.success(`Category "${saved.data.data.name}" updated.`);
  }

  const shown = preview ?? image;

  return (
    <Page title="Edit category">
      <Link to="/categories" className="-order-1 text-sm underline underline-offset-4">
        All categories
      </Link>
      <form onSubmit={form.handleSubmit(save)} noValidate>
        <FieldGroup>
          <Field data-invalid={!!errors.name}>
            <FieldLabel htmlFor="category-name">Category name</FieldLabel>
            <Input id="category-name" {...form.register("name")} aria-invalid={!!errors.name} />
            <FieldError errors={[errors.name]} />
          </Field>
          <Field data-invalid={!!errors.description}>
            <FieldLabel htmlFor="description">Description</FieldLabel>
            <Textarea
              id="description"
              rows={3}
              {...form.register("description")}
              aria-invalid={!!errors.description}
            />
            <FieldError errors={[errors.description]} />
          </Field>
          <Field data-invalid={!!errors.image}>
            <FieldLabel htmlFor="image">Image (PNG, JPEG or WebP, up to 1 MB)</FieldLabel>
            <div className="flex items-center gap-4">
              {shown ? (
                <img src={shown} alt="" className="size-16 rounded-lg border object-cover" />
              ) : (
                <span className="flex size-16 items-center justify-center rounded-lg border bg-muted text-muted-foreground">
                  <ImageIcon className="size-5" aria-hidden="true" />
                </span>
              )}
              <Input
                id="image"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                {...form.register("image")}
                aria-invalid={!!errors.image}
              />
            </div>
            <FieldError errors={[errors.image]} />
          </Field>
          {conflict && (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm"
            >
              <p>
                Someone else saved this category since you opened it. Load their version to see it;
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
          <Button type="submit" className="self-start" disabled={isSubmitting}>
            Save changes
          </Button>
        </FieldGroup>
      </form>
    </Page>
  );
}
