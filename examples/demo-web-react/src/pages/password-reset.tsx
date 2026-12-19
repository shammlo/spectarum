import { MailCheck } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { toast } from "sonner";
import { AuthCard } from "@/components/auth-card";
import { FormAlert } from "@/components/page";
import { PasswordInput } from "@/components/password-input";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { api, flatErrors } from "@/lib/api";

// Forgot password (/app/forgot-password) emails a link; the link opens /app/reset-password
// with its token, where a new password is set. The demo API "sends" the email to its outbox
// (/app/outbox), so the whole flow works, and can be tested, without a mail server.

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");

  async function send(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const response = await api("POST", "/auth/password-reset", { email });
    if (!response.ok) {
      setError(flatErrors(response.data).email ?? response.data?.detail ?? "That did not work.");
      return;
    }
    setSent(response.data.detail);
  }

  if (sent) {
    return (
      <AuthCard title="Check your email" description={sent}>
        <div className="flex items-start gap-3 rounded-lg border bg-muted/40 p-4 text-sm">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <p>
            This is a demo: no email leaves the server. Open the{" "}
            <Link to="/outbox" className="font-medium underline underline-offset-4">
              demo outbox
            </Link>{" "}
            to find it.
          </p>
        </div>
        <Link to="/login" className="text-sm underline underline-offset-4">
          Back to sign in
        </Link>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your account's email and we will send you a link to choose a new one."
    >
      <form onSubmit={send} noValidate>
        <FieldGroup>
          <Field data-invalid={error !== ""}>
            <FieldLabel htmlFor="reset-email">Email</FieldLabel>
            <Input
              id="reset-email"
              type="email"
              autoComplete="username"
              value={email}
              aria-invalid={error !== ""}
              onChange={(event) => setEmail(event.target.value)}
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
          <Button type="submit" size="lg" className="h-10">
            Send the link
          </Button>
          <Link to="/login" className="text-sm underline underline-offset-4">
            Back to sign in
          </Link>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setErrors({ confirm: "The passwords do not match." });
      return;
    }
    setErrors({});
    const response = await api("POST", "/auth/password-reset/confirm", { token, password });
    if (!response.ok) {
      setErrors(flatErrors(response.data));
      return;
    }
    toast.success("Password changed. Sign in with the new one.");
    void navigate("/login");
  }

  return (
    <AuthCard
      title="Choose a new password"
      description="It works once: the link expires after an hour."
    >
      <form onSubmit={save} noValidate>
        <FieldGroup>
          <FormAlert>
            {errors.token && (
              <>
                {errors.token}{" "}
                <Link to="/forgot-password" className="font-medium underline underline-offset-4">
                  Ask for a new link
                </Link>
              </>
            )}
          </FormAlert>
          <Field data-invalid={!!errors.password}>
            <FieldLabel htmlFor="new-password">New password</FieldLabel>
            <PasswordInput
              id="new-password"
              autoComplete="new-password"
              value={password}
              aria-invalid={!!errors.password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <FieldDescription>At least 8 characters.</FieldDescription>
            {errors.password && <FieldError>{errors.password}</FieldError>}
          </Field>
          <Field data-invalid={!!errors.confirm}>
            <FieldLabel htmlFor="confirm-password">Confirm new password</FieldLabel>
            <PasswordInput
              id="confirm-password"
              autoComplete="new-password"
              value={confirm}
              aria-invalid={!!errors.confirm}
              onChange={(event) => setConfirm(event.target.value)}
            />
            {errors.confirm && <FieldError>{errors.confirm}</FieldError>}
          </Field>
          <Button type="submit" size="lg" className="h-10">
            Set the password
          </Button>
        </FieldGroup>
      </form>
    </AuthCard>
  );
}
