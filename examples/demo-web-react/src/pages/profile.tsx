import { zodResolver } from "@hookform/resolvers/zod";
import { Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";
import { FormAlert, Page } from "@/components/page";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/user-avatar";
import { api, serverErrors, useRequireLogin } from "@/lib/api";
import { useMe } from "@/lib/me";

// The signed-in user's own page (/app/profile): their picture, their name and email, and their
// password. No permission is needed: everyone can change their own.

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid gap-6 rounded-xl border p-6 md:grid-cols-[14rem_1fr]">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <div>{children}</div>
    </section>
  );
}

export function Profile() {
  useRequireLogin();
  const { me } = useMe();
  return (
    <Page title="Profile" wide>
      {me && (
        <div className="flex flex-col gap-6">
          <AvatarSection />
          <DetailsSection />
          <PasswordSection />
        </div>
      )}
    </Page>
  );
}

function AvatarSection() {
  const { me, reload } = useMe();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function upload() {
    if (!file) return;
    setBusy(true);
    setError("");
    const body = new FormData();
    body.append("avatar", file);
    const response = await api("POST", "/auth/me/avatar", body);
    setBusy(false);
    if (!response.ok) {
      const found = serverErrors(response.data, ["avatar"]);
      setError(found.fields[0]?.[1] ?? found.rest ?? "The picture could not be uploaded.");
      return;
    }
    setFile(null);
    if (input.current) input.current.value = "";
    await reload();
    toast.success("Profile picture updated.");
  }

  if (!me) return null;
  return (
    <Section title="Profile picture" description="PNG, JPEG or WebP, up to 1 MB.">
      <div className="flex flex-wrap items-center gap-4">
        <UserAvatar name={me.name} src={preview ?? me.avatar_url} size="lg" className="size-16!" />
        <Field data-invalid={!!error} className="w-auto flex-1">
          <FieldLabel htmlFor="avatar">Picture</FieldLabel>
          <Input
            ref={input}
            id="avatar"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-invalid={!!error}
            onChange={(event) => {
              setError("");
              setFile(event.target.files?.[0] ?? null);
            }}
          />
          {error && <FieldError>{error}</FieldError>}
        </Field>
        <Button onClick={upload} disabled={!file || busy} className="self-end">
          <Upload />
          Upload
        </Button>
      </div>
    </Section>
  );
}

const details = z.object({
  name: z.string().trim().min(1, "Name is required."),
  email: z.string().trim().min(1, "Email is required."),
});
type Details = z.infer<typeof details>;

function DetailsSection() {
  const { me, reload } = useMe();
  const [alert, setAlert] = useState("");
  const form = useForm<Details>({
    resolver: zodResolver(details),
    defaultValues: { name: me?.name ?? "", email: me?.email ?? "" },
  });

  async function save(values: Details) {
    setAlert("");
    const response = await api("PATCH", "/auth/me", values);
    if (!response.ok) {
      const found = serverErrors(response.data, ["name", "email"]);
      for (const [name, message] of found.fields) {
        form.setError(name as keyof Details, { message });
      }
      setAlert(found.rest);
      return;
    }
    await reload();
    form.reset(values);
    toast.success("Profile updated.");
  }

  const text = (name: keyof Details, label: string, type = "text") => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={`profile-${name}`}>{label}</FieldLabel>
          <Input
            {...field}
            id={`profile-${name}`}
            type={type}
            autoComplete={name === "email" ? "email" : "name"}
            aria-invalid={fieldState.invalid}
          />
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );

  return (
    <Section title="Details" description="Your name and the email you sign in with.">
      <form onSubmit={form.handleSubmit(save)} noValidate>
        <FieldGroup>
          {text("name", "Name")}
          {text("email", "Email", "email")}
          <FormAlert>{alert}</FormAlert>
          <Button
            type="submit"
            className="self-start"
            disabled={!form.formState.isDirty || form.formState.isSubmitting}
          >
            Save profile
          </Button>
        </FieldGroup>
      </form>
    </Section>
  );
}

const passwords = z
  .object({
    current_password: z.string().min(1, "Enter your current password."),
    password: z.string().min(8, "Use at least 8 characters."),
    confirm: z.string(),
  })
  .refine((values) => values.password === values.confirm, {
    path: ["confirm"],
    message: "The passwords do not match.",
  });
type Passwords = z.infer<typeof passwords>;

function PasswordSection() {
  const [alert, setAlert] = useState("");
  const form = useForm<Passwords>({
    resolver: zodResolver(passwords),
    defaultValues: { current_password: "", password: "", confirm: "" },
  });

  async function save(values: Passwords) {
    setAlert("");
    const response = await api("POST", "/auth/me/password", {
      current_password: values.current_password,
      password: values.password,
    });
    if (!response.ok) {
      const found = serverErrors(response.data, ["current_password", "password"]);
      for (const [name, message] of found.fields) {
        form.setError(name as keyof Passwords, { message });
      }
      setAlert(found.rest);
      return;
    }
    form.reset();
    toast.success("Password changed. Your other sessions were signed out.");
  }

  const secret = (name: keyof Passwords, label: string, hint?: string) => (
    <Controller
      name={name}
      control={form.control}
      render={({ field, fieldState }) => (
        <Field data-invalid={fieldState.invalid}>
          <FieldLabel htmlFor={`profile-${name}`}>{label}</FieldLabel>
          <PasswordInput
            {...field}
            id={`profile-${name}`}
            autoComplete={name === "current_password" ? "current-password" : "new-password"}
            aria-invalid={fieldState.invalid}
          />
          {hint && <FieldDescription>{hint}</FieldDescription>}
          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
        </Field>
      )}
    />
  );

  return (
    <Section
      title="Password"
      description="Changing it signs you out everywhere else; this session stays."
    >
      <form onSubmit={form.handleSubmit(save)} noValidate>
        <FieldGroup>
          {secret("current_password", "Current password")}
          {secret("password", "New password", "At least 8 characters.")}
          {secret("confirm", "Confirm new password")}
          <FormAlert>{alert}</FormAlert>
          <Button type="submit" className="self-start" disabled={form.formState.isSubmitting}>
            Change password
          </Button>
        </FieldGroup>
      </form>
    </Section>
  );
}
