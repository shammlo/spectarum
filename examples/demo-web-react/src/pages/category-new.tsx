import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { FormAlert, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, formData, serverErrors, useRequireLogin } from "@/lib/api";

// The category page: data-spectarum-* hooks mark the form, its fields, errors, submit button and
// success message. Only the API validates here: every error on this page comes from the server.

interface Values {
  name: string;
  description: string;
  image: FileList | null;
}
const FIELDS = ["name", "description", "image"] as const;

export function CategoryNew() {
  useRequireLogin();
  const [alert, setAlert] = useState("");
  const [result, setResult] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const form = useForm<Values>({ defaultValues: { name: "", description: "", image: null } });
  const { errors } = form.formState;

  function showErrors(body: unknown) {
    const found = serverErrors(body, FIELDS);
    for (const [name, message] of found.fields) {
      form.setError(name as (typeof FIELDS)[number], { message });
    }
    setAlert(found.rest);
  }

  async function save(values: Values) {
    setAlert("");
    setResult("");
    const fields = {
      name: values.name,
      description: values.description === "" ? null : values.description,
    };
    // With an image, one multipart request: a bad image is a field error and nothing is made.
    const file = values.image?.[0];
    const created = await api(
      "POST",
      "/categories",
      file ? formData(fields, { image: file }) : fields,
    );
    if (!created.ok) {
      showErrors(created.data);
      return;
    }
    const category = created.data.data;
    setResult(`Category "${category.name}" created.`);
    form.reset();
    formRef.current?.reset();
  }

  return (
    <Page title="New category">
      <form
        ref={formRef}
        onSubmit={form.handleSubmit(save)}
        noValidate
        data-spectarum-form="category"
      >
        <FieldGroup>
          <Field data-invalid={!!errors.name}>
            <FieldLabel htmlFor="category-name">Category name</FieldLabel>
            <Input id="category-name" {...form.register("name")} data-spectarum-field="name" />
            <FieldError errors={[errors.name]} data-spectarum-error="name" />
          </Field>
          <Field data-invalid={!!errors.description}>
            <FieldLabel htmlFor="description">Description</FieldLabel>
            <Textarea
              id="description"
              rows={3}
              {...form.register("description")}
              data-spectarum-field="description"
            />
            <FieldError errors={[errors.description]} data-spectarum-error="description" />
          </Field>
          <Field data-invalid={!!errors.image}>
            <FieldLabel htmlFor="image">Image (PNG, JPEG or WebP, up to 1 MB)</FieldLabel>
            <Input
              id="image"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              {...form.register("image")}
              data-spectarum-field="image"
            />
            <FieldError errors={[errors.image]} data-spectarum-error="image" />
          </Field>
          <FormAlert>{alert}</FormAlert>
          <Button type="submit" className="self-start" data-spectarum-submit>
            Create category
          </Button>
        </FieldGroup>
      </form>
      <p id="result" role="status" data-spectarum-success className="text-sm text-muted-foreground">
        {result}
      </p>
    </Page>
  );
}
